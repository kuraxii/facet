import { describe, expect, it } from "vitest";
import {
	hasThinkingScrolledUp,
	reduceThinkingScroll,
	shouldUnpinThinkingOnWheel,
	thinkingBottomTop,
	thinkingDistanceFromBottom,
} from "./thinking-scroll.ts";

describe("thinking-scroll", () => {
	it("计算底部目标与距底距离", () => {
		expect(thinkingBottomTop({ scrollTop: 0, scrollHeight: 200, clientHeight: 320 })).toBe(0);
		expect(thinkingBottomTop({ scrollTop: 0, scrollHeight: 800, clientHeight: 320 })).toBe(480);
		expect(thinkingDistanceFromBottom({ scrollTop: 400, scrollHeight: 800, clientHeight: 320 })).toBe(80);
	});

	it("流式增高导致距底变大但 scrollTop 未减小时保持贴底", () => {
		const next = reduceThinkingScroll(
			{ pinned: true, lastScrollTop: 180 },
			{ scrollTop: 180, scrollHeight: 700, clientHeight: 320 },
		);
		expect(next).toEqual({ pinned: true, lastScrollTop: 180 });
	});

	it("用户上滚超出阈值后脱离贴底，滚回底部附近后重新吸附", () => {
		const unpinned = reduceThinkingScroll(
			{ pinned: true, lastScrollTop: 480 },
			{ scrollTop: 300, scrollHeight: 800, clientHeight: 320 },
		);
		expect(unpinned).toEqual({ pinned: false, lastScrollTop: 300 });

		const repinned = reduceThinkingScroll(unpinned, {
			scrollTop: 465,
			scrollHeight: 800,
			clientHeight: 320,
		});
		expect(repinned).toEqual({ pinned: true, lastScrollTop: 465 });
	});

	it("hasThinkingScrolledUp 识别同步上滚并忽略底部收缩钳制", () => {
		expect(
			hasThinkingScrolledUp(
				{ pinned: true, lastScrollTop: 480 },
				{ scrollTop: 360, scrollHeight: 800, clientHeight: 320 },
			),
		).toBe(true);
		expect(
			hasThinkingScrolledUp(
				{ pinned: true, lastScrollTop: 480 },
				{ scrollTop: 280, scrollHeight: 600, clientHeight: 320 },
			),
		).toBe(false);
		expect(
			hasThinkingScrolledUp(
				{ pinned: false, lastScrollTop: 300 },
				{ scrollTop: 100, scrollHeight: 800, clientHeight: 320 },
			),
		).toBe(false);
	});

	it("shouldUnpinThinkingOnWheel 仅在上滚且未到顶时返回真", () => {
		expect(shouldUnpinThinkingOnWheel(-12, 100)).toBe(true);
		expect(shouldUnpinThinkingOnWheel(-12, 0)).toBe(false);
		expect(shouldUnpinThinkingOnWheel(12, 100)).toBe(false);
	});
});
