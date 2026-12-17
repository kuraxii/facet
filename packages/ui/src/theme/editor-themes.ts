/**
 * 编辑器主题数据。
 *
 * Orca 主题文件带 TextMate 风格的 `tokenColors`，同时供 Shiki 代码块与 CodeMirror 语法变量使用。
 * 内置主题没有 `tokenColors`，Shiki 走自带主题，CodeMirror 走界面语义色的缺省语法变量。
 */
import { APP_THEME_META, type AppThemeId, type ThemeBase } from "@facet/protocol";
import githubDarkDefault from "./orca/github-dark-default.json";
import githubDarkDimmed from "./orca/github-dark-dimmed.json";
import githubDarkHighContrast from "./orca/github-dark-high-contrast.json";
import githubLightDefault from "./orca/github-light-default.json";
import githubLightHighContrast from "./orca/github-light-high-contrast.json";
import vsCodeDark from "./orca/vs-code-dark.json";
import vsCodeDarkModern from "./orca/vs-code-dark-modern.json";
import vsCodeLight from "./orca/vs-code-light.json";
import vsCodeLightModern from "./orca/vs-code-light-modern.json";

/** CodeMirror 使用的语法角色。 */
export const SYNTAX_ROLES = ["keyword", "string", "number", "comment", "function", "type"] as const;

/** 一个语法角色。 */
export type SyntaxRole = (typeof SYNTAX_ROLES)[number];

/** 从编辑器主题提取出的语法色。 */
export type SyntaxColors = Partial<Record<SyntaxRole, string>>;

/** Orca tokenColors 中的单条规则。 */
interface TokenColorRule {
	/** TextMate scope，单个或列表 */
	scope?: string | readonly string[];
	/** 前景色与字体样式 */
	settings?: { foreground?: string; fontStyle?: string };
}

/** Orca 主题文件的原始结构。 */
interface OrcaThemeFile {
	/** 明暗基底 */
	base?: string;
	/** 应用与编辑器色 token */
	tokens: Record<string, string>;
	/** 语法着色规则 */
	tokenColors?: readonly TokenColorRule[];
}

/** Shiki 加载的原始 TextMate 主题。 */
export interface RawShikiTheme {
	/** 主题名 */
	name: string;
	/** 明暗基底 */
	type: ThemeBase;
	/** 编辑器背景与前景 */
	colors: Record<string, string>;
	/** 语法着色规则 */
	tokenColors: readonly TokenColorRule[];
}

/** 一个主题的编辑器着色信息。 */
export interface EditorThemeDescriptor {
	/** 主题标识 */
	id: AppThemeId;
	/** 主题基底 */
	base: ThemeBase;
	/** Shiki 主题名 */
	shikiName: string;
	/** 非内置主题的原始 Shiki 主题 */
	rawShikiTheme?: RawShikiTheme;
	/** 编辑器背景 */
	background: string;
	/** 编辑器前景 */
	foreground: string;
	/** 从 tokenColors 提取的语法色 */
	syntax?: SyntaxColors;
}

const ORCA_THEMES: Readonly<Partial<Record<AppThemeId, OrcaThemeFile>>> = {
	"orca-github-dark-default": githubDarkDefault as OrcaThemeFile,
	"orca-github-dark-dimmed": githubDarkDimmed as OrcaThemeFile,
	"orca-github-dark-high-contrast": githubDarkHighContrast as OrcaThemeFile,
	"orca-github-light-default": githubLightDefault as OrcaThemeFile,
	"orca-github-light-high-contrast": githubLightHighContrast as OrcaThemeFile,
	"orca-vs-code-dark": vsCodeDark as OrcaThemeFile,
	"orca-vs-code-dark-modern": vsCodeDarkModern as OrcaThemeFile,
	"orca-vs-code-light": vsCodeLight as OrcaThemeFile,
	"orca-vs-code-light-modern": vsCodeLightModern as OrcaThemeFile,
};

const BUILTIN_EDITOR: Readonly<
	Record<
		"builtin-light" | "builtin-dark" | "builtin-claude",
		{ shikiName: string; background: string; foreground: string }
	>
