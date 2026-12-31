/**
 * 工作区工具的呈现映射。
 *
 * 把六类内容与它们的计数合成标签、`+` 菜单与启动清单要的条目；图标、文案与快捷键都在这里
 * 定，三处组件本身只认 `WorkspaceTabItem`。纯函数（图标是元素，不是行为），便于单独验证；
 * 图标用 `createElement` 拼，这个模块因此不需要 JSX 运行时的配置。
 */
import type { ShortcutOverrides } from "@facet/protocol";
import type { WorkspaceTabItem } from "@facet/ui";
import {
	FileDiff,
	FolderTree,
	GitGraph,
	Globe,
	MessageCircleQuestion,
	SquareTerminal,
} from "@facet/ui-primitives/icons";
import { createElement } from "react";
import { workspaceShortcutLabel } from "./workspace-shortcuts.ts";

/** 决定工具条目可用性的那些事实。 */
export interface WorkspaceTabFacts {
	/** 是否存在至少一台支持终端的主机 */
	canUseTerminal: boolean;
	/** 宿主是否提供内嵌浏览器视图能力（Web 端缺省不可用） */
	canUseBrowser?: boolean;
	/** 当前会话能不能派生旁路问答：只有 Pi 会话有本地条目树可继承 */
	canUseSideQuestion?: boolean;
}

/** 工具标签名字，来自界面语言。 */
export interface WorkspaceTabText {
	/** 文件 */
	files: string;
	/** 变更 */
	changes: string;
	/** 提交图谱 */
	gitGraph: string;
	/** 终端 */
	terminal: string;
	/** 浏览器 */
	browser: string;
	/** 旁路问答 */
	sideQuestion: string;
}

/** 图标的边长：与界面里其它小图标一致（20x20 实心路径无需描边宽度）。 */
const ICON_SIZE = 16;

/**
 * 六件工具的条目。
 *
 * 快捷键提示按平台写：mac 上是 `⌘⇧E`，其它平台是 `Ctrl+Shift+E`。提示与真实绑定同源
 * （`workspace-shortcuts.ts`），不会出现「写着却按不出来」。
 *
 * 顺序即启动清单与 `+` 菜单里的顺序：文件、变更、提交图谱、终端、浏览器、旁路问答。
 */
export function workspaceTabItems(
	facts: WorkspaceTabFacts,
	text: WorkspaceTabText,
	isMac: boolean,
	shortcuts?: ShortcutOverrides,
): WorkspaceTabItem[] {
	return [
		{
			id: "files",
			label: text.files,
			icon: createElement(FolderTree, { size: ICON_SIZE }),
			shortcut: workspaceShortcutLabel("files", isMac, shortcuts),
		},
		{
			id: "changes",
			label: text.changes,
			icon: createElement(FileDiff, { size: ICON_SIZE }),
			shortcut: workspaceShortcutLabel("changes", isMac, shortcuts),
		},
		{
			id: "git-graph",
			label: text.gitGraph,
			icon: createElement(GitGraph, { size: ICON_SIZE }),
			shortcut: workspaceShortcutLabel("git-graph", isMac, shortcuts),
		},
		{
			id: "terminal",
			label: text.terminal,
			icon: createElement(SquareTerminal, { size: ICON_SIZE }),
			shortcut: workspaceShortcutLabel("terminal", isMac, shortcuts),
			disabled: !facts.canUseTerminal,
		},
		{
			id: "browser",
			label: text.browser,
			icon: createElement(Globe, { size: ICON_SIZE }),
			shortcut: workspaceShortcutLabel("browser", isMac, shortcuts),
			...(facts.canUseBrowser === false ? { disabled: true } : {}),
		},
		{
			id: "side-question",
			label: text.sideQuestion,
			icon: createElement(MessageCircleQuestion, { size: ICON_SIZE }),
			shortcut: workspaceShortcutLabel("side-question", isMac, shortcuts),
			...(facts.canUseSideQuestion === false ? { disabled: true } : {}),
		},
	];
}
