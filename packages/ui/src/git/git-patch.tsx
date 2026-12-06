/**
 * 补丁正文。
 *
 * 变更页、提交详情与单文件补丁视图共用这一份：行号加一截内容，纵向按行铺开，横向默认不
 * 折行（走全仓的 `.scroll-x`，长代码行自己滚）。三处各写一遍的话，行号宽度与增删行配色
 * 迟早会分岔。
 *
 * 行按需挂载：滚动容器是外层那个统一滚动区（`changes-document` 的 `.docScroll`），本组件把
 * 自己的顶部偏移报给 `@tanstack/react-virtual` 作为 `scrollMargin`，于是八个文件共用一条滚动
 * 轴、每个文件只挂自己视口附近的那几十行。四千行的补丁从两万个元素降到几百个——拖分隔条
 * 改列宽时，样式重算与布局才不用扫过整棵树。
 *
 * 两条硬约束：
 * - **不**绑 `measureElement`：行高恒定，纯算术定位，零 ResizeObserver；
 * - 横向滚动条靠"最长行实测像素宽"撑画布：行绝对定位脱离文档流之后，`width: max-content`
 *   不再随子行变宽，画布得自己给出宽度。
 */

import type { FileCommentRef, GitDiff } from "@facet/protocol";
import { defaultRangeExtractor, type Range, useVirtualizer } from "@tanstack/react-virtual";
import { type ReactNode, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { QuoteSelectionInput } from "../chat/quote.ts";
import { FileSelectionOverlays, type FileSelectionSpan } from "../common/FileSelectionOverlays.tsx";
import { useElementContextMenu } from "../common/floating-position.ts";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { lineClass, type PatchLine, patchBodyLines } from "../transcript/diff-lines.ts";
import styles from "./git.module.css";
import { resolvePatchLineRange } from "./patch-selection.ts";
import { type PinnedSpan, widestLineTexts, withPinnedSpan } from "./patch-virtual.ts";

/** 补丁正文的参数。 */
export interface GitPatchProps {
	/** 主机算好的补丁 */
	diff: GitDiff;
	/** 当前补丁所属的文件路径，供行内评论与结构化引文携带来源 */
	path?: string | undefined;
	/** 外层统一滚动容器；不给时按最近的 `.scroll-y` 祖先找 */
	scrollElement?: HTMLElement | null;
	/**
	 * 布局修订号。
	 *
	 * 上面某个文件展开/折叠、补丁懒加载完成之后，本补丁的顶部偏移就变了；由外层递增一次，
	 * 这里跟着重量一次 `scrollMargin`。
	 */
	layoutVersion?: number;
	/** 本补丁的高度变了（懒加载完成）时通知外层 */
	onLayoutChange?: () => void;
	/** 复制选中补丁文本回调 */
	onCopy?: ((text: string) => void) | undefined;
	/** 从补丁选区创建结构化引文 */
	onQuoteFile?: ((quote: QuoteSelectionInput) => void) | undefined;
	/** 从补丁行创建结构化行内评论 */
	onAddFileComment?: ((ref: FileCommentRef) => void) | undefined;
}

/** 视口外的预渲染行数：160Hz 快速滚轮也不至于先看到空白再来内容 */
const OVERSCAN = 16;

/** 拖选最多钉住多少行；再长（几万行全选）就只保两端，否则钉住等于放弃虚拟化 */
const PIN_CAP = 3000;

/** 量行高与最长行宽用的临时节点标识 */
const MEASURE_ATTR = "data-patch-measure";

/** 文本宽度测量用的离屏 Canvas，整页共用一份 */
let measureContext: CanvasRenderingContext2D | null = null;

/** 用当前字体量一段文本的像素宽。 */
function textWidth(text: string, font: string): number {
	if (measureContext === null) {
		measureContext = document.createElement("canvas").getContext("2d");
	}
	if (measureContext === null) {
		return 0;
	}
	measureContext.font = font;
	return measureContext.measureText(text).width;
}

/** 一行的四个格子。行号列与记号列不参与选择，复制出来的只有正文。 */
function LineCells({ line }: { line: PatchLine }): ReactNode {
	return (
		<>
			{/* 四列固定：旧行号、新行号、记号、正文。增删行缺的那一格留空，但列宽不塌 */}
			<span className={styles.lineNumber}>{line.oldNumber}</span>
			<span className={styles.lineNumber}>{line.newNumber}</span>
			<span className={styles.lineSign}>{line.sign}</span>
			<span className={styles.lineText}>{line.text}</span>
		</>
	);
}

/** 补丁正文；二进制、没有改动与过长三种情况由这里给出说明。 */
export function GitPatch({
	diff,
	path,
	scrollElement,
	layoutVersion = 0,
	onLayoutChange,
	onCopy,
	onQuoteFile,
	onAddFileComment,
}: GitPatchProps): ReactNode {
	const { t } = useI18n();
	// 解析跟着补丁文本走：父组件重渲不该把整段补丁重新拆一遍
	const lines = useMemo(() => patchBodyLines(diff.patch), [diff.patch]);
	const linesRef = useRef(lines);
	linesRef.current = lines;
	const [activeSelection, setActiveSelection] = useState<FileSelectionSpan | undefined>(undefined);
	const openContextMenuRef = useRef<
		((x: number, y: number, context: { text: string; start?: number; end?: number }) => boolean) | null
	>(null);
	const bodyRef = useRef<HTMLDivElement | null>(null);
	const hostRef = useRef<HTMLDivElement | null>(null);
	/** 外层滚动元素；宿主还没挂上时是 null，挂上后由 layout effect 补 */
	const [scroller, setScroller] = useState<HTMLElement | null>(scrollElement ?? null);
	/** 实测行高：正文不折行，行高恒定，定位是纯算术 */
	const [lineHeight, setLineHeight] = useState(0);
	/** 本补丁顶部相对滚动内容顶部的偏移 */
	const [scrollMargin, setScrollMargin] = useState(0);
	/** 画布的最小宽度：最长行实测像素 + 行号槽 + 右侧留白 */
	const [canvasWidth, setCanvasWidth] = useState(0);
	/** 拖选跨过的行，钉住不卸载 */
	const [pin, setPin] = useState<PinnedSpan | null>(null);
	const empty = lines.length === 0;
	const lineHeightRef = useRef(lineHeight);
	lineHeightRef.current = lineHeight;
	const prevMeasuredLineHeightRef = useRef(0);
	const lastReportedHeightRef = useRef(0);
	const lastMeasuredWidthRef = useRef(-1);

	// 外层没给滚动元素时按最近的 `.scroll-y` 祖先找；提交详情等单文件场景也就不用再传
	useLayoutEffect(() => {
		if (scrollElement !== undefined) {
			setScroller(scrollElement);
			return;
		}
		setScroller(hostRef.current?.closest<HTMLElement>(".scroll-y") ?? null);
	}, [scrollElement]);

	const measureMetrics = useCallback(() => {
		const body = bodyRef.current;
		if (body === null || empty || body.getClientRects().length === 0) {
			return;
		}
		const style = getComputedStyle(body);
		const probe = document.createElement("div");
		probe.className = styles.diffLine ?? "";
		probe.setAttribute(MEASURE_ATTR, "");
		probe.style.position = "absolute";
		probe.style.visibility = "hidden";
		probe.style.width = "max-content";
		const cell = document.createElement("span");
		cell.className = styles.lineText ?? "";
		cell.textContent = "0";
		probe.append(cell);
		body.append(probe);
		const measured = probe.getBoundingClientRect().height;
		probe.remove();
		if (measured > 0) {
			setLineHeight((current) => (current === measured ? current : measured));
		}
		const gutter =
			(Number.parseFloat(style.getPropertyValue("--diff-gutter-old")) || 0) +
			(Number.parseFloat(style.getPropertyValue("--diff-gutter-new")) || 0) +
			(Number.parseFloat(style.getPropertyValue("--diff-gutter-sign")) || 0);
		const tabSize = Number.parseFloat(style.tabSize) || 4;
		const font =
			style.font.length > 0
				? style.font
				: `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`.trim();
		const candidates = widestLineTexts(lines, 3, tabSize);
		let widest = 0;
		for (const text of candidates) {
			widest = Math.max(widest, textWidth(text, font));
		}
		// 右侧那一格留白由 `.lineText` 的内边距给，量正文时补回来，长行滚到头才不贴边
		const padding = Number.parseFloat(style.getPropertyValue("--space-5")) || 0;
		const next = Math.ceil(widest + gutter + padding);
		setCanvasWidth((current) => (current === next ? current : next));
	}, [empty, lines]);

	const measureScrollMargin = useCallback(() => {
		const body = bodyRef.current;
		if (
			body === null ||
			scroller === null ||
			body.getClientRects().length === 0 ||
			scroller.getClientRects().length === 0
		) {
			return;
		}
		const next = body.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
		setScrollMargin((current) => (current === next ? current : next));
	}, [scroller]);

	/*
	 * 量一次行高与最长行宽。
	 *
	 * 行高从样式里读（不写死魔数）：界面缩放、`--leading-code-block` 调档之后都跟着变。最长
	 * 行不用逐行 `measureText`，先按视觉列宽挑几个候选再实测——五千行全量量一遍要几万次调用。
	 */
	useLayoutEffect(() => {
		measureMetrics();
	}, [measureMetrics]);

	/*
	 * 刷新顶部偏移与滚动元素。
	 *
	 * 只在挂载、`layoutVersion`、行数或行高变化时量一次：滚动期间一帧都不碰 DOM，否则每帧一次
	 * `getBoundingClientRect` 足够把滚轮拖进 longtask。
	 */
	useLayoutEffect(() => {
		void layoutVersion;
		void lines.length;
		void lineHeight;
		measureScrollMargin();
	}, [layoutVersion, lines.length, lineHeight, measureScrollMargin]);

	// 宿主从隐藏态（display: none）恢复或发生宽度/缩放变化时补测一次行高、行宽与顶部偏移
	useLayoutEffect(() => {
		const host = hostRef.current;
		if (host === null || typeof ResizeObserver === "undefined") {
			return;
		}
		const observer = new ResizeObserver(() => {
			if (host.getClientRects().length === 0) {
				return;
			}
			const width = host.getBoundingClientRect().width;
			if (width <= 0) {
				return;
			}
			if (lineHeightRef.current === 0 || Math.abs(width - lastMeasuredWidthRef.current) > 0.5) {
				lastMeasuredWidthRef.current = width;
				measureMetrics();
				measureScrollMargin();
			}
		});
		observer.observe(host);
		return () => observer.disconnect();
	}, [measureMetrics, measureScrollMargin]);

	/*
	 * 拖选钉行。
	 *
	 * 只认落在本补丁里的选区：选区伸到别的文件去时两端凑不齐，谁也不钉。
	 */
	useLayoutEffect(() => {
		const body = bodyRef.current;
		if (body === null) {
			return;
		}
		const indexOf = (node: Node | null): number | undefined => {
			if (node === null) {
				return undefined;
			}
			const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
			if (element === null || !body.contains(element)) {
				return undefined;
			}
			const value = element.closest<HTMLElement>("[data-patch-index]")?.dataset.patchIndex;
			return value === undefined ? undefined : Number(value);
		};
		const update = (): void => {
			const selection = document.getSelection();
			if (selection === null || selection.isCollapsed || selection.rangeCount === 0) {
				setPin(null);
				setActiveSelection(undefined);
				return;
			}
			const start = indexOf(selection.anchorNode);
			const end = indexOf(selection.focusNode);
			if (start === undefined || end === undefined) {
				setPin(null);
				setActiveSelection(undefined);
				return;
			}
			setPin(start === end ? null : { start, end });
			const selectedText = selection.toString();
			const resolved = resolvePatchLineRange(linesRef.current, start, end);
			const effectiveText =
				start === end ? selectedText : resolved.text.length > 0 ? resolved.text : selectedText;
			if (effectiveText.trim().length === 0) {
				setActiveSelection(undefined);
				return;
			}
			const range = selection.getRangeAt(0);
			const rect = range.getBoundingClientRect();
			const fallbackNode = body.querySelector<HTMLElement>(`[data-patch-index="${Math.min(start, end)}"]`);
			const box = rect.width > 0 || rect.height > 0 ? rect : fallbackNode?.getBoundingClientRect();
			if (box === undefined) {
				setActiveSelection(undefined);
				return;
			}
			setActiveSelection({
				text: effectiveText,
				start: resolved.start,
				end: resolved.end,
				anchor: {
					x: box.left + box.width / 2,
					y: box.top,
				},
			});
		};
		document.addEventListener("selectionchange", update);
		return () => document.removeEventListener("selectionchange", update);
	}, []);

	const pinRef = useRef(pin);
	pinRef.current = pin;

	/** 钉住拖选覆盖的行：把它们并进这一帧要渲染的下标里 */
	const rangeExtractor = useCallback((range: Range): number[] => {
		return [...withPinnedSpan(defaultRangeExtractor(range), pinRef.current, PIN_CAP)];
	}, []);

	const virtualizer = useVirtualizer<HTMLElement, HTMLDivElement>({
		count: lines.length,
		getScrollElement: () => scroller,
		overscan: OVERSCAN,
		scrollMargin,
		estimateSize: () => lineHeight,
		// 正文不折行，行高恒定：不绑 measureElement，也就没有逐行的 ResizeObserver
		rangeExtractor,
	});
	const virtualizerRef = useRef(virtualizer);
	virtualizerRef.current = virtualizer;

	// @tanstack/virtual-core 的 getMeasurements 不把 estimateSize 放进依赖，行高变化后必须显式重算
	useLayoutEffect(() => {
		if (lineHeight <= 0 || prevMeasuredLineHeightRef.current === lineHeight) {
			return;
		}
		prevMeasuredLineHeightRef.current = lineHeight;
		virtualizerRef.current.measure();
	}, [lineHeight]);

	const items = virtualizer.getVirtualItems();
	// getTotalSize() 内部已经扣除了 scrollMargin，不能再重复相减
	const total = virtualizer.getTotalSize();

	// 本补丁实际高度发生变化（首次量出行高、补丁更新）时通知外层刷新下方文件的 scrollMargin
	useLayoutEffect(() => {
		if (lastReportedHeightRef.current === total) {
			return;
		}
		lastReportedHeightRef.current = total;
		onLayoutChange?.();
	}, [onLayoutChange, total]);

	useElementContextMenu(
		bodyRef,
		useCallback(
			(event: MouseEvent): void => {
				const openContextMenu = openContextMenuRef.current;
				if (openContextMenu === null) {
					return;
				}
				const targetElement =
					event.target instanceof Element ? event.target : (event.target as Node | null)?.parentElement;
				const lineNode = targetElement?.closest<HTMLElement>("[data-patch-index]");
				const rawIndex = lineNode?.dataset.patchIndex;
				const lineIndex = rawIndex === undefined ? undefined : Number(rawIndex);
				const lineSpan =
					lineIndex !== undefined && Number.isInteger(lineIndex)
						? resolvePatchLineRange(linesRef.current, lineIndex, lineIndex)
						: undefined;
				const opened = openContextMenu(event.clientX, event.clientY, {
					text: activeSelection?.text ?? "",
					start: activeSelection?.start ?? lineSpan?.start,
					end: activeSelection?.end ?? lineSpan?.end,
				});
				if (opened) {
					event.preventDefault();
				}
			},
			[activeSelection],
		),
		!diff.binary && !empty,
	);

	if (diff.binary) {
		return <p className={styles.note}>{t("panel.binaryDiff")}</p>;
	}
	if (empty) {
		return <p className={styles.note}>{t("panel.noDiff")}</p>;
	}

	return (
		<FileSelectionOverlays
			path={path}
			selection={activeSelection}
			onCopy={onCopy}
			onQuoteFile={onQuoteFile}
			onAddFileComment={onAddFileComment}
		>
			{({ openContextMenu }) => {
				openContextMenuRef.current = openContextMenu;
				return (
					<div className={`scroll-x ${styles.diffBody}`} ref={hostRef}>
						<div
							className={styles.diffCanvas}
							ref={bodyRef}
							style={{
								height: total,
								minWidth: canvasWidth,
							}}
						>
							{items.map((item) => {
								const line = lines[item.index];
								if (line === undefined) {
									return null;
								}
								return (
									<div
										key={line.key}
										className={`${styles.diffLine ?? ""} ${lineClass(line.line)}`}
										data-sign={line.sign}
										data-patch-index={item.index}
										style={{
											position: "absolute",
											top: 0,
											left: 0,
											width: "100%",
											transform: `translateY(${item.start - scrollMargin}px)`,
										}}
									>
										<LineCells line={line} />
									</div>
								);
							})}
						</div>
					</div>
				);
			}}
		</FileSelectionOverlays>
	);
}
