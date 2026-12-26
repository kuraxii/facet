/**
 * 注入宿主插件沙箱 iframe 的主题令牌清单与基础控件样式生成。
 *
 * 与 `plugins-model.ts` 分离，保证单文件简洁且不依赖 React / DOM。
 * 样式对齐 `base.css`、`primitives.css` 与 `settings.css`，让插件沙箱内的原生表单控件、
 * 细滚动条与标准原语类（`.facet-btn`、`.facet-input`、`.facet-select`、`.facet-switch`、
 * `.facet-card`、`.facet-row`、`.facet-dot`、`.facet-badge`）自动融入 Facet 8 套明暗主题。
 */

/** 同步到插件沙箱 iframe 的 CSS 变量名清单。 */
export const PLUGIN_THEME_TOKEN_NAMES: readonly string[] = [
	"--bg-canvas",
	"--bg-subtle",
	"--bg-surface",
	"--bg-elevated",
	"--bg-hover",
	"--bg-active",
	"--fg-default",
	"--fg-muted",
	"--fg-subtle",
	"--border-subtle",
	"--border-default",
	"--ring",
	"--focus-ring",
	"--selection-bg",
	"--seg-active-bg",
	"--seg-track-bg",
	"--seg-selected-bg",
	"--set-button-bg",
	"--set-input-bg",
	"--accent-fg",
	"--accent-fill",
	"--accent-fill-hover",
	"--accent-fill-active",
	"--accent-on-fill",
	"--status-ok-fg",
	"--status-warn-fg",
	"--status-err-fg",
	"--status-run-fg",
	"--status-warn-bg",
	"--status-err-bg",
	"--status-warn-border",
	"--status-dot",
	"--shadow-control",
	"--shadow-settings",
	"--shadow-settings-thumb",
	"--shadow-popover",
	"--shadow-modal",
	"--font-sans",
	"--font-mono",
	"--text-xs",
	"--text-ui",
	"--text-body",
	"--text-title-sm",
	"--text-title-md",
	"--leading-tight",
	"--leading-ui",
	"--leading-prose",
	"--leading-display",
	"--dur-fast",
	"--dur-slow",
	"--ease-standard",
	"--ease-enter",
	"--scrollbar-width",
	"--scrollbar-thumb",
	"--scrollbar-thumb-idle",
	"--scrollbar-thumb-color",
	"--scrollbar-thumb-color-hover",
	"--scrollbar-track-color",
	"--space-1",
	"--space-2",
	"--space-3",
	"--space-4",
	"--space-5",
	"--space-6",
	"--space-8",
	"--space-10",
	"--space-12",
	"--control-xs",
	"--control-sm",
	"--control-md",
	"--control-lg",
	"--set-control-height",
	"--set-switch-width",
	"--set-switch-height",
	"--set-switch-thumb",
	"--set-switch-inset",
	"--set-select-inset",
	"--set-select-icon-slot",
	"--set-select-icon",
	"--set-select-icon-inset",
	"--set-select-min-width",
	"--set-select-max-width",
	"--set-select-menu-min-width",
	"--set-input-width",
	"--radius-sm",
	"--radius-md",
	"--radius-lg",
	"--radius-xl",
	"--radius-pill",
];

/** 宿主未传某变量时写入 `:root` 的安全兜底值。 */
const FALLBACK_ROOT_VARS = `\t--ring: var(--accent-fill, #1f6feb);
\t--focus-ring: 3px solid color-mix(in srgb, var(--ring) 50%, transparent);
\t--selection-bg: color-mix(in srgb, var(--accent-fill, #1f6feb) 30%, transparent);
\t--seg-active-bg: var(--bg-elevated, #212830);
\t--set-button-bg: color-mix(in srgb, var(--border-default, #3d444d) 30%, transparent);
\t--set-input-bg: color-mix(in srgb, var(--border-default, #3d444d) 30%, transparent);
\t--shadow-settings: 0 1px 2px 0 rgb(0 0 0 / 5%);
\t--shadow-settings-thumb: 0 1px 3px 0 rgb(0 0 0 / 10%), 0 1px 2px -1px rgb(0 0 0 / 10%);
\t--dur-fast: 120ms;
\t--dur-slow: 180ms;
\t--ease-standard: cubic-bezier(0.2, 0.6, 0.3, 1);
\t--ease-enter: cubic-bezier(0.16, 1, 0.3, 1);
\t--status-dot: 6px;
\t--scrollbar-width: 8px;
\t--scrollbar-thumb: 4px;
\t--scrollbar-thumb-idle: transparent;
\t--scrollbar-thumb-color: color-mix(in srgb, var(--fg-subtle, #767e88) 40%, transparent);
\t--scrollbar-thumb-color-hover: var(--fg-muted, #9198a1);
\t--scrollbar-track-color: transparent;
\t--set-control-height: var(--control-md, 32px);
\t--set-switch-width: 36px;
\t--set-switch-height: 20px;
\t--set-switch-thumb: 14px;
\t--set-switch-inset: 2px;
\t--set-select-inset: 12px;
\t--set-select-icon-slot: 30px;
\t--set-select-icon: 14px;
\t--set-select-icon-inset: 10px;
\t--set-select-min-width: 180px;
\t--set-select-max-width: 240px;
\t--set-select-menu-min-width: 168px;
\t--set-input-width: 220px;`;

