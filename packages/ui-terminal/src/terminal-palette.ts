/**
 * 终端 ANSI 调色板的槽位定义。
 *
 * 色值放在主题表 `theme.css` 的 `--term-ansi-*` 变量里，由 `data-theme-base` 给出明暗两套默认值，
 * 单个主题可以覆盖；终端只负责按槽位把变量读成 xterm 的主题字段。
 */

/** xterm 主题的 16 个 ANSI 槽位名。 */
export const TERMINAL_ANSI_SLOTS = [
	"black",
	"red",
	"green",
	"yellow",
	"blue",
	"magenta",
	"cyan",
	"white",
	"brightBlack",
	"brightRed",
	"brightGreen",
	"brightYellow",
	"brightBlue",
	"brightMagenta",
	"brightCyan",
	"brightWhite",
] as const;

/** 一个 ANSI 槽位名。 */
export type TerminalAnsiSlot = (typeof TERMINAL_ANSI_SLOTS)[number];

/** 终端前景、光标与选区底色到 CSS 变量名的映射。 */
export const TERMINAL_SURFACE_CSS_VARS = {
	foreground: "--term-fg",
	cursor: "--term-cursor",
	selection: "--term-selection",
} as const;

/** 槽位到 CSS 变量名的映射。 */
export const TERMINAL_ANSI_CSS_VARS: Readonly<Record<TerminalAnsiSlot, string>> = {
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

/** xterm 主题的 16 色表。 */
export type TerminalAnsiPalette = Readonly<Record<TerminalAnsiSlot, string>>;
