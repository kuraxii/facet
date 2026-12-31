/**
 * 主栏底部终端抽屉的高度边界与拖收判定（纯逻辑，不依赖 DOM）。
 *
 * 与 `settled-split.ts` 同口径：上下拖动分隔条时每帧调用这里钳制高度，既防止终端被压扁到
 * 看不清命令行，也给上方对话区留出最低阅读高度；往下拖过最小高度一半时松手直接收起抽屉。
 */

/** 底部终端默认高度，像素。 */
export const BOTTOM_TERMINAL_DEFAULT_HEIGHT = 260;

/** 底部终端最小可用高度，像素。 */
export const BOTTOM_TERMINAL_MIN_HEIGHT = 140;

/** 底部终端占主列高度的最大比例。 */
export const BOTTOM_TERMINAL_MAX_RATIO = 0.72;

/** 上方主内容区至少保留的高度，像素。 */
export const BOTTOM_TERMINAL_MIN_MAIN_HEIGHT = 160;

/** 计算在给定主列高度下底部终端允许的最大高度。 */
export function maxBottomTerminalHeight(mainHeight: number): number {
	if (!Number.isFinite(mainHeight) || mainHeight <= 0) {
		return BOTTOM_TERMINAL_DEFAULT_HEIGHT;
	}
	const byRatio = Math.floor(mainHeight * BOTTOM_TERMINAL_MAX_RATIO);
	const byRemainder = Math.floor(mainHeight - BOTTOM_TERMINAL_MIN_MAIN_HEIGHT);
	return Math.max(BOTTOM_TERMINAL_MIN_HEIGHT, Math.min(byRatio, byRemainder));
}

/** 把期望高度钳制到合法区间内，并取整像素。 */
export function clampBottomTerminalHeight(desired: number, mainHeight: number): number {
	if (!Number.isFinite(desired)) {
		return BOTTOM_TERMINAL_DEFAULT_HEIGHT;
	}
	const max = maxBottomTerminalHeight(mainHeight);
	return Math.round(Math.min(max, Math.max(BOTTOM_TERMINAL_MIN_HEIGHT, desired)));
}

/** 拖到最小高度一半以下松手时收起底部终端。 */
export function shouldDragCollapseBottomTerminal(desired: number): boolean {
	return Number.isFinite(desired) && desired < BOTTOM_TERMINAL_MIN_HEIGHT / 2;
}
