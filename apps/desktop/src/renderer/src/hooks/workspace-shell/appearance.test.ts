// @vitest-environment jsdom
/**
 * 外观切换过渡冻结测试。
 *
 * 覆盖首次写入不挂 `data-theme-switching`、主题变更当帧冻结并在下一帧摘掉、
 * 重复应用相同主题不触发冻结，以及连续快速切换时取消上一帧回调。
 */
import type { FacetSettings } from "@facet/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyAppearance } from "./appearance.ts";

function makeAppearance(overrides: Partial<FacetSettings["appearance"]> = {}): FacetSettings["appearance"] {
	return {
		theme: "dark",
		lightTheme: "builtin-light",
		darkTheme: "builtin-dark",
		editorTheme: "same",
		reduceMotion: false,
		codeFont: "",
		editorFont: "",
		terminalFont: "",
		editorFontSize: 13,
		terminalFontSize: 13,
		...overrides,
	} as FacetSettings["appearance"];
}

describe("applyAppearance 主题切换冻结", () => {
	let rafQueue: Array<{ id: number; cb: FrameRequestCallback }>;
	let nextRafId: number;
	let origMatchMedia: typeof window.matchMedia | undefined;
	let origRaf: typeof window.requestAnimationFrame;
	let origCancelRaf: typeof window.cancelAnimationFrame;

	const flushRaf = (): void => {
		const batch = rafQueue.splice(0, rafQueue.length);
		for (const item of batch) {
			item.cb(0);
		}
	};

	beforeEach(() => {
		const root = document.documentElement;
		delete root.dataset.theme;
		delete root.dataset.themeBase;
		delete root.dataset.editorThemeBase;
		delete root.dataset.themeSwitching;
		rafQueue = [];
		nextRafId = 1;
		origMatchMedia = window.matchMedia;
		origRaf = window.requestAnimationFrame;
		origCancelRaf = window.cancelAnimationFrame;
		window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as unknown as typeof window.matchMedia;
		window.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
			const id = nextRafId++;
			rafQueue.push({ id, cb });
			return id;
		});
		window.cancelAnimationFrame = vi.fn((id: number) => {
			rafQueue = rafQueue.filter((item) => item.id !== id);
		});
	});

	afterEach(() => {
		flushRaf();
		if (origMatchMedia !== undefined) {
			window.matchMedia = origMatchMedia;
		}
		window.requestAnimationFrame = origRaf;
		window.cancelAnimationFrame = origCancelRaf;
	});

	it("首次应用主题不挂 data-theme-switching", () => {
		applyAppearance(makeAppearance({ theme: "dark" }));
		expect(document.documentElement.dataset.theme).toBe("builtin-dark");
		expect(document.documentElement.dataset.themeSwitching).toBeUndefined();
	});

	it("切换主题时当帧挂上冻结属性并在下一帧摘掉", () => {
		applyAppearance(makeAppearance({ theme: "dark" }));
		applyAppearance(makeAppearance({ theme: "light" }));
		expect(document.documentElement.dataset.theme).toBe("builtin-light");
		expect(document.documentElement.dataset.themeSwitching).toBe("true");
		expect(rafQueue).toHaveLength(1);

		flushRaf();
		expect(document.documentElement.dataset.themeSwitching).toBeUndefined();
	});

	it("重复应用相同主题不触发冻结", () => {
		applyAppearance(makeAppearance({ theme: "dark" }));
		applyAppearance(makeAppearance({ theme: "dark", editorFontSize: 14 }));
		expect(document.documentElement.dataset.themeSwitching).toBeUndefined();
		expect(rafQueue).toHaveLength(0);
	});

	it("连续快速切换主题时取消上一帧解锁回调，以最后一次 rAF 为准", () => {
		applyAppearance(makeAppearance({ theme: "dark" }));
		applyAppearance(makeAppearance({ theme: "light" }));
		const firstId = rafQueue[0]?.id;
		applyAppearance(makeAppearance({ theme: "dark" }));
		expect(window.cancelAnimationFrame).toHaveBeenCalledWith(firstId);
		expect(rafQueue).toHaveLength(1);
		expect(document.documentElement.dataset.themeSwitching).toBe("true");

		flushRaf();
		expect(document.documentElement.dataset.themeSwitching).toBeUndefined();
	});
});
