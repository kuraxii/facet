// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { prefersReducedMotion, scrollBehavior, subscribeReducedMotion } from "./reduced-motion.ts";

describe("reduced-motion", () => {
	it("识别应用内 data-reduce-motion 属性并切换滚动行为", () => {
		delete document.documentElement.dataset.reduceMotion;
		expect(prefersReducedMotion()).toBe(false);
		expect(scrollBehavior()).toBe("smooth");

		document.documentElement.dataset.reduceMotion = "true";
		expect(prefersReducedMotion()).toBe(true);
		expect(scrollBehavior()).toBe("auto");
		delete document.documentElement.dataset.reduceMotion;
	});

	it("属性变化时通知订阅者", async () => {
		const onChange = vi.fn();
		const unsubscribe = subscribeReducedMotion(onChange);
		document.documentElement.dataset.reduceMotion = "true";
		await Promise.resolve();
		expect(onChange).toHaveBeenCalled();
		unsubscribe();
		delete document.documentElement.dataset.reduceMotion;
	});
});
