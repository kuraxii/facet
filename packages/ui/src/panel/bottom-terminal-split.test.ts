/**
 * 主栏底部终端高度钳制与拖收判定的纯函数单测。
 */
import { describe, expect, it } from "vitest";
import {
	BOTTOM_TERMINAL_DEFAULT_HEIGHT,
	BOTTOM_TERMINAL_MIN_HEIGHT,
	clampBottomTerminalHeight,
	maxBottomTerminalHeight,
	shouldDragCollapseBottomTerminal,
} from "./bottom-terminal-split.ts";

describe("bottom-terminal-split", () => {
	it("按比例与上方最小高度双约束计算最大高度", () => {
		expect(maxBottomTerminalHeight(800)).toBe(Math.floor(800 * 0.72));
		// 主列较矮时以保留上方 160px 为准，且不低于最小高度
		expect(maxBottomTerminalHeight(320)).toBe(160);
		expect(maxBottomTerminalHeight(200)).toBe(BOTTOM_TERMINAL_MIN_HEIGHT);
	});

	it("钳制期望高度到合法范围并处理非法输入", () => {
		expect(clampBottomTerminalHeight(100, 800)).toBe(BOTTOM_TERMINAL_MIN_HEIGHT);
		expect(clampBottomTerminalHeight(300.4, 800)).toBe(300);
		expect(clampBottomTerminalHeight(900, 800)).toBe(maxBottomTerminalHeight(800));
		expect(clampBottomTerminalHeight(Number.NaN, 800)).toBe(BOTTOM_TERMINAL_DEFAULT_HEIGHT);
	});

	it("拖到最小高度一半以下判定为收起", () => {
		expect(shouldDragCollapseBottomTerminal(BOTTOM_TERMINAL_MIN_HEIGHT / 2 - 1)).toBe(true);
		expect(shouldDragCollapseBottomTerminal(BOTTOM_TERMINAL_MIN_HEIGHT / 2)).toBe(false);
		expect(shouldDragCollapseBottomTerminal(200)).toBe(false);
	});
});
