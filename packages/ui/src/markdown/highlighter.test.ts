// @vitest-environment node
// 高亮器是 WASM 引擎，只有 Node 环境给得出那套加载路径。
import { describe, expect, it } from "vitest";
import { CODE_DARK_THEME, getHighlighter, getHighlighterFor, highlightLines } from "./highlighter.ts";

describe("语法高亮", () => {
	it("按行输出带颜色的片段", async () => {
		const instance = await getHighlighter();
		const lines = highlightLines(
			instance,
			"const a: number = 1;\nexport function f() {}",
			"typescript",
			CODE_DARK_THEME,
		);
		expect(lines).toBeDefined();
		expect(lines?.length).toBe(2);
		const colors = new Set(lines?.flatMap((line) => line.tokens.map((token) => token.color)));
		expect(colors.size).toBeGreaterThan(1);
		expect(lines?.[0]?.tokens.map((token) => token.text).join("")).toBe("const a: number = 1;");
	});

	it("同样的输入命中缓存,返回同一份结果", async () => {
		const instance = await getHighlighter();
		const first = highlightLines(instance, "let x = 1;", "typescript", CODE_DARK_THEME);
		const second = highlightLines(instance, "let x = 1;", "typescript", CODE_DARK_THEME);
		expect(second).toBe(first);
	});

	it("不认识的语言返回空,由调用方退回纯文本", async () => {
		const instance = await getHighlighter();
		expect(highlightLines(instance, "x", "notalanguage", CODE_DARK_THEME)).toBeUndefined();
	});

	it("Orca 编辑器主题按原始 TextMate 主题加载并按行高亮", async () => {
		const { instance, themeName } = await getHighlighterFor("orca-github-dark-default");
		expect(themeName).toBe("facet-orca-github-dark-default");
		const lines = highlightLines(instance, "const a = 1;", "typescript", themeName);
		expect(lines?.[0]?.tokens.some((token) => token.color !== undefined)).toBe(true);
	});
});
