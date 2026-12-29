/**
 * Shiki 语法高亮 Web Worker。
 *
 * 将 WASM 分词与主题/语言按需加载完全移出主线程；大代码块先回传首屏行（`priority`），
 * 其余行按固定块大小渐进回传（`chunk`），避免长代码阻塞滚动与输入。
 */
import type { AppThemeId } from "@facet/protocol";
import { type BundledTheme, createHighlighter, type Highlighter } from "shiki";
import { editorThemeDescriptor } from "../theme/editor-themes.ts";

/** 缺省深色/浅色主题名。 */
const CODE_DARK_THEME = "github-dark";
const CODE_LIGHT_THEME = "github-light";

/** 预热常用语言清单。 */
const PRELOAD_LANGS = [
	"shellscript",
	"typescript",
	"javascript",
	"tsx",
	"json",
	"yaml",
	"markdown",
	"python",
	"rust",
	"go",
	"diff",
	"html",
	"css",
	"sql",
];

/** 每次 chunk 回传的最大行数。 */
const CHUNK_LINES = 120;

interface HighlightToken {
	readonly text: string;
	readonly color: string | undefined;
}

interface HighlightLine {
	readonly tokens: readonly HighlightToken[];
}

interface HighlightRequest {
	readonly id: number;
	readonly code: string;
	readonly language: string;
	readonly editorThemeId: AppThemeId;
	readonly priorityLines: number;
}

type HighlightResponse =
	| {
			readonly id: number;
			readonly type: "priority" | "chunk";
			readonly startLine: number;
			readonly lines: readonly HighlightLine[];
	  }
	| {
			readonly id: number;
			readonly type: "done";
			readonly startLine?: number;
			readonly lines?: readonly HighlightLine[];
	  }
	| {
			readonly id: number;
			readonly type: "unsupported";
	  };

let highlighterPromise: Promise<Highlighter> | undefined;

function getWorkerHighlighter(): Promise<Highlighter> {
	highlighterPromise ??= createHighlighter({
		themes: [CODE_DARK_THEME, CODE_LIGHT_THEME],
		langs: PRELOAD_LANGS,
	});
	return highlighterPromise;
}

function post(message: HighlightResponse): void {
	(self as unknown as { postMessage: (msg: HighlightResponse) => void }).postMessage(message);
}

self.onmessage = (event: MessageEvent<HighlightRequest>): void => {
	const { id, code, language, editorThemeId, priorityLines } = event.data;
	void (async () => {
		try {
			const instance = await getWorkerHighlighter();
			const descriptor = editorThemeDescriptor(editorThemeId);
			if (
				descriptor.rawShikiTheme !== undefined &&
				!instance.getLoadedThemes().includes(descriptor.shikiName as BundledTheme)
			) {
				await instance.loadTheme(descriptor.rawShikiTheme as unknown as BundledTheme);
			}
			const loadedLangs = instance.getLoadedLanguages();
			if (!loadedLangs.includes(language)) {
				await instance.loadLanguage(language as Parameters<Highlighter["loadLanguage"]>[0]);
			}
			const result = instance.codeToTokens(code, {
				lang: language as Parameters<Highlighter["codeToTokens"]>[1]["lang"],
				theme: descriptor.shikiName as BundledTheme,
			});
			const lines: HighlightLine[] = result.tokens.map((line) => ({
				tokens: line.map((token) => ({
					text: token.content,
					color: token.color,
				})),
			}));
			if (lines.length <= priorityLines) {
				post({ id, type: "done", startLine: 0, lines });
				return;
			}
			post({ id, type: "priority", startLine: 0, lines: lines.slice(0, priorityLines) });
			for (let offset = priorityLines; offset < lines.length; offset += CHUNK_LINES) {
				post({
					id,
					type: "chunk",
					startLine: offset,
					lines: lines.slice(offset, offset + CHUNK_LINES),
				});
			}
			post({ id, type: "done" });
		} catch {
			post({ id, type: "unsupported" });
		}
	})();
};
