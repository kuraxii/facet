/**
 * 字体族组装、候选排序与键盘首字母定位纯函数测试。
 */
import { describe, expect, it } from "vitest";
import { buildMonoFontFamily, buildUiFontFamily, splitFontFamilyList } from "../styles/font-families.ts";
import {
	buildFontSuggestions,
	findTypeaheadFontIndex,
	getFallbackTerminalFonts,
	isSymbolFontFamily,
} from "./font-suggestions.ts";

describe("font-families", () => {
	it("拆分逗号分隔的字体列表并去除引号", () => {
		expect(splitFontFamilyList("\"JetBrains Mono\", 'Noto Sans SC', monospace")).toEqual([
			"JetBrains Mono",
			"Noto Sans SC",
			"monospace",
		]);
	});

	it("组装等宽字体栈时为带空格字体加引号并保留中文与等宽兜底", () => {
		const built = buildMonoFontFamily("Fira Code");
		expect(built).toContain('"Fira Code", "Maple Mono NF", "Noto Sans SC Variable"');
		expect(built.endsWith("monospace")).toBe(true);
	});

	it("重复指定内置字体时去重且 CSS 关键字不加引号", () => {
		const built = buildUiFontFamily('"Inter", system-ui');
		expect(built).toBe(
			'"Inter", system-ui, "Noto Sans SC Variable", "Noto Sans SC", ui-sans-serif, sans-serif',
		);
	});
});

describe("font-suggestions", () => {
	it("识别纯符号字体", () => {
		expect(isSymbolFontFamily("Wingdings 2")).toBe(true);
		expect(isSymbolFontFamily("JetBrains Mono")).toBe(false);
	});

	it("系统字体列表非空时直接展示系统字体，不额外插入内置字体", () => {
		const list = buildFontSuggestions(["Consolas", "JetBrains Mono"], "Custom Mono", ["ShouldNotUse"]);
		expect(list).toEqual(["Consolas", "JetBrains Mono", "Custom Mono"]);
	});

	it("系统字体为空时回退到对应平台预设候选", () => {
		const macFallbacks = getFallbackTerminalFonts("MacIntel");
		const list = buildFontSuggestions([], "", macFallbacks);
		expect(list).toEqual(macFallbacks);
	});

	it("按首字母在默认文案与字体列表中环形跳选", () => {
		const items = ["", "Fira Code", "JetBrains Mono", "Source Code Pro"];
		expect(findTypeaheadFontIndex(items, "j", "Default", 0)).toBe(2);
		expect(findTypeaheadFontIndex(items, "d", "Default", 2)).toBe(0);
		expect(findTypeaheadFontIndex(items, "z", "Default", 0)).toBe(-1);
	});
});
