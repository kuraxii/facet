#!/usr/bin/env node
/**
 * 由 `packages/ui/src/theme/` 的主题定义生成界面配色表与 protocol 主题元数据。
 *
 * 用法：node scripts/gen-themes.mjs [--check]
 */
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const themeDir = join(root, "packages/ui/src/theme");
const cssFile = join(root, "packages/ui/src/styles/theme.css");
const metaFile = join(root, "packages/protocol/src/theme-meta.ts");
const check = process.argv.includes("--check");

const BASE_BLOCKS = {
	light: [
		["color-scheme", "light"],
		["--status-ok-fg", "#147638"],
		["--status-warn-fg", "#9a6700"],
		["--status-err-fg", "#dc2626"],
		["--status-run-fg", "#0969da"],
		["--status-warn-bg", "#fef3c6"],
		["--status-err-bg", "#fee2e2"],
		["--status-warn-border", "#ca8a0440"],
		["--proj-violet", "#8250df"],
		["--diff-add-fg", "#147638"],
		["--diff-del-fg", "#dc2626"],
		["--diff-add-bg", "#e6f4ea"],
		["--diff-del-bg", "#fee2e2"],
		["--diff-add-bar", "var(--diff-add-fg)"],
		["--diff-del-bar", "var(--diff-del-fg)"],
		["--shadow-control", "0 1px 2px 0 rgb(0 0 0 / 5%), inset 0 1px 0 0 rgb(255 255 255 / 60%)"],
		["--shadow-settings", "0 1px 2px 0 rgb(0 0 0 / 5%)"],
		["--shadow-settings-thumb", "0 1px 3px 0 rgb(0 0 0 / 10%), 0 1px 2px -1px rgb(0 0 0 / 10%)"],
		["--set-button-bg", "var(--bg-canvas)"],
		["--set-input-bg", "transparent"],
		["--bubble-rim", "linear-gradient(to bottom, #ebebeb, #dcdcdc)"],
		["--shadow-bubble", "0 2px 6px -1px rgb(0 0 0 / 5%), 0 1px 2px 0 rgb(0 0 0 / 4%)"],
		["--shadow-popover", "0 6px 18px 0 rgb(0 0 0 / 10%), 0 0 0 1px var(--border-default)"],
		["--shadow-modal", "0 24px 64px 0 rgb(0 0 0 / 18%), 0 0 0 1px var(--border-subtle)"],
		["--scrim-bg", "rgb(10 10 10 / 24%)"],
		["--bg-hover", "color-mix(in srgb, var(--fg-default) 5%, transparent)"],
		["--bg-active", "color-mix(in srgb, var(--fg-default) 10%, transparent)"],
		["--seg-active-bg", "color-mix(in srgb, var(--border-default) 30%, transparent)"],
		["--seg-track-bg", "color-mix(in srgb, var(--bg-canvas) 50%, transparent)"],
		["--seg-selected-bg", "color-mix(in srgb, var(--fg-default) 5%, var(--bg-canvas))"],
		["--fg-subtle", "color-mix(in srgb, var(--fg-default) 55%, var(--bg-canvas))"],
		["--accent-fill-hover", "color-mix(in srgb, var(--accent-fill) 88%, var(--fg-default))"],
		["--accent-fill-active", "color-mix(in srgb, var(--accent-fill) 76%, var(--fg-default))"],
		["--selection-bg", "color-mix(in srgb, var(--accent-fill) 22%, transparent)"],
		["--code-block-bg", "var(--editor-surface)"],
		["--code-block-fg", "var(--editor-fg)"],
		["--term-fg", "#2e3434"],
		["--term-cursor", "#2e3434"],
		["--term-selection", "#accef7"],
		["--term-ansi-black", "#2e3436"],
		["--term-ansi-red", "#cc0000"],
		["--term-ansi-green", "#4e9a06"],
		["--term-ansi-yellow", "#8e7700"],
		["--term-ansi-blue", "#3465a4"],
		["--term-ansi-magenta", "#75507b"],
		["--term-ansi-cyan", "#05727e"],
		["--term-ansi-white", "#6a6a6a"],
		["--term-ansi-bright-black", "#555753"],
		["--term-ansi-bright-red", "#ef2929"],
		["--term-ansi-bright-green", "#1b7a1b"],
		["--term-ansi-bright-yellow", "#6d5a00"],
		["--term-ansi-bright-blue", "#204a87"],
		["--term-ansi-bright-magenta", "#ad7fa8"],
		["--term-ansi-bright-cyan", "#034b50"],
		["--term-ansi-bright-white", "#3d3d3d"],
	],
	dark: [
		["color-scheme", "dark"],
		["--status-ok-fg", "#3fb950"],
		["--status-warn-fg", "#d29922"],
		["--status-err-fg", "#f85149"],
		["--status-run-fg", "#4493f8"],
		["--status-warn-bg", "#bb800926"],
		["--status-err-bg", "#f851491a"],
		["--status-warn-border", "#bb800966"],
		["--proj-violet", "#a78bfa"],
		["--diff-add-fg", "#3fb950"],
		["--diff-del-fg", "#f85149"],
		["--diff-add-bg", "#2ea04326"],
		["--diff-del-bg", "#f851491a"],
		["--diff-add-bar", "var(--diff-add-fg)"],
		["--diff-del-bar", "var(--diff-del-fg)"],
		["--shadow-control", "inset 0 1px 0 0 rgb(255 255 255 / 4%), 0 1px 2px 0 rgb(1 4 9 / 40%)"],
		["--shadow-settings", "0 1px 2px 0 rgb(0 0 0 / 5%)"],
		["--shadow-settings-thumb", "0 1px 3px 0 rgb(0 0 0 / 10%), 0 1px 2px -1px rgb(0 0 0 / 10%)"],
		["--set-button-bg", "color-mix(in srgb, var(--border-default) 30%, transparent)"],
		["--set-input-bg", "color-mix(in srgb, var(--border-default) 30%, transparent)"],
		["--bubble-rim", "linear-gradient(to bottom, rgb(240 246 252 / 14%), rgb(240 246 252 / 5%))"],
		["--shadow-bubble", "0 2px 6px -1px rgb(1 4 9 / 32%), 0 1px 2px 0 rgb(1 4 9 / 20%)"],
		["--shadow-popover", "0 6px 18px 0 rgb(1 4 9 / 45%), 0 0 0 1px var(--border-default)"],
		["--shadow-modal", "0 24px 48px 0 rgb(1 4 9 / 75%), 0 0 0 1px var(--border-default)"],
		["--scrim-bg", "rgb(1 4 9 / 56%)"],
		["--bg-hover", "color-mix(in srgb, var(--fg-default) 7%, transparent)"],
		["--bg-active", "color-mix(in srgb, var(--fg-default) 14%, transparent)"],
		["--seg-active-bg", "color-mix(in srgb, var(--border-default) 30%, transparent)"],
		["--seg-track-bg", "color-mix(in srgb, var(--bg-canvas) 50%, transparent)"],
		["--seg-selected-bg", "color-mix(in srgb, var(--fg-default) 12%, var(--bg-canvas))"],
		["--fg-subtle", "color-mix(in srgb, var(--fg-default) 50%, var(--bg-canvas))"],
		["--accent-fill-hover", "color-mix(in srgb, var(--accent-fill) 88%, var(--fg-default))"],
		["--accent-fill-active", "color-mix(in srgb, var(--accent-fill) 76%, var(--fg-default))"],
		["--selection-bg", "color-mix(in srgb, var(--accent-fill) 30%, transparent)"],
		["--code-block-bg", "var(--editor-surface)"],
		["--code-block-fg", "var(--editor-fg)"],
		["--term-fg", "#ffffff"],
		["--term-cursor", "#ffffff"],
		["--term-selection", "#5a7898"],
		["--term-ansi-black", "#1d1f21"],
		["--term-ansi-red", "#cc6666"],
		["--term-ansi-green", "#b5bd68"],
		["--term-ansi-yellow", "#f0c674"],
		["--term-ansi-blue", "#81a2be"],
		["--term-ansi-magenta", "#b294bb"],
		["--term-ansi-cyan", "#8abeb7"],
		["--term-ansi-white", "#c5c8c6"],
		["--term-ansi-bright-black", "#666666"],
		["--term-ansi-bright-red", "#d54e53"],
		["--term-ansi-bright-green", "#b9ca4a"],
		["--term-ansi-bright-yellow", "#e7c547"],
		["--term-ansi-bright-blue", "#7aa6da"],
		["--term-ansi-bright-magenta", "#c397d8"],
		["--term-ansi-bright-cyan", "#70c0b1"],
		["--term-ansi-bright-white", "#eaeaea"],
	],
};