> = {
	"builtin-light": { shikiName: "github-light", background: "#fafafa", foreground: "#0a0a0a" },
	"builtin-dark": { shikiName: "github-dark", background: "#151b23", foreground: "#f0f6fc" },
	"builtin-claude": { shikiName: "github-dark", background: "#2a2826", foreground: "#d4d4d8" },
};

const ROLE_SCOPES: Readonly<Record<SyntaxRole, readonly string[]>> = {
	keyword: ["keyword", "storage"],
	string: ["string"],
	number: ["constant.numeric", "constant.language", "constant"],
	comment: ["comment"],
	function: ["entity.name.function", "support.function"],
	type: ["entity.name.type", "entity.name.class", "entity.name.tag", "support.type", "support.class"],
};

function selectorsOf(rule: TokenColorRule): readonly string[] {
	if (typeof rule.scope === "string") {
		return [rule.scope];
	}
	return Array.isArray(rule.scope) ? rule.scope : [];
}

function colorOf(rule: TokenColorRule): string | undefined {
	return rule.settings?.foreground;
}

function extractRole(rules: readonly TokenColorRule[], candidates: readonly string[]): string | undefined {
	for (const candidate of candidates) {
		const exact = rules.find((rule) => selectorsOf(rule).includes(candidate) && colorOf(rule) !== undefined);
		if (exact !== undefined) {
			return colorOf(exact);
		}
	}
	let best: { selectorLength: number; color: string } | undefined;
	for (const candidate of candidates) {
		for (const rule of rules) {
			const color = colorOf(rule);
			if (color === undefined) {
				continue;
			}
			for (const selector of selectorsOf(rule)) {
				const related = selector.startsWith(`${candidate}.`) || candidate.startsWith(`${selector}.`);
				if (!related) {
					continue;
				}
				if (best === undefined || selector.length > best.selectorLength) {
					best = { selectorLength: selector.length, color };
				}
			}
		}
	}
	return best?.color;
}

/** 从 tokenColors 提取 CodeMirror 使用的六个语法色。 */
export function extractSyntaxColors(rules: readonly TokenColorRule[]): SyntaxColors {
	const result: SyntaxColors = {};
	for (const role of SYNTAX_ROLES) {
		const color = extractRole(rules, ROLE_SCOPES[role]);
		if (color !== undefined) {
			result[role] = color;
		}
	}
	return result;
}

/** 解析一套主题的编辑器着色信息。 */
export function editorThemeDescriptor(id: AppThemeId): EditorThemeDescriptor {
	const meta = APP_THEME_META[id];
	if (id === "builtin-light" || id === "builtin-dark" || id === "builtin-claude") {
		const builtin = BUILTIN_EDITOR[id];
		return {
			id,
			base: meta.base,
			shikiName: builtin.shikiName,
			background: builtin.background,
			foreground: builtin.foreground,
		};
	}
	const raw = ORCA_THEMES[id];
	if (raw === undefined) {
		return {
			id,
			base: meta.base,
			shikiName: "github-dark",
			background: meta.canvas,
			foreground: "#f0f6fc",
		};
	}
	const background = raw.tokens["--editor-surface"] ?? raw.tokens["--background"] ?? meta.canvas;
	const foreground = raw.tokens["--foreground"] ?? "#f0f6fc";
	const tokenColors = raw.tokenColors ?? [];
	return {
		id,
		base: meta.base,
		shikiName: `facet-${id}`,
		rawShikiTheme: {
			name: `facet-${id}`,
			type: meta.base,
			colors: { "editor.background": background, "editor.foreground": foreground },
			tokenColors,
		},
		background,
		foreground,
		syntax: extractSyntaxColors(tokenColors),
	};
}

/** 编辑器主题的背景与前景，供应用覆盖编辑器表面时使用。 */
export function editorSurfaceColors(id: AppThemeId): { background: string; foreground: string } {
	const descriptor = editorThemeDescriptor(id);
	return { background: descriptor.background, foreground: descriptor.foreground };
}

/** 编辑器主题的语法色；内置主题没有自定义语法色。 */
export function editorSyntaxColors(id: AppThemeId): SyntaxColors | undefined {
	return editorThemeDescriptor(id).syntax;
}
