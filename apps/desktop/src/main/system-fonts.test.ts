/**
 * 系统字体探测解析逻辑测试。
 */
import { describe, expect, it } from "vitest";
import { normalizeSystemFontFamilies, parseFcListFamilies } from "./system-fonts.ts";

describe("parseFcListFamilies", () => {
	it("拆分逗号分隔的字体族并还原反斜杠转义", () => {
		const raw = [
			"JetBrains Mono,JetBrains Mono NL",
			"Noto Sans CJK SC,思源黑体 CN",
			"Foo\\, Bar\\-Mono\\: Regular",
			"  DejaVu Sans Mono  ",
			"",
		].join("\n");
		expect(parseFcListFamilies(raw)).toEqual([
			"JetBrains Mono",
			"JetBrains Mono NL",
			"Noto Sans CJK SC",
			"思源黑体 CN",
			"Foo, Bar-Mono: Regular",
			"DejaVu Sans Mono",
		]);
	});
});

describe("normalizeSystemFontFamilies", () => {
	it("去重、过滤空项与点号开头的隐藏系统字体并排序", () => {
		expect(
			normalizeSystemFontFamilies([
				undefined,
				"",
				"  ",
				".AppleSystemUIFont",
				".SF NS",
				"Inter",
				"Fira Code",
				"Inter",
				" Maple Mono NF ",
			]),
		).toEqual(["Fira Code", "Inter", "Maple Mono NF"]);
	});
});
