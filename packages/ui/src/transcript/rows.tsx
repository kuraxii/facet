/**
 * 对话面板。
 *
 * 把渲染单元聚合成一行一行，并维护每行的收起状态：流式追加内容时不会把用户收起过的行重新展开。
 * 默认只有过程行与文件改动行收起,其余行展开。每行怎么画在 `row-view.tsx`，过程行的部件在
 * `row-parts.tsx`，外壳与计时在 `row-shell.tsx`，消息里的图片在 `message-images.tsx`。
 */
import type { MessageImage, TranscriptItem } from "@facet/client-core";
import type { ContextRef, Maintenance, TextMention } from "@facet/protocol";
import { ListCollapse } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { type DisplayRow, groupRows, isTurnTimingLive, reuseRows } from "./group.ts";
import { imagesOf } from "./message-images.tsx";
import { forgetRowMeasure, measureStaleRows, ROW_MEASURE_SETTLE_MS } from "./row-measure.ts";
import { isCollapsedByDefault, retryDelayText, Shell, textOf, useNow } from "./row-shell.tsx";
import { collectUserRowTextAndMentions, RowView } from "./row-view.tsx";
import { type HistoryReclaimOptions, useHistoryReclaim } from "./use-history-reclaim.ts";

/** 没有附带图片、引用或正文偏移时共用这一份空数组，行复用时不必每帧新建。 */
const NO_IMAGES: readonly MessageImage[] = [];
const NO_REFS: readonly ContextRef[] = [];
const NO_MENTIONS: readonly TextMention[] = [];

/** 面板参数。 */
export interface ChatTranscriptProps {
	/** 数据侧投影出的渲染单元,顺序即消息顺序 */
	items: readonly TranscriptItem[];
	/** 是否允许分叉,本轮结束前不允许 */
	canFork: boolean;
	/** 在某一轮结束处分叉,传入下一轮开始处条目的 id；缺省表示最后一轮 */
	onFork: (beforeEntryId: string | undefined) => void;
	/** 是否允许回退到某条用户消息之前,本轮结束前不允许 */
	canRevert: boolean;
	/** 回退到这条用户消息之前的一轮末尾,连同这条消息的文本、图片、结构化引用与正文偏移一起带出 */
	onRevert: (
		entryId: string,
		text: string,
		images: readonly MessageImage[],
		refs?: readonly ContextRef[],
		mentions?: readonly TextMention[],
	) => void;
	maintenance?: Maintenance | undefined;
	/** 重试这一轮:按最后一条用户消息重新发一次,不重复添加用户消息 */
	onRetryTurn?:
		| ((
				entryId: string,
				text: string,
				images: readonly MessageImage[],
				refs?: readonly ContextRef[],
				mentions?: readonly TextMention[],
		  ) => void)
		| undefined;
	/** 复制错误详情 */
	onCopyDetails?: ((text: string) => void) | undefined;
	/** 复制一条消息的原文，用户消息与最终答复都用它 */
	onCopyText?: ((text: string) => void) | undefined;
	/** 没有任何内容时显示的提示 */
	emptyHint?: string;
	/** 会话是否仍在推进；为真时最后一轮的时长持续计时 */
	isRunning?: boolean;
	/** 正文的滚动容器：增量测高与翻页锚定都在它上面做 */
	scrollElement?: HTMLElement | null;
	/** 静默回收更早历史的接线；不给就不回收（测试与嵌入式用法） */
	reclaim?: TranscriptReclaimOptions | undefined;
	/** 当前工作区可 `@` 引用的文件，用于把用户消息气泡里的 `@path` 渲染为胶囊 */
	mentionFiles?: readonly string[];
	/** 当前工作区根目录，用于将文件引用的展示路径折算为项目相对路径 */
	cwd?: string | undefined;
	/** 点用户消息气泡里 `@path` 胶囊时打开对应文件 */
	onOpenMentionFile?: ((filePath: string) => void) | undefined;
}

/**
 * 静默回收的接线：除了正文自己提供的容器与行模型，其余由外壳决定。
 *
 * 不给就不回收（测试与嵌入式用法），定时器不开。
 */
export type TranscriptReclaimOptions = Omit<HistoryReclaimOptions, "scrollElement" | "rows">;

