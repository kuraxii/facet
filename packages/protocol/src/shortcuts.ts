/**
 * 全局快捷键的数据契约、默认键位表与纯函数匹配/格式化工具。
 *
 * 零运行时依赖，供 `@facet/ui`（设置页录制与键位提示）与 `apps/desktop`（全局键盘拦截与持久化）
 * 共用同一份真值。支持单动作绑定多组快捷键、删空禁用、物理键码兜底（中文输入法兼容）与冲突检测。
 */

/** 支持自定义的快捷键动作标识。 */
export const SHORTCUT_ACTION_IDS = [
	"searchSessions",
	"newSession",
	"settleSession",
	"toggleSidebar",
	"togglePanel",
	"togglePanelMaximize",
	"toggleTerminal",
	"toggleBottomTerminalMaximize",
	"openFiles",
	"openChanges",
	"openGitGraph",
	"openBrowser",
	"openSideQuestion",
	"zoomIn",
	"zoomOut",
	"zoomReset",
] as const;

/** 快捷键动作标识。 */
export type ShortcutActionId = (typeof SHORTCUT_ACTION_IDS)[number];

/** 设置页中的快捷键分组。 */
export type ShortcutCategory = "navigation" | "layout" | "view";

/** 一组快捷键绑定。 */
export interface ShortcutBinding {
	/** 规范化后的逻辑主键（如 `"k"`、``"`"``、`"="`、`ArrowUp`） */
	readonly key: string;
	/** 可选物理键码（如 `"KeyK"`、`"Backquote"`），用于中文输入法下 `event.key` 变体兜底 */
	readonly code?: string | undefined;
	/** 主修饰键：macOS 上是 Command，其它平台是 Ctrl */
	readonly mod?: boolean | undefined;
	/** 是否要求按住 Shift */
	readonly shift?: boolean | undefined;
	/** 是否要求按住 Alt / Option */
	readonly alt?: boolean | undefined;
}

/** 单个动作的元信息。 */
export interface ShortcutActionMeta {
	/** 动作标识 */
	readonly id: ShortcutActionId;
	/** 所属分组 */
	readonly category: ShortcutCategory;
	/** 默认键位列表（允许为空数组，表示默认不绑定、由用户按需添加） */
	readonly defaults: readonly ShortcutBinding[];
}

/** 用户自定义覆盖表：仅记录与默认不同的动作；空数组表示显式禁用该动作的快捷键。 */
export type ShortcutOverrides = Readonly<Partial<Record<ShortcutActionId, readonly ShortcutBinding[]>>>;

/** 解析后的完整快捷键映射。 */
export type ResolvedShortcuts = Readonly<Record<ShortcutActionId, readonly ShortcutBinding[]>>;

/** 全部可自定义快捷键的有序定义。 */
export const SHORTCUT_ACTIONS: readonly ShortcutActionMeta[] = [
	{ id: "searchSessions", category: "navigation", defaults: [{ key: "k", code: "KeyK", mod: true }] },
	{ id: "newSession", category: "navigation", defaults: [{ key: "n", code: "KeyN", mod: true }] },
	{ id: "settleSession", category: "navigation", defaults: [{ key: "e", code: "KeyE", mod: true }] },
	{ id: "toggleSidebar", category: "layout", defaults: [{ key: "b", code: "KeyB", mod: true }] },
	{ id: "togglePanel", category: "layout", defaults: [{ key: "b", code: "KeyB", mod: true, alt: true }] },
	{
		id: "togglePanelMaximize",
		category: "layout",
		defaults: [{ key: "m", code: "KeyM", mod: true, shift: true }],
	},
	{ id: "toggleTerminal", category: "layout", defaults: [{ key: "`", code: "Backquote", mod: true }] },
	{ id: "toggleBottomTerminalMaximize", category: "layout", defaults: [] },
	{ id: "openFiles", category: "layout", defaults: [{ key: "e", code: "KeyE", mod: true, shift: true }] },
	{ id: "openChanges", category: "layout", defaults: [{ key: "g", code: "KeyG", mod: true, shift: true }] },
	{ id: "openGitGraph", category: "layout", defaults: [{ key: "h", code: "KeyH", mod: true, shift: true }] },
	{ id: "openBrowser", category: "layout", defaults: [{ key: "b", code: "KeyB", mod: true, shift: true }] },
	{
		id: "openSideQuestion",
		category: "layout",
		defaults: [{ key: "a", code: "KeyA", mod: true, shift: true }],
	},
	{ id: "zoomIn", category: "view", defaults: [{ key: "=", code: "Equal", mod: true }] },
	{ id: "zoomOut", category: "view", defaults: [{ key: "-", code: "Minus", mod: true }] },
	{ id: "zoomReset", category: "view", defaults: [{ key: "0", code: "Digit0", mod: true }] },
];

/** 默认快捷键映射表。 */
export const DEFAULT_SHORTCUTS: ResolvedShortcuts = Object.fromEntries(
	SHORTCUT_ACTIONS.map((item) => [item.id, item.defaults]),
) as ResolvedShortcuts;

