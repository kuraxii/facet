/**
 * 工作区工具的快捷键映射。
 *
 * 真值统一来自 `@facet/protocol` 的 `shortcuts.ts`（支持用户自定义与多键位绑定）；
 * 这里仅负责 `WorkspaceTabId` 与 `ShortcutActionId` 之间的双向映射与展示格式化，
 * 让启动清单、`+` 菜单的提示与真实全局按键监听始终同源。
 */
import {
	formatShortcutBinding,
	matchShortcutAction,
	resolveShortcuts,
	type ShortcutActionId,
	type ShortcutOverrides,
} from "@facet/protocol";
import type { ShortcutChord, WorkspaceTabId } from "@facet/ui";

/** 工作区标签到全局快捷键动作标识的映射。 */
export const WORKSPACE_TAB_SHORTCUT_ACTION: Readonly<Record<WorkspaceTabId, ShortcutActionId>> = {
	files: "openFiles",
	changes: "openChanges",
	"git-graph": "openGitGraph",
	terminal: "toggleTerminal",
	browser: "openBrowser",
	"side-question": "openSideQuestion",
};

const ACTION_TO_WORKSPACE_TAB: Readonly<Partial<Record<ShortcutActionId, WorkspaceTabId>>> = {
	openFiles: "files",
	openChanges: "changes",
	openGitGraph: "git-graph",
	toggleTerminal: "terminal",
	openBrowser: "browser",
	openSideQuestion: "side-question",
};

const WORKSPACE_ACTION_IDS: readonly ShortcutActionId[] = [
	"openFiles",
	"openChanges",
	"openGitGraph",
	"toggleTerminal",
	"openBrowser",
	"openSideQuestion",
];

/** 默认键位表（保留导出供单测校验键位集合）。 */
export const WORKSPACE_SHORTCUTS: Readonly<Record<WorkspaceTabId, ShortcutChord>> = {
	files: { mod: true, shift: true, key: "E" },
	changes: { mod: true, shift: true, key: "G" },
	"git-graph": { mod: true, shift: true, key: "H" },
	terminal: { mod: true, key: "`" },
	browser: { mod: true, shift: true, key: "B" },
	"side-question": { mod: true, shift: true, key: "A" },
};

/** 这一次按键打开了哪件工作区工具（支持传入用户自定义快捷键覆盖）。 */
export function workspaceShortcutOf(
	event: KeyboardEvent,
	overrides?: ShortcutOverrides,
): WorkspaceTabId | undefined {
	const resolved = resolveShortcuts(overrides);
	const action = matchShortcutAction(event, resolved, WORKSPACE_ACTION_IDS);
	return action === undefined ? undefined : ACTION_TO_WORKSPACE_TAB[action];
}

/** 界面上展示的键位提示（取该动作的首条有效绑定；禁用时返回空串）。 */
export function workspaceShortcutLabel(
	id: WorkspaceTabId,
	isMac: boolean,
	overrides?: ShortcutOverrides,
): string {
	const resolved = resolveShortcuts(overrides);
	const first = resolved[WORKSPACE_TAB_SHORTCUT_ACTION[id]][0];
	if (first === undefined) {
		return "";
	}
	return isMac
		? formatShortcutBinding(first, true)
		: formatShortcutBinding(first, false).replace(/ \+ /g, "+");
}
