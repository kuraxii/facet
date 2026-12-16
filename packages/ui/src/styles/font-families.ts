/**
 * 随包分发的字体族名。
 *
 * 界面字体是 Inter 加 Noto Sans SC；等宽字体是 Maple Mono 的 Nerd Font 构建的子集，只含
 * Latin、符号、制表符与 Nerd Font 图标，**不含汉字**——等宽语境里的汉字由 `--font-mono` 栈
 * 第二位的界面中文字体接手，所以这里的族名里不带 CN。
 *
 * 设置里的三处字体留空时用的就是这个族名，占位提示也写它：设了代码字体时编辑器与终端跟着走，
 * 提示跟着写那个字体。
 */
export const MONO_FONT_FAMILY = "Maple Mono NF";

/** CSS 通用字体关键字与厂商前缀：在 `font-family` 列表里保留原样，不加引号。 */
const CSS_FONT_KEYWORDS = new Set([
	"serif",
	"sans-serif",
	"monospace",
	"cursive",
	"fantasy",
	"system-ui",
	"ui-serif",
	"ui-sans-serif",
	"ui-monospace",
	"ui-rounded",
	"blinkmacsystemfont",
]);

function isCssFontKeyword(fontFamily: string): boolean {
	return fontFamily.startsWith("-") || CSS_FONT_KEYWORDS.has(fontFamily.toLowerCase());
}

function quoteFontFamilyOrKeyword(fontFamily: string): string {
	return isCssFontKeyword(fontFamily) ? fontFamily : JSON.stringify(fontFamily);
}

const isQuote = (char: string): boolean => char === '"' || char === "'";

function unquoteFontFamily(fontFamily: string): string {
	const trimmed = fontFamily.trim();
	let start = 0;
	let end = trimmed.length;
	while (start < end && isQuote(trimmed[start] ?? "")) {
		start += 1;
	}
	while (end > start && isQuote(trimmed[end - 1] ?? "")) {
		end -= 1;
	}
	return trimmed.slice(start, end).trim();
}

/** 拆出逗号分隔的字体族名列表并去掉外层引号。 */
export function splitFontFamilyList(fontFamily: string): string[] {
	return fontFamily.split(",").map(unquoteFontFamily).filter(Boolean);
}

interface FontFallback {
	readonly lower: string;
	readonly quoted: string;
}

function prepareFallbacks(fallbacks: readonly string[]): readonly FontFallback[] {
	return fallbacks.map((fallback) => ({
		lower: fallback.toLowerCase(),
		quoted: quoteFontFamilyOrKeyword(fallback),
	}));
}

function fontFamilyListBuilder(
	fallbacks: readonly string[],
): (fontFamily: string | null | undefined) => string {
	const prepared = prepareFallbacks(fallbacks);
	return (fontFamily) => {
		const families = splitFontFamilyList(fontFamily ?? "");
		const listed = new Set(families.map((family) => family.toLowerCase()));
		return [
			...families.map(quoteFontFamilyOrKeyword),
			...prepared.filter(({ lower }) => !listed.has(lower)).map(({ quoted }) => quoted),
		].join(", ");
	};
}

/** 将等宽/代码/终端字体配置组装成带汉字与系统等宽兜底的 CSS `font-family` 字符串。 */
export const buildMonoFontFamily = fontFamilyListBuilder([
	MONO_FONT_FAMILY,
	"Noto Sans SC Variable",
	"Noto Sans SC",
	"ui-monospace",
	"SFMono-Regular",
	"Menlo",
	"monospace",
]);

/** 将字体名称组装成用于下拉列表预览的 CSS `font-family` 字符串。 */
export const buildUiFontFamily = fontFamilyListBuilder([
	"Inter",
	"Noto Sans SC Variable",
	"Noto Sans SC",
	"ui-sans-serif",
	"system-ui",
	"sans-serif",
]);