/** 仅按修饰键时不能作为完整快捷键保存。 */
const MODIFIER_KEYS = new Set([
	"Control",
	"Shift",
	"Alt",
	"Meta",
	"AltGraph",
	"CapsLock",
	"OS",
	"Process",
	"Dead",
]);

/** 常用键位的显示名映射。 */
const DISPLAY_KEY_LABELS: Readonly<Record<string, string>> = {
	" ": "Space",
	ArrowUp: "↑",
	ArrowDown: "↓",
	ArrowLeft: "←",
	ArrowRight: "→",
	Escape: "Esc",
	Backspace: "⌫",
	Delete: "Del",
	Enter: "Enter",
	Tab: "Tab",
};

/** 物理键码到逻辑主键的常见兜底映射（中文输入法下 `event.key` 为 `Process` 时还原主键）。 */
const CODE_TO_KEY: Readonly<Record<string, string>> = {
	Backquote: "`",
	Minus: "-",
	Equal: "=",
	BracketLeft: "[",
	BracketRight: "]",
	Backslash: "\\",
	Semicolon: ";",
	Quote: "'",
	Comma: ",",
	Period: ".",
	Slash: "/",
	Space: " ",
};

/** 把物理键码还原为规范化逻辑主键；无法识别时返回 undefined。 */
function keyFromCode(code: string | undefined): string | undefined {
	if (code === undefined || code.length === 0) {
		return undefined;
	}
	if (/^Key[A-Z]$/.test(code)) {
		return code.slice(3).toLowerCase();
	}
	if (/^Digit[0-9]$/.test(code)) {
		return code.slice(5);
	}
	if (/^F(?:[1-9]|1[0-2])$/.test(code)) {
		return code;
	}
	return CODE_TO_KEY[code];
}

/** 规范化单条绑定；非法对象返回 undefined。 */
export function normalizeShortcutBinding(value: unknown): ShortcutBinding | undefined {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return undefined;
	}
	const raw = value as Record<string, unknown>;
	if (typeof raw.key !== "string") {
		return undefined;
	}
	const trimmed = raw.key === " " ? " " : raw.key.trim();
	if (trimmed.length === 0 || MODIFIER_KEYS.has(trimmed)) {
		return undefined;
	}
	const key = trimmed.length === 1 ? trimmed.toLowerCase() : trimmed;
	const code = typeof raw.code === "string" && raw.code.trim().length > 0 ? raw.code.trim() : undefined;
	return {
		key,
		...(code === undefined ? {} : { code }),
		...(raw.mod === true ? { mod: true } : {}),
		...(raw.shift === true ? { shift: true } : {}),
		...(raw.alt === true ? { alt: true } : {}),
	};
}

/** 判断两条快捷键绑定是否等价。 */
export function sameShortcutBinding(a: ShortcutBinding, b: ShortcutBinding): boolean {
	if ((a.mod === true) !== (b.mod === true)) return false;
	if ((a.shift === true) !== (b.shift === true)) return false;
	if ((a.alt === true) !== (b.alt === true)) return false;
	if (a.key.toLowerCase() === b.key.toLowerCase()) return true;
	return a.code !== undefined && b.code !== undefined && a.code === b.code;
}

/** 规范化外部读入的覆盖表，丢弃未知动作与非法绑定并去重。 */
export function normalizeShortcutOverrides(value: unknown): ShortcutOverrides | undefined {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return undefined;
	}
	const raw = value as Record<string, unknown>;
	const validIds = new Set<string>(SHORTCUT_ACTION_IDS);
	const result: Partial<Record<ShortcutActionId, readonly ShortcutBinding[]>> = {};
	let count = 0;
	for (const [id, list] of Object.entries(raw)) {
		if (!validIds.has(id) || !Array.isArray(list)) {
			continue;
		}
		const normalized: ShortcutBinding[] = [];
		for (const item of list) {
			const binding = normalizeShortcutBinding(item);
			if (binding !== undefined && !normalized.some((prev) => sameShortcutBinding(prev, binding))) {
				normalized.push(binding);
			}
		}
		result[id as ShortcutActionId] = normalized;
		count += 1;
	}
	return count === 0 ? undefined : result;
}

/** 合并用户覆盖与默认键位，产出完整快捷键表。 */
export function resolveShortcuts(overrides: ShortcutOverrides | undefined): ResolvedShortcuts {
	if (overrides === undefined) {
		return DEFAULT_SHORTCUTS;
	}
	const resolved = { ...DEFAULT_SHORTCUTS } as Record<ShortcutActionId, readonly ShortcutBinding[]>;
	for (const id of SHORTCUT_ACTION_IDS) {
		const custom = overrides[id];
		if (custom !== undefined) {
			resolved[id] = custom;
		}
	}
	return resolved;
}

/** 最小键盘事件子集，便于在纯 Node 环境下单测。 */
export interface ShortcutKeyEventLike {
	readonly key: string;
	readonly code?: string | undefined;
	readonly ctrlKey: boolean;
	readonly metaKey: boolean;
	readonly shiftKey: boolean;
	readonly altKey: boolean;
}