/** O(1) 命中测试取视口顶部可见的第一行及其顶边，供重测前后锚定阅读位置。 */
function captureVisibleAnchor(element: HTMLElement): { element: HTMLElement | null; top: number } {
	if (typeof document.elementsFromPoint !== "function") {
		return { element: null, top: 0 };
	}
	const rect = element.getBoundingClientRect();
	const x = rect.left + rect.width / 2;
	// 第一个探测点若正好落在两行之间的 row-gap 空隙里，再往下探一格
	for (const offsetY of [12, 28]) {
		for (const hit of document.elementsFromPoint(x, rect.top + offsetY)) {
			const found = hit.closest<HTMLElement>(".row");
			if (found !== null && element.contains(found)) {
				return { element: found, top: found.getBoundingClientRect().top };
			}
		}
	}
	return { element: null, top: 0 };
}

/**
 * 对话面板。把渲染单元聚合成分行,并维护每行的收起状态。
 */
export function ChatTranscript({
	items,
	canFork,
	onFork,
	canRevert,
	onRevert,
	maintenance,
	onRetryTurn,
	onCopyDetails,
	onCopyText,
	emptyHint,
	isRunning = false,
	scrollElement = null,
	reclaim,
	mentionFiles,
	cwd,
	onOpenMentionFile,
}: ChatTranscriptProps) {
	const { t } = useI18n();
	const workspaceFiles = useMemo(() => new Set(mentionFiles ?? []), [mentionFiles]);
	// 分组每帧都会重算，内容没变的行沿用上一帧的对象，行组件据此跳过重渲染
	const lastRows = useRef<DisplayRow[]>([]);
	const rows = useMemo(() => {
		const next = reuseRows(lastRows.current, groupRows(items, { running: isRunning }));
		lastRows.current = next;
		return next;
	}, [items, isRunning]);
	const retry = maintenance?.kind === "retry" ? maintenance : undefined;
	const isCompacting = maintenance?.kind === "compaction";
	// 第一条用户消息之前没有可回退的轮次
	const firstUserRowId = rows.find((row) => row.kind === "user")?.id;
	const [overrides, setOverrides] = useState<ReadonlyMap<string, boolean>>(() => new Map());
	const isTicking = isTurnTimingLive(rows);
	const now = useNow(isTicking);
	// 重试开始的时刻,倒计时以它为准;重试结束或次数变化时重新计时
	const retryKey = retry === undefined ? undefined : `${retry.attempt}/${retry.maxAttempts}`;
	/*
	 * 增量测高（`row-measure.ts`）的第一个入口：结构变化之后、首绘之前。
	 *
	 * 新翻上来的一页就是这里唯一的脏行；量完把真实高度写回行内尺寸，再按"测量后高度减去上一帧
	 * 高度"把视口钉回原来那一行——原来那套 `scrollTop = scrollHeight - 距底距离` 的锚定跑在
	 * rAF 里，锚定那一刻用的还是 64px 的估算值，翻页后视口会先错一帧。
	 */
	/** 视口里第一行与它的顶边：改宽或增行重测前先记下来，写回高度后按差值补齐 scrollTop */
	const anchor = useRef<{ element: HTMLElement | null; top: number }>({ element: null, top: 0 });
	const structure = useRef<{ firstId: string; count: number; height: number } | null>(null);
	useLayoutEffect(() => {
		if (scrollElement === null) {
			return;
		}
		const firstId = rows[0]?.id ?? "";
		const previous = structure.current;
		// 首行换了、但原来那行还在列表里 —— 这是前插（翻页），不是换会话
		const prepended =
			previous !== null &&
			previous.firstId !== "" &&
			previous.firstId !== firstId &&
			rows.some((row) => row.id === previous.firstId);
		// 流式增量仅更新尾部行文本（首行与行数未变）时直接跳过，避免每帧同步读取 scrollHeight 强制布局
		if (previous !== null && !prepended && previous.count === rows.length) {
			return;
		}
		if (previous === null) {
			measureStaleRows(scrollElement);
		} else if (prepended) {
			const before = anchor.current;
			measureStaleRows(scrollElement);
			if (before.element?.isConnected) {
				const delta = before.element.getBoundingClientRect().top - before.top;
				if (delta !== 0) {
					scrollElement.scrollTop += delta;
				}
			} else {
				scrollElement.scrollTop += scrollElement.scrollHeight - previous.height;
			}
			anchor.current = captureVisibleAnchor(scrollElement);
		} else if (previous.count !== rows.length) {
			// 尾部新增行时若视口上方存在脏行，重测会改变上方总高；非贴底阅读时需把当前锚点行钉回原位，
			// 贴底时父层 useStickToBottom 的 layout effect 排在后面，会照常拉回底部
			const before = captureVisibleAnchor(scrollElement);
			const result = measureStaleRows(scrollElement);
			if (result.dirty > 0 && before.element !== null && before.element.isConnected) {
				const delta = before.element.getBoundingClientRect().top - before.top;
				if (delta !== 0) {
					scrollElement.scrollTop += delta;
				}
			}
			anchor.current = captureVisibleAnchor(scrollElement);
		}
		structure.current = { firstId, count: rows.length, height: scrollElement.scrollHeight };
	}, [rows, scrollElement]);

	/*
	 * 第二个入口：宽度停稳之后重测。
	 *
	 * 改宽度会让每一行的真实高度都变，写回的值全部作废；仅高度变化（输入框换行/清空、排队条显隐）
	 * 不影响折行高度，直接忽略。重测前记下视口里第一行的顶边，写回之后按差值把 `scrollTop` 补回去，
	 * 滚动容器上是 `overflow-anchor: none`，浏览器不会自己再做一次补偿。
	 */
	useEffect(() => {
		if (scrollElement === null) {
			return;
		}
		const element = scrollElement;
		const remember = (): void => {
			anchor.current = captureVisibleAnchor(element);
		};
		remember();
		element.addEventListener("scroll", remember, { passive: true });
		let lastWidth = Math.round(element.clientWidth);
		let timer = 0;
		const settle = (): void => {
			/*
			 * 流式期间不做全量重测：行还在长，量出来的高度马上又作废；而一次全量在 405 行上要
			 * 340ms（实测就是流式时那几个长任务的来源）。改成等流完再补，最多晚几帧，不影响落点：
			 * 正在写的那一行本来就不参与写回（`.is-streaming` 豁免兜底高度）。
			 */
			if (element.querySelector(".row.is-streaming") !== null) {
				window.clearTimeout(timer);
				timer = window.setTimeout(settle, ROW_MEASURE_SETTLE_MS * 3);
				return;
			}
			const result = measureStaleRows(element);
			const pinned = anchor.current;
			if (result.dirty > 0 && pinned.element !== null && pinned.element.isConnected) {
				element.scrollTop += pinned.element.getBoundingClientRect().top - pinned.top;
			}
			remember();
		};
		const observer = new ResizeObserver(() => {
			const nextWidth = Math.round(element.clientWidth);
			if (nextWidth === lastWidth) {
				return;
			}
			lastWidth = nextWidth;
			window.clearTimeout(timer);
			timer = window.setTimeout(settle, ROW_MEASURE_SETTLE_MS);
		});
		observer.observe(element);
		return () => {
			window.clearTimeout(timer);
			element.removeEventListener("scroll", remember);
			observer.disconnect();
		};
	}, [scrollElement]);

	/*
	 * 内容变了就把那行记为脏，等下一次测量重取高度。
	 *
	 * 只看 DOM 变动，不看渲染次数：流式期间每帧都在改，但那一行始终在视口里，`auto` 自己会跟住
	 * 它的尺寸，重测反而白花；视口外没人看，等下次按宽度扫的时候一起量就行。
	 * 只删记录、不动已经写回的行内尺寸，免得离屏行瞬间缩回 64px 把滚动条抖一截。
	 */
	useEffect(() => {
		if (scrollElement === null) {
			return;
		}
		const observer = new MutationObserver((records) => {
			for (const record of records) {
				const target = record.target instanceof Element ? record.target : record.target.parentElement;
				const row = target?.closest(".row") ?? null;
				if (row === null || row.classList.contains("is-streaming")) {
					continue;
				}
				forgetRowMeasure(row);
			}
		});
		observer.observe(scrollElement, { childList: true, subtree: true, characterData: true });
		return () => observer.disconnect();
	}, [scrollElement]);

	const [retryStartedAt, setRetryStartedAt] = useState<number | undefined>(undefined);
	useEffect(() => {
		setRetryStartedAt(retryKey === undefined ? undefined : Date.now());
	}, [retryKey]);

	const toggle = useCallback((row: DisplayRow) => {
		setOverrides((previous) => {
			const next = new Map(previous);
			const current = previous.get(row.id) ?? isCollapsedByDefault(row.kind);
			next.set(row.id, !current);
			return next;
		});
	}, []);

	// 行文本按行对象缓存：行没换就不必重新拼接正文，流式期间只算变化的那一行
	const rowTexts = useRef(new WeakMap<DisplayRow, string>());
	const textFor = useCallback((row: DisplayRow): string => {
		const cached = rowTexts.current.get(row);
		if (cached !== undefined) {
			return cached;
		}
		const text = textOf(row.items.flatMap((item) => item.parts));
		rowTexts.current.set(row, text);
		return text;
	}, []);

	// 分叉行要复制的是这一轮最后一条答复，重试要的是最后一条用户消息，都先配好，
	// 行组件就不依赖渲染顺序
	const { forkTexts, retryEntryId, retryText, retryImages, retryRefs, retryMentions } = useMemo(() => {
		const texts = new Map<string, string>();
		let lastAnswer = "";
		let lastUser: DisplayRow | undefined;
		for (const row of rows) {
			if (row.kind === "assistant") {
				lastAnswer = textFor(row);
				continue;
			}
			if (row.kind === "user") {
				// 新一轮开始：旧答复不再属于这一轮的收尾动作
				lastAnswer = "";
				lastUser = row;
				continue;
			}
			if (row.kind === "fork") {
				texts.set(row.id, lastAnswer);
			}
		}
		const refs = lastUser === undefined ? NO_REFS : lastUser.items.flatMap((item) => item.refs ?? []);
		const userContent =
			lastUser === undefined
				? { text: "", mentions: NO_MENTIONS }
				: collectUserRowTextAndMentions(lastUser.items);
		return {
			forkTexts: texts,
			retryEntryId: lastUser?.items[0]?.entryId,
			retryText: userContent.text,
			retryImages: lastUser === undefined ? NO_IMAGES : imagesOf(lastUser.items),
			retryRefs: refs.length === 0 ? NO_REFS : refs,
			retryMentions: userContent.mentions.length === 0 ? NO_MENTIONS : userContent.mentions,
		};
	}, [rows, textFor]);

	/*
	 * 静默回收更早的历史：判据与锚点补偿都在 `use-history-reclaim.ts`，这里只把行模型与
	 * 裁剪点递进去。没接回收线时传空容器，定时器不开。
	 */
	useHistoryReclaim({
		...(reclaim ?? {
			retainMaxEntries: Number.POSITIVE_INFINITY,
			entryCount: 0,
			cutViewId: undefined,
			isStreaming: true,
			isLoadingOlder: true,
			sessionKey: undefined,
			onReclaim: () => undefined,
		}),
		scrollElement: reclaim === undefined ? null : scrollElement,
		rows,
	});

	if (rows.length === 0 && maintenance === undefined) {
		return <div className="empty">{emptyHint ?? t("transcript.empty")}</div>;
	}

	return (
		<>
			{rows.map((row) => (
				<RowView
					key={row.id}
					row={row}
					isCollapsed={overrides.get(row.id) ?? isCollapsedByDefault(row.kind)}
					firstUserRowId={firstUserRowId}
					forkText={forkTexts.get(row.id) ?? ""}
					retryEntryId={retryEntryId}
					retryText={retryText}
					retryImages={retryImages}
					retryRefs={retryRefs}
					retryMentions={retryMentions}
					now={row.kind === "fork" ? now : undefined}
					canFork={canFork}
					canRevert={canRevert}
					onToggle={toggle}
					onFork={onFork}
					onRevert={onRevert}
					onRetryTurn={onRetryTurn}
					onCopyDetails={onCopyDetails}
					onCopyText={onCopyText}
					workspaceFiles={row.kind === "user" ? workspaceFiles : undefined}
					cwd={row.kind === "user" ? cwd : undefined}
					onOpenMentionFile={row.kind === "user" ? onOpenMentionFile : undefined}
				/>
			))}

			{isCompacting ? (
				<Shell className="is-divider">
					<div className="divider" role="status" aria-live="polite" aria-busy="true">
						<span className="line" />
						<ListCollapse size={ICON_SIZE.md} aria-hidden="true" />
						<span className="group-label is-live">{t("transcript.compactionSummary")}</span>
						<span className="line" />
					</div>
				</Shell>
			) : null}

			{retry ? (
				<Shell className="is-retry" key="retry">
					<div className="retry-line">
						<span className="chip is-warn">
							<i className="dot is-warn pulse" />
							{t("transcript.retryAttempt", { attempt: retry.attempt, max: retry.maxAttempts })}
						</span>
						{retryDelayText(retry.delayMs, retryStartedAt, now, t) === undefined ? null : (
							<span className="t2">{retryDelayText(retry.delayMs, retryStartedAt, now, t)}</span>
						)}
					</div>
				</Shell>
			) : null}
		</>
	);
}
