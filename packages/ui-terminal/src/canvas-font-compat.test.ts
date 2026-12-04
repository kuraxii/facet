import { describe, expect, it, vi } from "vitest";
import {
	areTerminalFontsLoaded,
	normalizeCanvasFontValue,
	patchCanvasFontDescriptor,
	preloadTerminalFonts,
	TERMINAL_FONT_WEIGHT,
	TERMINAL_FONT_WEIGHT_BOLD,
} from "./canvas-font-compat.ts";

describe("normalizeCanvasFontValue", () => {
	it("去除非斜体模板拼接出的前导空白并保留原有内容", () => {
		expect(normalizeCanvasFontValue(' 400 34.375px "Maple Mono NF", monospace')).toBe(
			'400 34.375px "Maple Mono NF", monospace',
		);
		expect(normalizeCanvasFontValue("italic 600 12.5px monospace")).toBe("italic 600 12.5px monospace");
	});
});

describe("patchCanvasFontDescriptor", () => {
	it("拦截前导空白并保持幂等包装", () => {
		class FakeContext {
			#font = "10px sans-serif";
			get font(): string {
				return this.#font;
			}
			set font(value: string) {
				// 模拟 Chromium 148：遇到前导空白直接忽略赋值，停留在旧字体
				if (value.startsWith(" ")) {
					return;
				}
				this.#font = value;
			}
		}

		const ctx = new FakeContext();
		ctx.font = ' 400 34.375px "Maple Mono NF", monospace';
		expect(ctx.font).toBe("10px sans-serif");

		expect(patchCanvasFontDescriptor(FakeContext.prototype)).toBe(true);
		expect(patchCanvasFontDescriptor(FakeContext.prototype)).toBe(false);

		ctx.font = ' 400 34.375px "Maple Mono NF", monospace';
		expect(ctx.font).toBe('400 34.375px "Maple Mono NF", monospace');
	});
});

describe("preloadTerminalFonts", () => {
	it("并发请求常规与粗体字重并容忍单个字重加载失败", async () => {
		const load = vi
			.fn<(font: string) => Promise<unknown>>()
			.mockResolvedValueOnce([])
			.mockRejectedValueOnce(new Error("font failed"));

		await preloadTerminalFonts({ load }, '"Maple Mono NF", monospace', 12.5);

		expect(load).toHaveBeenCalledTimes(2);
		expect(load).toHaveBeenNthCalledWith(1, `${TERMINAL_FONT_WEIGHT} 12.5px "Maple Mono NF", monospace`);
		expect(load).toHaveBeenNthCalledWith(2, `${TERMINAL_FONT_WEIGHT_BOLD} 12.5px "Maple Mono NF", monospace`);
	});

	it("字族为空或字号无效时直接跳过", () => {
		const load = vi.fn<(font: string) => Promise<unknown>>();
		expect(preloadTerminalFonts({ load }, "   ", 12.5)).toBeUndefined();
		expect(preloadTerminalFonts({ load }, "monospace", 0)).toBeUndefined();
		expect(load).not.toHaveBeenCalled();
	});
});

describe("areTerminalFontsLoaded", () => {
	it("常规与粗体字重均已就绪时才返回 true", () => {
		const checkBoth = vi.fn().mockReturnValue(true);
		expect(areTerminalFontsLoaded({ check: checkBoth }, '"Maple Mono NF", monospace', 12.5)).toBe(true);
		expect(checkBoth).toHaveBeenCalledTimes(2);

		const checkOneMissing = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
		expect(areTerminalFontsLoaded({ check: checkOneMissing }, '"Maple Mono NF", monospace', 12.5)).toBe(
			false,
		);

		expect(areTerminalFontsLoaded({}, '"Maple Mono NF", monospace', 12.5)).toBe(false);
		expect(areTerminalFontsLoaded(undefined, '"Maple Mono NF", monospace', 12.5)).toBe(false);
	});
});
