/**
 * 对话行增量测高、前插滚动补偿与脏行监听。
 *
 * 将「结构变化触发的测高/锚定」从 `[rows]` 依赖中彻底解耦：
 * - 上游提供 `ChatMutation` 时，结构键为 `${sessionKey}:${seq}:${kind}`，流式原地更新文本时
 *   React 根本不调度该 `useLayoutEffect`，内部直接按 `switch (kind)` 分派，不再靠 `firstId`/`count` 反推。
 * - 嵌入式或测试未传入 `mutation` 时，回退到 `${sessionKey}:${firstId}:${rows.length}` 结构指纹。
 * - 同时托管宽度停稳重测（`ResizeObserver`）与离屏内容变更标脏（`MutationObserver`）。
 */
import type { ChatMutation, ChatMutationKind } from "@facet/client-core";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { DisplayRow } from "./group.ts";
import { forgetRowMeasure, measureStaleRows, ROW_MEASURE_SETTLE_MS } from "./row-measure.ts";

/** 连续滚动停顿多久后刷新一次视口锚点，避免每次 `scroll` 事件都做命中测试。 */
const ANCHOR_CAPTURE_SETTLE_MS = 100;

/** 顶部续载预热区高度：进入该区域时按帧合并刷新锚点，确保异步 `prepend` 返回前锚点已就绪。 */
const TOP_ANCHOR_ZONE_PX = 360;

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

/** 测高与滚动补偿的输入参数。 */
export interface RowMeasurementOptions {
	/** 正文滚动容器 */
	readonly scrollElement: HTMLElement | null;
	/** 当前会话标识，切换会话时重置测高基线 */
	readonly sessionKey: string | undefined;
	/** 上游显式给出的结构变更语义；缺省时按首行与行数推导 */
	readonly mutation: ChatMutation | undefined;
	/** 当前分组后的渲染行 */
	readonly rows: readonly DisplayRow[];
}

/**
 * 仅在列表结构发生变化时执行增量测高与视口锚定补偿；
 * 流式期间不触发任何 `scrollHeight` 读取或强制布局。
 */
export function useRowMeasurement({
	scrollElement,
	sessionKey,
	mutation,
	rows,
}: RowMeasurementOptions): void {
	const anchor = useRef<{ element: HTMLElement | null; top: number }>({ element: null, top: 0 });
	const previousHeightRef = useRef(0);
	const previousFallbackRef = useRef<{
		sessionKey: string | undefined;
		firstId: string;
		count: number;
	} | null>(null);
	const firstId = rows[0]?.id ?? "";
	const structureKey =
		mutation !== undefined
			? `${sessionKey ?? ""}:${mutation.seq}:${mutation.kind}`
			: `${sessionKey ?? ""}:${firstId}:${rows.length}`;
	const kindRef = useRef<ChatMutationKind | undefined>(mutation?.kind);
	kindRef.current = mutation?.kind;
	const rowsRef = useRef(rows);
	rowsRef.current = rows;
	const sessionKeyRef = useRef(sessionKey);
	sessionKeyRef.current = sessionKey;

	// biome-ignore lint/correctness/useExhaustiveDependencies: 仅在结构键变化时执行测高与锚定，流式更新文本时不调度
	useLayoutEffect(() => {
		if (scrollElement === null) {
			return;
		}
		const currentRows = rowsRef.current;
		const currentFirstId = currentRows[0]?.id ?? "";
		const currentSession = sessionKeyRef.current;
		const previousFallback = previousFallbackRef.current;
		let kind = kindRef.current;
		if (kind === undefined) {
			const isReset =
				previousFallback === null ||
				previousFallback.sessionKey !== currentSession ||
				(previousFallback.firstId !== currentFirstId &&
					!currentRows.some((row) => row.id === previousFallback.firstId));
			kind = isReset ? "reset" : previousFallback.firstId !== currentFirstId ? "prepend" : "append";
		}
		previousFallbackRef.current = {
			sessionKey: currentSession,
			firstId: currentFirstId,
			count: currentRows.length,
		};

		switch (kind) {
			case "reset": {
				// 切会话或重置时不再同步全量测高，让 content-visibility: auto 在首帧跳过离屏行；
				// 仅在后续 prepend / append 增量变化时测高并做滚动锚定补偿。
				anchor.current = captureVisibleAnchor(scrollElement);
				break;
			}
			case "prepend": {
				const before = anchor.current;
				measureStaleRows(scrollElement);
				if (before.element?.isConnected) {
					const delta = before.element.getBoundingClientRect().top - before.top;
					if (delta !== 0) {
						scrollElement.scrollTop += delta;
					}
				} else {
					scrollElement.scrollTop += scrollElement.scrollHeight - previousHeightRef.current;
				}
				anchor.current = captureVisibleAnchor(scrollElement);
				break;
			}
			case "append": {
				const before = captureVisibleAnchor(scrollElement);
				const result = measureStaleRows(scrollElement);
				if (result.dirty > 0 && before.element?.isConnected) {
					const delta = before.element.getBoundingClientRect().top - before.top;
					if (delta !== 0) {
						scrollElement.scrollTop += delta;
					}
				}
				anchor.current = captureVisibleAnchor(scrollElement);
				break;
			}
			case "trim": {
				anchor.current = captureVisibleAnchor(scrollElement);
				break;
			}
		}
		previousHeightRef.current = scrollElement.scrollHeight;
	}, [scrollElement, structureKey]);

	// 宽度停稳后重测：仅关注 clientWidth 变化，忽略输入框换行等纯高度变化
	useEffect(() => {
		if (scrollElement === null) {
			return;
		}
		const element = scrollElement;
		let anchorFrame = 0;
		let anchorTimer = 0;
		const remember = (): void => {
			if (anchorFrame !== 0) {
				cancelAnimationFrame(anchorFrame);
				anchorFrame = 0;
			}
			window.clearTimeout(anchorTimer);
			anchorTimer = 0;
			anchor.current = captureVisibleAnchor(element);
		};
		const onScroll = (): void => {
			window.clearTimeout(anchorTimer);
			anchorTimer = window.setTimeout(remember, ANCHOR_CAPTURE_SETTLE_MS);
			if (element.scrollTop <= TOP_ANCHOR_ZONE_PX && anchorFrame === 0) {
				anchorFrame = requestAnimationFrame(remember);
			}
		};
		remember();
		element.addEventListener("scroll", onScroll, { passive: true });
		let lastWidth = Math.round(element.clientWidth);
		let timer = 0;
		const settle = (): void => {
			// 流式期间或正在拖拽/缩放窗口时不做全量重测：等动作结束后再补，避免长任务打断帧率
			if (
				document.documentElement.hasAttribute("data-window-resizing") ||
				element.querySelector(".row.is-streaming") !== null
			) {
				window.clearTimeout(timer);
				timer = window.setTimeout(settle, ROW_MEASURE_SETTLE_MS * 2);
				return;
			}
			const result = measureStaleRows(element);
			const pinned = anchor.current;
			if (result.dirty > 0 && pinned.element?.isConnected) {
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
			if (anchorFrame !== 0) {
				cancelAnimationFrame(anchorFrame);
			}
			window.clearTimeout(anchorTimer);
			window.clearTimeout(timer);
			element.removeEventListener("scroll", onScroll);
			observer.disconnect();
		};
	}, [scrollElement]);

	// 离屏内容变动标脏，流式写入中的行跳过（视口内 auto 会自动跟随）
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
}
