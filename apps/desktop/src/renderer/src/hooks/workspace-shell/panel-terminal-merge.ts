/**
 * 将全局终端标签态与按会话隔离的右栏状态合成（纯函数）。
 *
 * 终端本身是跨会话、跨项目、跨主机的全局池，其打开态不应随切换会话或项目丢失：
 * - `stripTerminalFromPanelTab` 确保会话内存快照里只留会话级标签（文件、变更、图谱、浏览器、旁路）；
 * - `mergeGlobalTerminalIntoPanel` 在侧栏模式且全局终端打开时，把 `"terminal"` 稳定合入当前会话的
 *   右栏视图，使切换项目/会话/主机时侧栏终端始终保持统一可见。
 */
import type { PanelTabState, RightPanelTab } from "@facet/ui";

/** 全局终端在右栏侧的呈现态。 */
export interface GlobalTerminalPanelView {
	/** 侧栏模式下全局终端标签是否处于打开态 */
	readonly inPanel: boolean;
	/** 用户当前是否停留在全局终端标签上（切会话时保持右栏展开并聚焦终端） */
	readonly focused: boolean;
}

/** 从会话级右栏状态中剥离 `"terminal"`，避免终端状态落进按会话隔离的快照。 */
export function stripTerminalFromPanelTab(state: PanelTabState): PanelTabState {
	const openTabs = state.openTabs.filter((tab) => tab !== "terminal");
	const activeTab: RightPanelTab | null =
		state.activeTab === "terminal" ? (openTabs[openTabs.length - 1] ?? null) : state.activeTab;
	return {
		open: state.open,
		openTabs,
		activeTab: activeTab !== null && openTabs.includes(activeTab) ? activeTab : (openTabs[0] ?? null),
	};
}

/** 把全局终端标签态合入当前会话的右栏视图。 */
export function mergeGlobalTerminalIntoPanel(
	sessionPanel: PanelTabState,
	globalTerminal: GlobalTerminalPanelView,
): PanelTabState {
	const clean = stripTerminalFromPanelTab(sessionPanel);
	if (!globalTerminal.inPanel) {
		return clean;
	}
	const openTabs: readonly RightPanelTab[] = [...clean.openTabs, "terminal"];
	if (globalTerminal.focused) {
		return {
			open: true,
			openTabs,
			activeTab: "terminal",
		};
	}
	return {
		open: clean.open,
		openTabs,
		activeTab: clean.activeTab ?? "terminal",
	};
}