/** 下拉箭头 SVG 遮罩（与 `settings.css` 的 `select.ui-input::picker-icon` 保持一致）。 */
const CHEVRON_DOWN_MASK = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23000' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E")`;

/** 宿主基础复位、细滚动条、原生控件美化与 `.facet-*` 原语样式。 */
const HOST_BASE_AND_PRIMITIVES_CSS = `
*, *::before, *::after {
	box-sizing: border-box;
}

html, body {
	margin: 0;
	padding: 0;
	background: var(--bg-canvas);
	color: var(--fg-default);
	font-family: var(--font-sans);
	font-size: var(--text-body);
	line-height: var(--leading-ui);
	-webkit-font-smoothing: antialiased;
	user-select: none;
	cursor: default;
	overscroll-behavior-y: none;
}

::selection {
	background: var(--selection-bg);
}

button, input, select, textarea {
	font: inherit;
	color: inherit;
}

button {
	cursor: pointer;
}

:focus-visible {
	outline: none;
}

[hidden] {
	display: none;
}

input, textarea, .selectable {
	user-select: text;
	cursor: text;
}

input[type="checkbox"],
input[type="radio"] {
	cursor: default;
}

/* 细滚动条：对齐 base.css，去掉系统白轨与两端箭头 */
::-webkit-scrollbar,
select::picker(select)::-webkit-scrollbar {
	width: var(--scrollbar-width, 8px);
	height: var(--scrollbar-width, 8px);
	background: transparent;
}

::-webkit-scrollbar-button,
select::picker(select)::-webkit-scrollbar-button {
	display: none;
	width: 0;
	height: 0;
}

::-webkit-scrollbar-track,
::-webkit-scrollbar-corner,
select::picker(select)::-webkit-scrollbar-track,
select::picker(select)::-webkit-scrollbar-corner {
	background: var(--scrollbar-track-color);
}

::-webkit-scrollbar-thumb,
select::picker(select)::-webkit-scrollbar-thumb {
	border: calc((var(--scrollbar-width, 8px) - var(--scrollbar-thumb, 4px)) / 2) solid transparent;
	border-radius: var(--radius-pill, 999px);
	background: var(--scrollbar-thumb-color);
	background-clip: content-box;
}

::-webkit-scrollbar-thumb:hover,
select::picker(select)::-webkit-scrollbar-thumb:hover {
	background: var(--scrollbar-thumb-color-hover);
	background-clip: content-box;
}

/* 原生输入框与 .facet-input：对齐 primitives.css 与 settings.css */
:where(input:not([type="checkbox"]):not([type="radio"]), textarea),
.facet-input {
	min-width: 0;
	height: var(--set-control-height, var(--control-md, 32px));
	padding: 0 var(--space-5, 10px);
	border: 1px solid var(--border-default);
	border-radius: var(--radius-lg, 8px);
	background: var(--set-input-bg, var(--bg-elevated));
	box-shadow: var(--shadow-settings);
	color: var(--fg-default);
	font-family: var(--font-sans);
	font-size: var(--text-ui, 13px);
	line-height: var(--leading-ui, 20px);
	transition:
		border-color var(--dur-fast) var(--ease-standard),
		background-color var(--dur-fast) var(--ease-standard);
}

:where(textarea) {
	height: auto;
	padding: var(--space-4, 8px) var(--space-5, 10px);
	resize: vertical;
}

:where(input:not([type="checkbox"]):not([type="radio"]), textarea)::placeholder,
.facet-input::placeholder {
	color: var(--fg-subtle);
}

:where(input:not([type="checkbox"]):not([type="radio"]), textarea):focus-visible,
.facet-input:focus-visible {
	border-color: var(--ring);
	outline: var(--focus-ring);
}

:where(input:not([type="checkbox"]):not([type="radio"]), textarea):disabled,
.facet-input:disabled {
	color: var(--fg-subtle);
	cursor: default;
}

/* 原生 <select> 与 .facet-select：对齐 settings.css 的 appearance: base-select */
:where(select),
:where(select)::picker(select) {
	appearance: base-select;
}

:where(select) {
	position: relative;
	display: flex;
	align-items: center;
	justify-content: flex-start;
	width: auto;
	height: var(--set-control-height, var(--control-md, 32px));
	min-width: var(--set-select-min-width, 180px);
	max-width: var(--set-select-max-width, 240px);
	padding: 0 var(--set-select-icon-slot, 30px) 0 var(--set-select-inset, 12px);
	border: 1px solid var(--border-default);
	border-radius: var(--radius-lg, 8px);
	background: var(--set-input-bg, var(--bg-elevated));
	box-shadow: var(--shadow-settings);
	color: var(--fg-default);
	font-family: var(--font-sans);
	font-size: var(--text-ui, 13px);
	line-height: var(--leading-ui, 20px);
	text-align: left;
	white-space: nowrap;
	cursor: pointer;
	transition:
		border-color var(--dur-fast) var(--ease-standard),
		background-color var(--dur-fast) var(--ease-standard);
}

:where(select):hover:not(:disabled) {
	background: color-mix(in srgb, var(--fg-default) 3%, var(--seg-active-bg));
}

:where(select):focus-visible {
	border-color: var(--ring);
	outline: var(--focus-ring);
}

:where(select):disabled {
	color: var(--fg-subtle);
	cursor: default;
}

:where(select)::picker-icon {
	content: "";
	position: absolute;
	right: var(--set-select-icon-inset, 10px);
	top: 50%;
	translate: 0 -50%;
	width: var(--set-select-icon, 14px);
	height: var(--set-select-icon, 14px);
	background-color: var(--fg-subtle);
	mask-image: ${CHEVRON_DOWN_MASK};
	mask-repeat: no-repeat;
	mask-size: 100% 100%;
}

:where(select)::picker(select) {
	margin-block: var(--space-2, 4px);
	inset-inline-end: anchor(right);
	inset-inline-start: auto;
	position-try-fallbacks: flip-block, flip-inline;
	min-width: max(anchor-size(width), var(--set-select-menu-min-width, 168px));
	max-width: min(420px, calc(100vw - 32px));
	max-height: 280px;
	overflow-y: auto;
	padding: var(--space-2, 4px);
	border: 0;
	border-radius: var(--radius-xl, 12px);
	background: var(--bg-elevated);
	box-shadow: var(--shadow-popover);
	outline: none;
	scrollbar-gutter: auto;
	opacity: 0;
	transform: translateY(calc(var(--space-2, 4px) * -1)) scale(0.97);
	transform-origin: top right;
	transition:
		display var(--dur-fast) var(--ease-standard),
		overlay var(--dur-fast) var(--ease-standard),
		opacity var(--dur-fast) var(--ease-enter),
		transform var(--dur-fast) var(--ease-enter);
	transition-behavior: allow-discrete;
}

:where(select):open::picker(select) {
	opacity: 1;
	transform: none;
}

@starting-style {
	:where(select):open::picker(select) {
		opacity: 0;
		transform: translateY(calc(var(--space-2, 4px) * -1)) scale(0.97);
	}
}

:where(select) option {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: var(--space-4, 8px);
	padding: var(--space-3, 6px) var(--space-5, 10px);
	border-radius: var(--radius-md, 6px);
	color: var(--fg-default);
	font-size: var(--text-ui, 13px);
	cursor: pointer;
}

:where(select) option:hover,
:where(select) option:focus-visible {
	background: var(--bg-hover);
	color: var(--fg-default);
}

:where(select) option:checked {
	font-weight: 500;
}

:where(select) option::checkmark {
	order: 1;
	margin-left: auto;
	color: var(--fg-muted);
	font-size: var(--text-xs, 12px);
}

/* 同格叠放：原生 <select> 文字透明仅撑宽度，上层标签走 .ell 单行省略 */
.facet-select {
	display: grid;
	min-width: var(--set-select-min-width, 180px);
	max-width: var(--set-select-max-width, 240px);
}

.facet-select > * {
	grid-area: 1 / 1;
}

.facet-select > select {
	width: 100%;
	min-width: 0;
	max-width: none;
	color: transparent;
}

.facet-select-label {
	position: relative;
	z-index: 1;
	align-self: center;
	padding: 0 var(--set-select-icon-slot, 30px) 0 var(--set-select-inset, 12px);
	color: var(--fg-default);
	font-size: var(--text-ui, 13px);
	line-height: var(--leading-ui, 20px);
	text-align: left;
	pointer-events: none;
}

.facet-select:has(select:disabled) .facet-select-label {
	color: var(--fg-subtle);
}

/* 标准按钮原语：对齐 primitives.css .ui-btn 与 settings.css 次按钮 */
.facet-btn {
	display: inline-flex;
	flex: none;
	align-items: center;
	justify-content: center;
	gap: var(--space-3, 6px);
	height: var(--control-md, 32px);
	padding-inline: var(--space-6, 12px);
	border: 1px solid transparent;
	border-radius: var(--radius-lg, 8px);
	background: transparent;
	color: var(--fg-default);
	font-family: var(--font-sans);
	font-size: var(--text-ui, 13px);
	font-weight: 400;
	line-height: var(--leading-ui, 20px);
	white-space: nowrap;
	cursor: pointer;
	transition:
		background-color var(--dur-fast) var(--ease-standard),
		border-color var(--dur-fast) var(--ease-standard),
		color var(--dur-fast) var(--ease-standard);
}

.facet-btn:where([data-size="sm"]) {
	height: var(--control-sm, 28px);
	padding-inline: var(--space-5, 10px);
	border-radius: var(--radius-md, 6px);
	font-size: var(--text-ui, 13px);
}

.facet-btn:where([data-size="md"]) {
	height: var(--control-md, 32px);
	padding-inline: var(--space-6, 12px);
	border-radius: var(--radius-lg, 8px);
	font-size: var(--text-ui, 13px);
}

.facet-btn:where([data-variant="primary"]) {
	background: var(--accent-fill);
	color: var(--accent-on-fill);
	font-weight: 500;
}

.facet-btn:where([data-variant="primary"]):hover:not(:disabled) {
	background: var(--accent-fill-hover);
}

.facet-btn:where([data-variant="primary"]):active:not(:disabled) {
	background: var(--accent-fill-active);
}

.facet-btn:where([data-variant="secondary"]) {
	border-color: var(--border-default);
	background: var(--set-button-bg, var(--seg-active-bg));
	color: var(--fg-default);
	font-weight: 500;
	box-shadow: var(--shadow-settings);
}

.facet-btn:where([data-variant="secondary"]):hover:not(:disabled) {
	border-color: color-mix(in srgb, var(--fg-muted) 35%, var(--border-default));
	background: var(--bg-hover);
}

.facet-btn:where([data-variant="secondary"]):active:not(:disabled) {
	background: var(--bg-active);
}

.facet-btn:where([data-variant="ghost"]) {
	color: var(--fg-muted);
}

.facet-btn:where([data-variant="ghost"]):hover:not(:disabled) {
	background: var(--bg-hover);
	color: var(--fg-default);
}

.facet-btn:where([data-variant="ghost"]):active:not(:disabled) {
	background: var(--bg-active);
	color: var(--fg-default);
}

.facet-btn:where([data-variant="danger"]) {
	border-color: color-mix(in srgb, var(--status-err-fg) 40%, transparent);
	color: var(--status-err-fg);
}

.facet-btn:where([data-variant="danger"]):hover:not(:disabled) {
	border-color: var(--status-err-fg);
	background: var(--status-err-bg);
}

.facet-btn:where([data-variant="danger-ghost"]) {
	border-color: transparent;
	background: transparent;
	color: var(--status-err-fg);
}

.facet-btn:where([data-variant="danger-ghost"]):hover:not(:disabled) {
	background: var(--status-err-bg);
	color: var(--status-err-fg);
}

.facet-btn:focus-visible {
	border-color: var(--ring);
	outline: var(--focus-ring);
}

.facet-btn:disabled {
	background: var(--bg-active);
	color: var(--fg-subtle);
	cursor: default;
}

.facet-btn:where([data-variant="ghost"]):disabled,
.facet-btn:where([data-variant="danger-ghost"]):disabled {
	background: transparent;
}

/* 标准开关原语：对齐 primitives.css .ui-switch（支持 button[role="switch"] 与 input[type="checkbox"]） */
.facet-switch {
	appearance: none;
	position: relative;
	display: inline-flex;
	flex: none;
	align-items: center;
	width: var(--set-switch-width, 36px);
	height: var(--set-switch-height, 20px);
	margin: 0;
	padding: 0 var(--set-switch-inset, 2px);
	border: 1px solid transparent;
	border-radius: var(--radius-pill, 999px);
	background: color-mix(in srgb, var(--fg-muted) 30%, transparent);
	cursor: pointer;
	transition:
		background-color var(--dur-fast) var(--ease-standard),
		border-color var(--dur-fast) var(--ease-standard);
}

.facet-switch::before {
	content: "";
	width: var(--set-switch-thumb, 14px);
	height: var(--set-switch-thumb, 14px);
	border-radius: var(--radius-pill, 999px);
	background: var(--accent-on-fill);
	box-shadow: var(--shadow-settings-thumb);
	translate: 0;
	transition:
		translate var(--dur-fast) var(--ease-enter),
		background-color var(--dur-fast) var(--ease-standard);
}

.facet-switch:checked,
.facet-switch[aria-checked="true"] {
	border-color: transparent;
	background: var(--accent-fill);
}

.facet-switch:checked::before,
.facet-switch[aria-checked="true"]::before {
	translate: calc(var(--set-switch-width, 36px) - var(--set-switch-thumb, 14px) - var(--set-switch-inset, 2px) * 2 - 2px);
	background: var(--accent-on-fill);
}

.facet-switch:focus-visible {
	outline: var(--focus-ring);
}

.facet-switch:disabled {
	cursor: default;
	opacity: 0.5;
}

/* 设置风格卡片与行：对齐 settings.css .set-card / .set-item */
.facet-card {
	display: flex;
	flex-direction: column;
	padding: 0 var(--space-10, 20px);
	border: 1px solid var(--border-subtle);
	border-radius: var(--radius-xl, 12px);
	background: var(--bg-surface);
	box-shadow: var(--shadow-settings);
}

.facet-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: var(--space-8, 16px);
	min-height: calc(var(--set-control-height, var(--control-md, 32px)) + var(--space-12, 24px));
	padding: var(--space-6, 12px) 0;
}

.facet-card > .facet-row + .facet-row {
	border-top: 1px solid var(--border-subtle);
}

/* 状态圆点：对齐 primitives.css .ui-status-dot */
.facet-dot {
	display: inline-block;
	flex: none;
	width: var(--status-dot, 6px);
	height: var(--status-dot, 6px);
	border-radius: var(--radius-pill, 999px);
	background: var(--status-ok-fg);
}

.facet-dot:where([data-tone="run"]) {
	background: var(--status-run-fg);
}

.facet-dot:where([data-tone="accent"]) {
	background: var(--accent-fill);
}

.facet-dot:where([data-tone="warn"]) {
	background: var(--status-warn-fg);
}

.facet-dot:where([data-tone="err"]) {
	background: var(--status-err-fg);
}

.facet-dot:where([data-tone="muted"]) {
	background: var(--fg-subtle);
}

.facet-dot:where([data-tone="off"]) {
	border: 1.5px solid var(--fg-subtle);
	background: transparent;
}

/* 计数徽标：对齐 primitives.css .ui-badge */
.facet-badge {
	display: inline-flex;
	flex: none;
	align-items: center;
	justify-content: center;
	min-height: var(--leading-ui, 20px);
	padding-inline: var(--space-3, 6px);
	border: 0;
	border-radius: var(--radius-pill, 999px);
	background: var(--bg-active);
	color: var(--fg-muted);
	font-family: var(--font-mono);
	font-size: var(--text-xs, 12px);
	font-weight: 500;
	font-variant-numeric: tabular-nums;
	line-height: var(--leading-tight, 16px);
	white-space: nowrap;
}

/* 常用工具类 */
.ell {
	overflow: hidden;
	min-width: 0;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.mono {
	font-family: var(--font-mono);
}`;

/**
 * 生成注入插件 iframe 的宿主主题变量、基础复位、细滚动条与 `.facet-*` 原语样式。
 */
export function buildPluginHostCss(tokens: Readonly<Record<string, string>>, base: string): string {
	const lines = Object.entries(tokens)
		.filter(([key, value]) => key.startsWith("--") && value.trim().length > 0)
		.map(([key, value]) => `\t${key}: ${value};`);
	const colorScheme = base === "light" ? "light" : "dark";
	return `:root {\n\tcolor-scheme: ${colorScheme};\n${FALLBACK_ROOT_VARS}\n${lines.join("\n")}\n}\n${HOST_BASE_AND_PRIMITIVES_CSS}`;
}
