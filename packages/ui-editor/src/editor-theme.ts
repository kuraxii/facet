/**
 * 代码面的配色。
 *
 * 颜色全部取自根节点的 CSS 变量：编辑器表面由解析后的编辑器主题给出，语法色由主题的
 * `tokenColors` 提取成 `--syntax-*`，没有自定义时退回 base.css 里的语义色。
 */
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { VISUAL_PX } from "@facet/ui/visual-contract";

/** 从根节点读一个变量的值。 */
function readVar(name: string, fallback: string): string {
	const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
	return value.length > 0 ? value : fallback;
}

/** 编辑器的视觉令牌。 */
export interface EditorPalette {
	/** 是否深色模式 */
	dark: boolean;
	/** 背景 */
	background: string;
	/** 正文 */
	foreground: string;
	/** 次要文本，行号与空状态用它 */
	muted: string;
	/** 强调色，选中与光标 */
	accent: string;
	/** 选区底色 */
	selection: string;
	/** 比正文底色浅一档的表面：搜索命中、面板与折叠标记用它 */
	raised: string;
	/** 标题到第一行正文的间距 */
	headGap: string;
	/** 等宽字体栈 */
	monoFont: string;
	/** 字号 */
	fontSize: string;
}

/** 现读一份令牌。 */
export function readEditorPalette(): EditorPalette {
	return {
		dark:
			(document.documentElement.dataset.editorThemeBase ?? document.documentElement.dataset.themeBase) !==
			"light",
		background: readVar("--editor-surface", readVar("--ui-surface-1", "#18181b")),
		foreground: readVar("--editor-fg", readVar("--ui-ink-primary", "#fafafa")),
		muted: readVar("--ui-ink-tertiary", "#71717a"),
		accent: readVar("--accent-fg", "#fafafa"),
		selection: readVar("--ui-fill-active", "#3f3f46"),
		raised: readVar("--ui-surface-3", "#27272a"),
		headGap: readVar("--editor-head-gap", `${VISUAL_PX.editorHeadGap}px`),
		monoFont: readVar("--font-editor", readVar("--font-mono", "ui-monospace, monospace")),
		fontSize: readVar("--editor-size", "13px"),
	};
}

/** 编辑器的样式。 */
export function editorTheme(palette: EditorPalette): Extension {
	return EditorView.theme(
		{
			"&": {
				height: "100%",
				backgroundColor: palette.background,
				color: palette.foreground,
				fontFamily: palette.monoFont,
				fontSize: palette.fontSize,
			},
			".cm-scroller": {
				fontFamily: palette.monoFont,
				lineHeight: "1.55",
				overflow: "auto",
			},
			".cm-content": { padding: `${palette.headGap} 0` },
			".cm-line": { paddingRight: "0" },
			".cm-gutters": {
				backgroundColor: palette.background,
				border: "none",
				color: palette.muted,
			},
			"&.cm-focused .cm-cursor": { borderLeftColor: palette.accent },
			/*
			 * 选区两种画法共用一套配色：只读态是浏览器原生选区（`::selection`），编辑态是
			 * CM6 自己画的那层（`.cm-selectionBackground`）。
			 */
			"&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
				backgroundColor: palette.selection,
			},
			".cm-selectionMatch": { backgroundColor: palette.raised },
			".cm-searchMatch": {
				backgroundColor: palette.raised,
				outline: `1px solid ${palette.accent}`,
			},
			".cm-panels": {
				backgroundColor: palette.raised,
				color: palette.foreground,
			},
			".cm-panels input, .cm-panels button": {
				color: palette.foreground,
				fontFamily: palette.monoFont,
			},
		},
		{ dark: palette.dark },
	);
}