/** 判断一次键盘事件是否命中某条绑定（同时兼容中文输入法物理键码）。 */
export function matchesShortcut(event: ShortcutKeyEventLike, binding: ShortcutBinding): boolean {
	if ((binding.mod === true) !== (event.ctrlKey || event.metaKey)) return false;
	if ((binding.shift === true) !== event.shiftKey) return false;
	if ((binding.alt === true) !== event.altKey) return false;
	if (event.key.toLowerCase() === binding.key.toLowerCase()) return true;
	if (binding.code !== undefined && event.code === binding.code) return true;
	// 放缩等符号键在部分键盘上按 Shift 会给出 `+` / `_`，允许按物理键码兜底
	if (binding.key === "=" && event.key === "+") return true;
	if (binding.key === "-" && event.key === "_") return true;
	return false;
}

/** 从一次键盘事件中找出命中的快捷键动作（可限定候选动作子集）。 */
export function matchShortcutAction(
	event: ShortcutKeyEventLike,
	shortcuts: ResolvedShortcuts,
	candidates: readonly ShortcutActionId[] = SHORTCUT_ACTION_IDS,
): ShortcutActionId | undefined {
	for (const id of candidates) {
		const bindings = shortcuts[id];
		if (bindings.some((binding) => matchesShortcut(event, binding))) {
			return id;
		}
	}
	return undefined;
}

/**
 * 从录制时的实时 `keydown` 事件提取一条快捷键绑定。
 *
 * 单独按下修饰键或无有效主键时返回 `undefined`；普通单键（不带任何修饰键且非功能键 F1-F12）
 * 同样拒绝，避免把正常打字字母录成全局快捷键。
 */
export function bindingFromKeyboardEvent(event: ShortcutKeyEventLike): ShortcutBinding | undefined {
	const mod = event.ctrlKey || event.metaKey;
	const shift = event.shiftKey;
	const alt = event.altKey;
	const fromCode = keyFromCode(event.code);
	const rawKey = MODIFIER_KEYS.has(event.key) ? fromCode : event.key;
	if (rawKey === undefined || rawKey.length === 0 || MODIFIER_KEYS.has(rawKey)) {
		return undefined;
	}
	const key = rawKey.length === 1 ? rawKey.toLowerCase() : rawKey;
	const isFunctionKey = /^F(?:[1-9]|1[0-2])$/.test(key);
	if (!mod && !alt && !isFunctionKey) {
		return undefined;
	}
	return {
		key,
		...(event.code !== undefined && event.code.length > 0 ? { code: event.code } : {}),
		...(mod ? { mod: true } : {}),
		...(shift ? { shift: true } : {}),
		...(alt ? { alt: true } : {}),
	};
}

/** 把单条绑定格式化为分段展示标签（例如 `["Ctrl", "Shift", "P"]` 或 `["⌘", "K"]`）。 */
export function formatShortcutTokens(binding: ShortcutBinding, isMac: boolean): readonly string[] {
	const tokens: string[] = [];
	if (binding.mod) tokens.push(isMac ? "⌘" : "Ctrl");
	if (binding.alt) tokens.push(isMac ? "⌥" : "Alt");
	if (binding.shift) tokens.push(isMac ? "⇧" : "Shift");
	const label =
		DISPLAY_KEY_LABELS[binding.key] ?? (binding.key.length === 1 ? binding.key.toUpperCase() : binding.key);
	tokens.push(label);
	return tokens;
}

/** 把单条绑定格式化为单行字符串（例如 `"Ctrl + K"` 或 `"⌘K"`）。 */
export function formatShortcutBinding(binding: ShortcutBinding, isMac: boolean): string {
	const tokens = formatShortcutTokens(binding, isMac);
	return isMac ? tokens.join("") : tokens.join(" + ");
}

/** 查找某条绑定是否与其它动作的现有绑定冲突；无冲突返回 undefined。 */
export function findShortcutConflict(
	shortcuts: ResolvedShortcuts,
	excludeAction: ShortcutActionId,
	binding: ShortcutBinding,
): ShortcutActionId | undefined {
	for (const id of SHORTCUT_ACTION_IDS) {
		if (id === excludeAction) continue;
		if (shortcuts[id].some((item) => sameShortcutBinding(item, binding))) {
			return id;
		}
	}
	return undefined;
}

/** 判断用户是否修改过任意默认快捷键。 */
export function hasCustomShortcuts(overrides: ShortcutOverrides | undefined): boolean {
	if (overrides === undefined) {
		return false;
	}
	for (const id of SHORTCUT_ACTION_IDS) {
		const custom = overrides[id];
		if (custom === undefined) continue;
		const defaults = DEFAULT_SHORTCUTS[id];
		if (
			custom.length !== defaults.length ||
			custom.some((item, index) => {
				const def = defaults[index];
				return def === undefined || !sameShortcutBinding(item, def);
			})
		) {
			return true;
		}
	}
	return false;
}