function colorMix(color, into, percent) {
	return `color-mix(in srgb, ${color} ${percent}%, ${into})`;
}

function normalizeHex(value, fallback) {
	if (typeof value !== "string") {
		return fallback;
	}
	const match = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value.trim());
	if (match === null) {
		return fallback;
	}
	const raw = match[1];
	const hex = raw.length === 3 ? [...raw].map((part) => part + part).join("") : raw.slice(0, 6);
	return `#${hex.toLowerCase()}`;
}

function relativeLuminance(hex) {
	const channels = [1, 3, 5].map((index) => {
		const value = Number.parseInt(hex.slice(index, index + 2), 16) / 255;
		return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastText(background) {
	const hex = normalizeHex(background, "#ffffff");
	return relativeLuminance(hex) > 0.5 ? "#0a0a0a" : "#ffffff";
}

const DEFAULT_ACCENT = { light: "#0969da", dark: "#1f6feb" };
const DEFAULT_LINK = { light: "#0969da", dark: "#4493f8" };

function cssLuminance(value) {
	if (typeof value !== "string") {
		return undefined;
	}
	const hex = normalizeHex(value, "");
	return hex.length === 0 ? undefined : relativeLuminance(hex);
}

const TERMINAL_SURFACE_KEYS = {
	foreground: "--term-fg",
	cursor: "--term-cursor",
	selectionBackground: "--term-selection",
};

const TERMINAL_ANSI_KEYS = {
	black: "--term-ansi-black",
	red: "--term-ansi-red",
	green: "--term-ansi-green",
	yellow: "--term-ansi-yellow",
	blue: "--term-ansi-blue",
	magenta: "--term-ansi-magenta",
	cyan: "--term-ansi-cyan",
	white: "--term-ansi-white",
	brightBlack: "--term-ansi-bright-black",
	brightRed: "--term-ansi-bright-red",
	brightGreen: "--term-ansi-bright-green",
	brightYellow: "--term-ansi-bright-yellow",
	brightBlue: "--term-ansi-bright-blue",
	brightMagenta: "--term-ansi-bright-magenta",
	brightCyan: "--term-ansi-bright-cyan",
	brightWhite: "--term-ansi-bright-white",
};

function terminalTokensFromFile(file) {
	const data = JSON.parse(file);
	const terminal = data.terminal ?? {};
	const tokens = {};
	for (const [key, name] of Object.entries(TERMINAL_SURFACE_KEYS)) {
		if (typeof terminal[key] === "string") {
			tokens[name] = terminal[key];
		}
	}
	for (const [key, name] of Object.entries(TERMINAL_ANSI_KEYS)) {
		if (typeof terminal[key] === "string") {
			tokens[name] = terminal[key];
		}
	}
	return tokens;
}

function resolveTheme(entry) {
	const raw = entry.tokens ?? {};
	const base = entry.base;
	const background = raw["--background"];
	const foreground = raw["--foreground"];
	if (typeof background !== "string" || typeof foreground !== "string") {
		throw new Error(`${entry.id}: 缺少 --background 或 --foreground`);
	}
	const sidebarToken = raw["--sidebar"];
	const sidebar =
		typeof sidebarToken === "string"
			? sidebarToken
			: base === "dark"
				? colorMix(background, "#000000", 88)
				: colorMix(foreground, background, 8);
	const sidebarLuminance = cssLuminance(sidebar);
	const cardToken = raw["--card"];
	const cardLuminance = cssLuminance(cardToken);
	const surface =
		typeof cardToken === "string" && cardLuminance !== undefined && sidebarLuminance !== undefined
			? cardLuminance > sidebarLuminance
				? cardToken
				: colorMix(cardToken, background, 50)
			: base === "dark"
				? colorMix(background, "#000000", 88)
				: background;
	const structuralBorder = raw["--border"] ?? colorMix(foreground, background, 16);
	const controlBorder = raw["--input"] ?? structuralBorder;
	const accentFill = raw["--primary"] ?? raw["--ring"] ?? DEFAULT_ACCENT[base];
	const lower = {
		"--bg-canvas": background,
		"--bg-subtle": sidebar,
		"--bg-surface": surface,
		"--bg-elevated": raw["--popover"] ?? surface,
		"--fg-default": foreground,
		"--fg-muted": raw["--muted-foreground"] ?? colorMix(foreground, background, 70),
		"--border-default": controlBorder,
		"--border-subtle": colorMix(structuralBorder, background, base === "dark" ? 40 : 60),
		"--ring": raw["--ring"] ?? accentFill,
		"--accent-fg": raw["--text-link"] ?? DEFAULT_LINK[base],
		"--accent-fill": accentFill,
		"--accent-on-fill": raw["--primary-foreground"] ?? contrastText(accentFill),
		"--editor-surface": raw["--editor-surface"] ?? background,
		"--editor-fg": raw["--editor-fg"] ?? foreground,
	};
	const optional = {};
	if (typeof raw["--editor-selection"] === "string") {
		optional["--selection-bg"] = raw["--editor-selection"];
	}
	if (typeof raw["--diff-added"] === "string") {
		optional["--diff-add-fg"] = raw["--diff-added"];
		optional["--diff-add-bar"] = "var(--diff-add-fg)";
	}
	if (typeof raw["--diff-added-background"] === "string") {
		optional["--diff-add-bg"] = raw["--diff-added-background"];
	}
	if (typeof raw["--diff-removed"] === "string") {
		optional["--diff-del-fg"] = raw["--diff-removed"];
		optional["--diff-del-bar"] = "var(--diff-del-fg)";
	}
	if (typeof raw["--diff-removed-background"] === "string") {
		optional["--diff-del-bg"] = raw["--diff-removed-background"];
	}
	return { entry, base, tokens: { ...lower, ...optional, ...(entry.overrides ?? {}) } };
}

const manifest = JSON.parse(await readFile(join(themeDir, "manifest.json"), "utf8"));
const themes = [];
for (const entry of manifest.themes) {
	const resolvedEntry =
		entry.source === undefined
			? entry
			: {
					...entry,
					tokens: JSON.parse(await readFile(join(themeDir, entry.source), "utf8")).tokens,
				};
	if (resolvedEntry.base !== "light" && resolvedEntry.base !== "dark") {
		throw new Error(`${resolvedEntry.id}: base 必须是 light 或 dark`);
	}
	const theme = resolveTheme(resolvedEntry);
	if (entry.terminal !== undefined) {
		const terminalFile = await readFile(join(themeDir, entry.terminal), "utf8");
		theme.tokens = { ...theme.tokens, ...terminalTokensFromFile(terminalFile) };
	}
	themes.push(theme);
}

const defaultTheme = themes.find((theme) => theme.entry.id === "builtin-dark");
if (defaultTheme === undefined) {
	throw new Error("manifest 缺少 builtin-dark");
}

function emitBlock(selector, declarations) {
	const lines = declarations.map(([name, value]) => `\t${name}: ${value};`);
	return `${selector} {\n${lines.join("\n")}\n}`;
}

function baseDeclarations(base) {
	return BASE_BLOCKS[base];
}

function fullDeclarations(base, themeTokens) {
	const result = [];
	const seen = new Set();
	for (const [name, value] of [...baseDeclarations(base), ...Object.entries(themeTokens)]) {
		if (seen.has(name)) {
			const index = result.findIndex(([key]) => key === name);
			if (index >= 0) {
				result[index] = [name, value];
			}
			continue;
		}
		seen.add(name);
		result.push([name, value]);
	}
	return result;
}

const cssParts = [
	"/*",
	" * 界面配色。",
	" *",
	" * 由 scripts/gen-themes.mjs 从 packages/ui/src/theme/manifest.json 与 Orca 主题文件生成，",
	" * 不要手改；修改主题定义后运行 npm run gen:themes。",
	" *",
	" * [data-theme-base] 放明暗两套共用的状态、阴影与派生值；[data-theme] 放各主题的输入色。",
	" */",
	"",
	emitBlock(":root", fullDeclarations("dark", defaultTheme.tokens)),
	"",
	...Object.keys(BASE_BLOCKS).flatMap((base) => [
		emitBlock(`:root[data-theme-base="${base}"]`, baseDeclarations(base)),
		"",
	]),
	...themes.flatMap((theme) => [
		emitBlock(`:root[data-theme="${theme.entry.id}"]`, Object.entries(theme.tokens)),
		"",
	]),
];
const css = `${cssParts.join("\n").trimEnd()}\n`;

const metaEntries = themes
	.map((theme) => {
		const { entry, base, tokens } = theme;
		const canvas = normalizeHex(tokens["--bg-canvas"], base === "light" ? "#ffffff" : "#0d1117");
		const previewAccent = normalizeHex(tokens["--accent-fill"], base === "light" ? "#0969da" : "#1f6feb");
		return `\t${JSON.stringify(entry.id)}: {\n\t\tid: ${JSON.stringify(entry.id)},\n\t\tbase: ${JSON.stringify(base)},\n\t\ttitle: ${JSON.stringify(entry.title)},\n\t\tgroup: ${JSON.stringify(entry.group)},\n\t\tcanvas: ${JSON.stringify(canvas)},\n\t\tpreviewAccent: ${JSON.stringify(previewAccent)},\n\t},`;
	})
	.join("\n");
const ids = themes.map((theme) => `\t${JSON.stringify(theme.entry.id)},`).join("\n");
const meta = `/**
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
export const APP_THEME_IDS = [\n${ids}\n] as const;

/** 一套界面主题的标识。 */
export type AppThemeId = (typeof APP_THEME_IDS)[number];

/** 主题标识到元数据的映射。 */
export const APP_THEME_META: Readonly<Record<AppThemeId, AppThemeMeta>> = {
${metaEntries}
};
`;

async function ensureFile(file, next) {
	if (check) {
		let actual = "";
		try {
			actual = await readFile(file, "utf8");
		} catch {
			actual = "";
		}
		if (actual !== next) {
			throw new Error(`${file} 与主题定义不一致，请运行 npm run gen:themes`);
		}
		return;
	}
	await writeFile(file, next, "utf8");
}

try {
	await ensureFile(cssFile, css);
	await ensureFile(metaFile, meta);
	if (!check) {
		process.stdout.write(`generated ${themes.length} themes\n`);
	}
} catch (error) {
	process.stderr.write(`${error.message}\n`);
	process.exitCode = 1;
}
