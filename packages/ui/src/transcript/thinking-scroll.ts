/**
 * 流式思考块的粘底跟随纯逻辑。
 *
 * 与主对话容器解耦：思考正文自身是 `max-height: 320px; overflow: auto` 的内层滚动盒，
 * 只有在流式输出且用户未主动上滚时才自动触底。
 */

/** 距底部多少像素以内仍视为贴底。 */
export const THINK_PIN_THRESHOLD = 24;

/** 高 DPI 与缩放取整下仍视为紧贴底部的亚像素容差，像素。 */
export const THINK_BOTTOM_EPSILON = 1.5;

/** 判定 `scrollTop` 确实向上移动的最小阈值，像素。 */
export const THINK_SCROLL_UP_EPSILON = 1;

/** 滚动盒的几何快照。 */
export interface ThinkingScrollMetrics {
	readonly scrollTop: number;
	readonly scrollHeight: number;
	readonly clientHeight: number;
}

/** 思考块内层滚动跟随状态。 */
export interface ThinkingScrollState {
	/** 当前是否处于贴底跟随态 */
	readonly pinned: boolean;
	/** 上一次同步或滚动事件记录的 `scrollTop` */
	readonly lastScrollTop: number;
}

/** 贴底时 `scrollTop` 的目标值。 */
export function thinkingBottomTop(metrics: ThinkingScrollMetrics): number {
	return Math.max(0, metrics.scrollHeight - metrics.clientHeight);
}

/** 当前距底部的像素距离。 */
export function thinkingDistanceFromBottom(metrics: ThinkingScrollMetrics): number {
	return metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight;
}

/**
 * 兜底检测 `onScroll` 尚未派发前是否已发生同步上滚。
 *
 * 若只是内容收缩导致浏览器夹小 `scrollTop`（距底 `<= THINK_BOTTOM_EPSILON`），不视为上滚。
 */
export function hasThinkingScrolledUp(state: ThinkingScrollState, metrics: ThinkingScrollMetrics): boolean {
	if (!state.pinned) {
		return false;
	}
	if (metrics.scrollTop >= state.lastScrollTop - THINK_SCROLL_UP_EPSILON) {
		return false;
	}
	return thinkingDistanceFromBottom(metrics) > THINK_BOTTOM_EPSILON;
}

/** 根据最新滚动几何归约下一个跟随状态；内容增高但 `scrollTop` 未减小时保持原 `pinned`。 */
export function reduceThinkingScroll(
	state: ThinkingScrollState,
	metrics: ThinkingScrollMetrics,
): ThinkingScrollState {
	const distance = thinkingDistanceFromBottom(metrics);
	if (distance <= THINK_PIN_THRESHOLD) {
		return { pinned: true, lastScrollTop: metrics.scrollTop };
	}
	const movedUp = metrics.scrollTop < state.lastScrollTop - THINK_SCROLL_UP_EPSILON;
	return {
		pinned: movedUp ? false : state.pinned,
		lastScrollTop: metrics.scrollTop,
	};
}

/** 判断一次滚轮事件是否应立即解除思考块粘底。 */
export function shouldUnpinThinkingOnWheel(deltaY: number, scrollTop: number): boolean {
	return deltaY < 0 && scrollTop > 0;
}
