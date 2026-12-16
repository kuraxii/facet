/**
 * 字体选择器候选排序与键盘首字母定位纯逻辑。
 */

/** 图形符号或象形文字体：在下拉里不用自身字体渲染名称，避免字形不可读。 */
const SYMBOL_FONT_FAMILIES = new Set([
	"webdings",
	"wingdings",
	"wingdings 2",
	"wingdings 3",
	"marlett",
	"symbol",
	"mt extra",
	"bookshelf symbol 7",
	"d050000l",
	"standard symbols ps",
]);

/** 判断某字体名称是否为纯符号字体（不适合用自身字体展示名称）。 */
export function isSymbolFontFamily(fontFamily: string): boolean {
	return SYMBOL_FONT_FAMILIES.has(fontFamily.trim().toLowerCase());
}

/** 按运行平台返回缺省的常见等宽字体候选（系统字体尚未加载或无法读取时兜底）。 */
export function getFallbackTerminalFonts(platformOverride?: string): string[] {
	const nav =
		typeof navigator !== "undefined"
			? (navigator as Navigator & { userAgentData?: { platform?: string } })
			: null;
	const raw = platformOverride ?? nav?.userAgentData?.platform ?? nav?.platform ?? "";
	const normalized = raw.toLowerCase();

	if (normalized.includes("mac") || normalized.includes("darwin")) {
		return ["SF Mono", "Menlo", "Monaco", "JetBrains Mono", "Fira Code"];
	}
	if (normalized.includes("win")) {
		return ["Cascadia Mono", "Consolas", "Lucida Console", "JetBrains Mono", "Fira Code"];
	}
	return [
		"JetBrains Mono",
		"Fira Code",
		"DejaVu Sans Mono",
		"Liberation Mono",
		"Ubuntu Mono",
		"Noto Sans Mono",
	];
}

/** 组装字体选择器的候选清单（系统字体非空时直接列系统字体，否则退回平台预设候选；「默认」首项由选择器统一置于顶部）。 */
export function buildFontSuggestions(
	systemFonts: readonly string[],
	currentValue = "",
	fallbackFonts: readonly string[] = getFallbackTerminalFonts(),
): string[] {
	const merged = [...(systemFonts.length > 0 ? systemFonts : fallbackFonts)];
	const trimmedCurrent = currentValue.trim();
	if (trimmedCurrent.length > 0) {
		merged.push(trimmedCurrent);
	}
	return Array.from(new Set(merged.filter((font) => font.trim().length > 0)));
}

/** 从当前位置之后环形查找以指定字母/前缀开头的字体下标，找不到时返回 `-1`。 */
export function findTypeaheadFontIndex(
	suggestions: readonly string[],
	prefix: string,
	defaultOptionLabel: string,
	startAfterIndex: number,
): number {
	const normalized = prefix.trim().toLowerCase();
	if (normalized.length === 0 || suggestions.length === 0) {
		return -1;
	}
	const count = suggestions.length;
	const origin = startAfterIndex >= 0 ? (startAfterIndex + 1) % count : 0;
	for (let offset = 0; offset < count; offset += 1) {
		const index = (origin + offset) % count;
		const label = (suggestions[index] || defaultOptionLabel).toLowerCase();
		if (label.startsWith(normalized)) {
			return index;
		}
	}
	return -1;
}
