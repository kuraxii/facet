/**
 * 主题元数据。
 *
 * 由 scripts/gen-themes.mjs 生成，不要手改；修改主题定义后运行 npm run gen:themes。
 */

/** 主题明暗基底。 */
export type ThemeBase = "light" | "dark";

/** 主题所属分组。 */
export type AppThemeGroup = "builtin" | "github" | "vscode";

/** 一套界面主题的元数据。 */
export interface AppThemeMeta {
	/** 主题标识 */
	id: AppThemeId;
	/** 明暗基底 */
	base: ThemeBase;
	/** 主题名称 */
	title: string;
	/** 主题分组 */
	group: AppThemeGroup;
	/** 窗口初始底色，十六进制 */
	canvas: string;
	/** 下拉色片的强调色 */
	previewAccent: string;
}

/** 全部可选的界面主题标识。 */
export const APP_THEME_IDS = [
	"builtin-light",
	"builtin-dark",
	"builtin-claude",
	"orca-github-light-default",
	"orca-github-light-high-contrast",
	"orca-github-dark-default",
	"orca-github-dark-dimmed",
	"orca-github-dark-high-contrast",
	"orca-vs-code-light",
	"orca-vs-code-light-modern",
	"orca-vs-code-dark",
	"orca-vs-code-dark-modern",
] as const;

/** 一套界面主题的标识。 */
export type AppThemeId = (typeof APP_THEME_IDS)[number];

/** 主题标识到元数据的映射。 */
export const APP_THEME_META: Readonly<Record<AppThemeId, AppThemeMeta>> = {
	"builtin-light": {
		id: "builtin-light",
		base: "light",
		title: "Built-in Light",
		group: "builtin",
		canvas: "#ffffff",
		previewAccent: "#0969da",
	},
	"builtin-dark": {
		id: "builtin-dark",
		base: "dark",
		title: "Built-in Dark",
		group: "builtin",
		canvas: "#212830",
		previewAccent: "#1f6feb",
	},
	"builtin-claude": {
		id: "builtin-claude",
		base: "dark",
		title: "Claude",
		group: "builtin",
		canvas: "#262523",
		previewAccent: "#d97757",
	},
	"orca-github-light-default": {
		id: "orca-github-light-default",
		base: "light",
		title: "GitHub Light Default",
		group: "github",
		canvas: "#ffffff",
		previewAccent: "#1f883d",
	},
	"orca-github-light-high-contrast": {
		id: "orca-github-light-high-contrast",
		base: "light",
		title: "GitHub Light High Contrast",
		group: "github",
		canvas: "#ffffff",
		previewAccent: "#055d20",
	},
	"orca-github-dark-default": {
		id: "orca-github-dark-default",
		base: "dark",
		title: "GitHub Dark Default",
		group: "github",
		canvas: "#0d1117",
		previewAccent: "#238636",
	},
	"orca-github-dark-dimmed": {
		id: "orca-github-dark-dimmed",
		base: "dark",
		title: "GitHub Dark Dimmed",
		group: "github",
		canvas: "#22272e",
		previewAccent: "#347d39",
	},
	"orca-github-dark-high-contrast": {
		id: "orca-github-dark-high-contrast",
		base: "dark",
		title: "GitHub Dark High Contrast",
		group: "github",
		canvas: "#0a0c10",
		previewAccent: "#09b43a",
	},
	"orca-vs-code-light": {
		id: "orca-vs-code-light",
		base: "light",
		title: "VS Code Light+",
		group: "vscode",
		canvas: "#ffffff",
		previewAccent: "#0969da",
	},
	"orca-vs-code-light-modern": {
		id: "orca-vs-code-light-modern",
		base: "light",
		title: "VS Code Light Modern",
		group: "vscode",
		canvas: "#ffffff",
		previewAccent: "#005fb8",
	},
	"orca-vs-code-dark": {
		id: "orca-vs-code-dark",
		base: "dark",
		title: "VS Code Dark+",
		group: "vscode",
		canvas: "#1e1e1e",
		previewAccent: "#1f6feb",
	},
	"orca-vs-code-dark-modern": {
		id: "orca-vs-code-dark-modern",
		base: "dark",
		title: "VS Code Dark Modern",
		group: "vscode",
		canvas: "#1f1f1f",
		previewAccent: "#0078d4",
	},
};
