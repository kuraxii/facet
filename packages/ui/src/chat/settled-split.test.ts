import { describe, expect, it } from "vitest";
import { LAYOUT_PX } from "../layout/layout-contract.ts";
import { clampSettledHeight, settledHeightBounds } from "./settled-split.ts";

describe("侧栏两段的高度分配", () => {
	it("上限给队列留住它的下限", () => {
		const bounds = settledHeightBounds(600);
		expect(bounds.min).toBe(LAYOUT_PX.sidebar.settledMinHeight);
		expect(bounds.max).toBe(600 - LAYOUT_PX.sidebar.queueMinHeight);
	});

	it("正文比分段下限之和还矮时上限退到下限", () => {
		const bounds = settledHeightBounds(40);
		expect(bounds.max).toBe(bounds.min);
	});

	it("夹进范围，算不出有限数时退回起点", () => {
		expect(clampSettledHeight(120.4, 600, 200)).toBe(120);
		expect(clampSettledHeight(10, 600, 200)).toBe(LAYOUT_PX.sidebar.settledMinHeight);
		expect(clampSettledHeight(9_999, 600, 200)).toBe(600 - LAYOUT_PX.sidebar.queueMinHeight);
		expect(clampSettledHeight(Number.NaN, 600, 200)).toBe(200);
		expect(clampSettledHeight(Number.POSITIVE_INFINITY, 600, 200)).toBe(200);
	});
});
