/**
 * Markdown 顶层块切分器与流式收尾兜底。
 *
 * 将整篇 Markdown 按空行线性切分为独立的顶层块（类似 Antigravity 的块级隔离策略），
 * 配合块级 `React.memo`：流式输出时只有末尾正在增长的块重新解析，前面的稳定段落、
 * 代码块与表格完全跳过 AST 解析与 React 重建。
 */

/** 切分后的一个顶层 Markdown 块。 */
export interface MarkdownBlock {
	/** 渲染用的块文本（含必要时附带的引用链接定义） */
	readonly text: string;
	/** 在原文中的起始行号（从 0 开始） */
	readonly startLine: number;
}

const BLANK_LINE_RE = /^[ \t]*$/;
const BLOCKQUOTE_PREFIX_RE = /^(?:[ \t]*>[ \t]?)+/;
const LIST_MARKER_RE = /^(?:[*+-]|\d{1,9}[.)])(?:[ \t]+|$)/;
const FENCE_OPEN_RE = /^([`~]{3,})(.*)$/;
const LINK_REF_DEF_RE = /^\[[^\]]+\]:[ \t]*\S/;
const FOOTNOTE_RE = /\[\^[^\]]+\]/;
const HTML_OPEN_RE = /^<([a-zA-Z][a-zA-Z0-9-]*)(?:\s[^>]*)?>/;
const HTML_CLOSE_RE = /<\/([a-zA-Z][a-zA-Z0-9-]*)\s*>/g;
const VOID_HTML_TAGS = new Set([
	"area",
	"base",
	"br",
	"col",
	"embed",
	"hr",
	"img",
	"input",
	"link",
	"meta",
	"param",
	"source",
	"track",
	"wbr",
]);

/** 计算前导空白的等效列宽（tab 按 4 列对齐）。 */
function indentWidth(leading: string): number {
	let width = 0;
	for (let i = 0; i < leading.length; i += 1) {
		width += leading[i] === "\t" ? 4 - (width % 4) : 1;
	}
	return width;
}

/** 统计一行内非自闭合 HTML 开始标签的净嵌套变化。 */
function htmlDepthDelta(line: string): number {
	let delta = 0;
	const openRe = /<([a-zA-Z][a-zA-Z0-9-]*)(?:\s[^>]*)?(\/?)>/g;
	for (let match = openRe.exec(line); match !== null; match = openRe.exec(line)) {
		const tag = (match[1] ?? "").toLowerCase();
		const selfClosing = match[2] === "/";
		if (!selfClosing && !VOID_HTML_TAGS.has(tag)) {
			delta += 1;
		}
	}
	HTML_CLOSE_RE.lastIndex = 0;
	for (let match = HTML_CLOSE_RE.exec(line); match !== null; match = HTML_CLOSE_RE.exec(line)) {
		const tag = (match[1] ?? "").toLowerCase();
		if (!VOID_HTML_TAGS.has(tag)) {
			delta -= 1;
		}
	}
	return delta;
}

interface FenceState {
	readonly char: "`" | "~";
	readonly length: number;
	readonly quoted: boolean;
}

/**
 * 将 Markdown 原文按顶层空行切成独立块。
 *
 * 会跟踪围栏代码块（含引用块内围栏）、`$$` 块级公式、列表缩进延续与 HTML 标签深度，
 * 避免切碎未闭合结构；若存在引用式链接定义 `[id]: url`，会附加到各块尾部保证解析不丢失；
 * 若存在脚注 `[^id]`，则整篇保持单块确保脚注编号全局一致。
 */
export function splitMarkdownBlocks(source: string): readonly MarkdownBlock[] {
	if (source.length === 0) {
		return [];
	}
	if (FOOTNOTE_RE.test(source)) {
		return [{ text: source, startLine: 0 }];
	}
	const lines = source.replace(/\r\n?/g, "\n").split("\n");
	const blocks: MarkdownBlock[] = [];
	const linkRefs: string[] = [];

	let start = 0;
	let inList = false;
	let fence: FenceState | undefined;
	let inMath = false;
	let htmlDepth = 0;
	let prevBlank = true;
	let prevWasLinkRef = false;

	const flush = (endExclusive: number): void => {
		let end = endExclusive;
		while (end > start && BLANK_LINE_RE.test(lines[end - 1] ?? "")) {
			end -= 1;
		}
		if (end > start) {
			blocks.push({
				text: lines.slice(start, end).join("\n"),
				startLine: start,
			});
		}
	};

	for (let i = 0; i < lines.length; i += 1) {
		const line = lines[i] ?? "";
		const isBlank = BLANK_LINE_RE.test(line);
		const quoteMatch = BLOCKQUOTE_PREFIX_RE.exec(line);
		const stripped = quoteMatch !== null ? line.slice(quoteMatch[0].length) : line;
		const leading = /^[ \t]*/.exec(stripped)?.[0] ?? "";
		const indent = indentWidth(leading);
		const content = stripped.slice(leading.length);

		if (fence?.quoted && quoteMatch === null) {
			fence = undefined;
		}
		if (fence !== undefined) {
			const closeMatch = FENCE_OPEN_RE.exec(content);
			if (
				closeMatch !== null &&
				closeMatch[1]?.[0] === fence.char &&
				(closeMatch[1]?.length ?? 0) >= fence.length &&
				(closeMatch[2] ?? "").trim() === ""
			) {
				fence = undefined;
			}
			prevBlank = isBlank;
			continue;
		}

		if (indent < 4 && LIST_MARKER_RE.test(content)) {
			inList = true;
		}
		const canOpenFence = quoteMatch !== null || indent < 4 || inList;
		if (canOpenFence) {
			const openMatch = FENCE_OPEN_RE.exec(content);
			if (openMatch !== null) {
				const marker = openMatch[1] ?? "";
				const info = openMatch[2] ?? "";
				if (marker[0] !== "`" || !info.includes("`")) {
					fence = {
						char: marker[0] === "~" ? "~" : "`",
						length: marker.length,
						quoted: quoteMatch !== null,
					};
					prevBlank = isBlank;
					continue;
				}
			}
		}

		if (!isBlank && content.startsWith("$$")) {
			const rest = content.slice(2);
			if (!rest.includes("$$")) {
				inMath = !inMath;
			}
			prevBlank = isBlank;
			continue;
		}
		if (inMath) {
			prevBlank = isBlank;
			continue;
		}

		prevWasLinkRef = (prevBlank || prevWasLinkRef) && LINK_REF_DEF_RE.test(content);
		if (prevWasLinkRef) {
			linkRefs.push(content.trim());
		}

		if (HTML_OPEN_RE.test(content) || htmlDepth > 0) {
			htmlDepth = Math.max(0, htmlDepth + htmlDepthDelta(content));
		}

		prevBlank = isBlank;
		if (!isBlank || htmlDepth > 0) {
			continue;
		}

		let next = i + 1;
		while (next < lines.length && BLANK_LINE_RE.test(lines[next] ?? "")) {
			next += 1;
		}
		if (next >= lines.length) {
			break;
		}
		const nextLine = lines[next] ?? "";
		// 缩进续行或紧随的列表项与当前块保持在一起
		if (/^\s/.test(nextLine) || LIST_MARKER_RE.test(nextLine)) {
			continue;
		}
		flush(i);
		start = next;
		inList = false;
		i = next - 1;
	}

	flush(lines.length);
	if (blocks.length === 0) {
		return [{ text: source, startLine: 0 }];
	}
	if (linkRefs.length === 0) {
		return blocks;
	}
	const refSuffix = `\n\n${linkRefs.join("\n")}`;
	return blocks.map((block) => ({
		...block,
		text: `${block.text}${refSuffix}`,
	}));
}

/**
 * 为流式末尾块补齐尚未闭合的围栏代码块，避免流式期间整段代码退化成裸反引号文本。
 */
export function closeStreamingMarkdown(text: string): string {
	const lines = text.replace(/\r\n?/g, "\n").split("\n");
	let fence: FenceState | undefined;
	for (const line of lines) {
		const quoteMatch = BLOCKQUOTE_PREFIX_RE.exec(line);
		const stripped = quoteMatch !== null ? line.slice(quoteMatch[0].length) : line;
		const content = stripped.replace(/^[ \t]*/, "");
		if (fence?.quoted && quoteMatch === null) {
			fence = undefined;
		}
		if (fence !== undefined) {
			const closeMatch = FENCE_OPEN_RE.exec(content);
			if (
				closeMatch !== null &&
				closeMatch[1]?.[0] === fence.char &&
				(closeMatch[1]?.length ?? 0) >= fence.length &&
				(closeMatch[2] ?? "").trim() === ""
			) {
				fence = undefined;
			}
			continue;
		}
		const openMatch = FENCE_OPEN_RE.exec(content);
		if (openMatch !== null) {
			const marker = openMatch[1] ?? "";
			const info = openMatch[2] ?? "";
			if (marker[0] !== "`" || !info.includes("`")) {
				fence = {
					char: marker[0] === "~" ? "~" : "`",
					length: marker.length,
					quoted: quoteMatch !== null,
				};
			}
		}
	}
	if (fence === undefined) {
		return text;
	}
	const closer = fence.char.repeat(fence.length);
	return `${text}\n${closer}`;
}

/** 判断一个块是否可能包含数学公式，用于按需裁剪 `remark-math` / `rehype-katex`。 */
export function blockMayContainMath(text: string): boolean {
	return text.includes("$") || text.includes("\\(") || text.includes("\\[");
}
