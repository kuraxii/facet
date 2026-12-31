/**
 * 工作区工具的快捷键。
 *
 * 提示与真实绑定共用这一份：启动清单与 `+` 菜单上写的就是这里算出来的键位，`Ctrl + 反引号`
 * 那一条同时由 `views/host-workspace.tsx` 的键盘处理读它，两边不可能写岔。
 *
 * 与已有的绑定不冲突：`Mod+K` 是会话搜索，`Mod+=/-/0` 是界面缩放，`Mod+Shift+E/G/H` 与
 * `Mod+\`` 此前都没人用（口径见 `docs/ui_design_specification.md` §2）。
 */
import { formatShortcut, type ShortcutChord, type WorkspaceTabId } from "@facet/ui";

/** 四件工具的键位。 */
export const WORKSPACE_SHORTCUTS: Readonly<Record<WorkspaceTabId, ShortcutChord>> = {
	/** 文件：与编辑器的「资源管理器」同一套 */
	files: { mod: true, shift: true, key: "E" },
	/** 变更：与编辑器的「源代码管理」同一套 */
	changes: { mod: true, shift: true, key: "G" },
	/** 提交图谱：`H` 取 history，与变更的 `G` 挨着 */
	"git-graph": { mod: true, shift: true, key: "H" },
	/** 终端：沿用三栏时期就有的 `Ctrl + 反引号` */
	terminal: { mod: true, key: "`" },
	/** 浏览器：右栏内嵌网页与本地预览 */
	browser: { mod: true, shift: true, key: "B" },
	/** 旁路问答：`A` 取 ask，与主栏的 `Mod+K` 不冲 */
	"side-question": { mod: true, shift: true, key: "A" },
};

/** 各工作区快捷键对应的物理键码（中文输入法下 `event.key` 可能变为 `·` / `Process`，需用 `event.code` 兜底）。 */
const WORKSPACE_SHORTCUT_CODES: Readonly<Record<WorkspaceTabId, string>> = {
	files: "KeyE",
	changes: "KeyG",
	"git-graph": "KeyH",
	terminal: "Backquote",
	browser: "KeyB",
	"side-question": "KeyA",
};

/**
 * 这一次按键打开了哪件工具。
 *
 * 主键不区分大小写：按住 Shift 时浏览器给的是大写；中文输入法激活时 `event.key` 会变成
 * 全角符号或 `Process`，因此同时核对物理键码 `event.code`。修饰键必须**恰好**对上——多按了
 * Alt 或 Shift 就不算，免得抢走别的绑定。
 */
export function workspaceShortcutOf(event: KeyboardEvent): WorkspaceTabId | undefined {
	const ids = Object.keys(WORKSPACE_SHORTCUTS) as WorkspaceTabId[];
	const eventKey = event.key.toLowerCase();
	for (const id of ids) {
		const chord = WORKSPACE_SHORTCUTS[id];
		if ((chord.mod === true) !== (event.ctrlKey || event.metaKey)) continue;
		if ((chord.shift === true) !== event.shiftKey) continue;
		if ((chord.alt === true) !== event.altKey) continue;
		if (eventKey !== chord.key.toLowerCase() && event.code !== WORKSPACE_SHORTCUT_CODES[id]) continue;
		return id;
	}
	return undefined;
}

/** 界面上展示的键位提示。 */
export function workspaceShortcutLabel(id: WorkspaceTabId, isMac: boolean): string {
	return formatShortcut(isMac, WORKSPACE_SHORTCUTS[id]);
}
