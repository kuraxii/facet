/**
 * 外壳子 Hook 之间的契约。
 *
 * 三个子 Hook 各管一块，串起来的形状写在这里：面板状态 → 布局（档位与宽度）→ 抽屉（开合与
 * 焦点）→ 门面。放在一处是因为它们互相引用，散在各自文件里会绕成环。
 */
import type { AppearanceSettings, ShortcutOverrides } from "@facet/protocol";
import type { CodeThemeValue, RightPanelState, RightPanelTab, SettingsSection } from "@facet/ui";
import type { HostWorkspaceSnapshot } from "../../workspace-state.ts";
import type { ShellMainView } from "./chrome-routes.ts";
import type { PanelPatch } from "./useWorkspacePanels.ts";

/** 右栏那边由本 Hook 组合出的动作：窄档走抽屉，平铺态改意图位。 */
export interface ShellPanelActions {
	/** 改状态并写回本地存储 */
	update: (patch: PanelPatch) => void;
	/** 打开一个工具并切过去 */
	openTab: (tab: RightPanelTab) => void;
	/** 关掉一个标签 */
	closeTab: (tab: RightPanelTab) => void;
	/** 按给定顺序重排已打开的标签 */
	reorderTabs: (tabs: readonly RightPanelTab[]) => void;
	/** 改「想不想开」 */
	setOpen: (open: boolean) => void;
	/** 进出宽展开（`⤢` / `⤡`） */
	toggleExpanded: () => void;
	/** 退出宽展开 */
	collapseExpanded: () => void;
}

/** 外壳布局的参数。 */
export interface ShellLayoutOptions {
	/** 右栏状态：偏好宽与意图位都从这里取 */
	panel: RightPanelState;
	/** `⤢` 宽展开位 */
	panelExpanded: boolean;
	/** 右栏的原子动作，由 `useWorkspacePanels` 给 */
	panelActions: ShellPanelActions;
}

/** 外壳布局对外给的东西。 */
export interface ShellLayout {
	/** 窄档（仅用于禁用宽展开与微调边距） */
	isNarrow: boolean;
	/** 右栏此刻看不看得见：占没占列 */
	isPanelOpen: boolean;
	/** `⤢` 宽展开是否生效 */
	isPanelExpanded: boolean;
	/** 左栏意图位是收起的 */
	isSidebarCollapsed: boolean;
	/** 左栏此刻是否可见 */
	isSidebarOpen: boolean;
	/** 左栏此刻是否占列 */
	sidebarVisible: boolean;
	/** 右栏此刻是否占列 */
	panelVisible: boolean;
	/** 右栏分隔条的实时上限 */
	panelMaxWidth: number;
	/** 右栏实占宽：偏好宽被正文的约束压窄之后的值 */
	panelEffectiveWidth: number;
	/** 左栏分隔条的实时上限 */
	sidebarMaxWidth: number;
	/** 左栏偏好宽 */
	sidebarWidth: number;
	/** 左栏实占宽：空间不足时按优先级/比例压缩后的值 */
	sidebarEffectiveWidth: number;
	/** 收起区拖出来的高度；undefined 表示用缺省高度 */
	settledHeight: number | undefined;
	/** 开关左栏：改意图位 */
	toggleSidebar: () => void;
	/** 改左栏宽度并写回本地 */
	updateSidebarWidth: (next: number) => void;
	/** 改收起区高度并写回本地；undefined 回到缺省高度 */
	updateSettledHeight: (height: number | undefined) => void;
	/** 分隔条开始/结束拖动：拖动期间锁住折叠 */
	setPaneResizing: (dragging: boolean) => void;
	/** 改右栏状态并写回本地 */
	updatePanel: (patch: PanelPatch) => void;
	/** 开关右栏：改意图位 */
	togglePanel: () => void;
	/** 打开一个工具并切过去 */
	setPanelTab: (tab: RightPanelTab) => void;
	/** 关掉一个工具标签 */
	closePanelTab: (tab: RightPanelTab) => void;
	/** 重排右栏已打开的工具标签顺序 */
	reorderPanelTabs: (tabs: readonly RightPanelTab[]) => void;
	/** `⤢` 与 `⤡` */
	togglePanelExpanded: () => void;
}

/** 全局终端在右栏中的协同钩子（使侧栏终端脱离按会话/项目隔离）。 */
export interface GlobalTerminalPanelBridge {
	/** 侧栏模式下全局终端标签是否处于打开态 */
	readonly inPanel: boolean;
	/** 用户当前是否聚焦在侧栏终端标签上 */
	readonly focused: boolean;
	/** 在侧栏打开并聚焦全局终端标签 */
	readonly onOpen: () => void;
	/** 关闭全局终端标签（跨会话统一关闭） */
	readonly onClose: () => void;
	/** 切到其它标签或收起右栏时更新终端聚焦位 */
	readonly onFocusedChange: (focused: boolean) => void;
}

export interface WorkspaceShellOptions {
	/** 本机优先的外观偏好 */
	appearance: AppearanceSettings;
	/** 当前主机端点，用于隔离右栏宽度持久化 */
	endpoint: string;
	/** 当前激活会话标识（按会话隔离内存中的右栏开合与标签页） */
	sessionKey: string;
	/** 当前主机的内存工作区快照 */
	workspace: HostWorkspaceSnapshot;
	/** 会话被回收导致工作区映射变更时的递增版本号，用于触发重绘 */
	workspaceRevision?: number;
	/** 全局终端与右栏的协同桥接 */
	globalTerminal: GlobalTerminalPanelBridge;
	/** 本机自定义快捷键覆盖表 */
	shortcuts?: ShortcutOverrides | undefined;
}

export interface WorkspaceShell {
	/** 窄屏（仅用于禁用宽展开与微调边距） */
	isNarrow: boolean;
	/** 侧栏是否收起 */
	isSidebarCollapsed: boolean;
	/** 侧栏此刻是否可见 */
	isSidebarOpen: boolean;
	/** 右栏此刻看不看得见：占没占列 */
	isPanelOpen: boolean;
	/** `⤢` 宽展开是否生效：左栏临时让位、右栏占满整行 */
	isPanelExpanded: boolean;
	/** 左栏此刻是否占列（宽档/中档下要么是意图，要么是中档预算留下的那一栏） */
	sidebarVisible: boolean;
	/** 右栏此刻是否占列 */
	panelVisible: boolean;
	/** 右栏分隔条的实时上限：给正文留够地方之后剩下的宽度 */
	panelMaxWidth: number;
	/** 右栏此刻实占的宽度（偏好宽被正文的约束压窄之后的值）。
	 *
	 * 分隔条与列轨道都用它：拖动起点与屏幕上看到的一致，不会一抓手就跳。
	 */
	panelEffectiveWidth: number;
	/** 左栏此刻实占的宽度（空间不足时压缩后的值） */
	sidebarEffectiveWidth: number;
	/** 左栏分隔条的实时上限 */
	sidebarMaxWidth: number;
	/** 分隔条开始/结束拖动的提示，拖动期间锁住折叠 */
	setPaneResizing: (dragging: boolean) => void;
	/** 侧栏宽度 */
	sidebarWidth: number;
	/** 收起区拖出来的高度；undefined 表示用缺省高度 */
	settledHeight: number | undefined;
	/** 会话搜索框是否展开 */
	isSearchOpen: boolean;
	/** 主栏当前显示的整页视图 */
	mainView: ShellMainView;
	/** 设置弹窗是否打开（独立叠加层，不影响 mainView） */
	settingsOpen: boolean;
	/** 设置页停在哪一节 */
	settingsSection: SettingsSection;
	/** 右栏的状态：展开、开着哪些标签、宽度 */
	panel: RightPanelState;
	/** 本机界面缩放百分比 */
	uiScale: number;
	/** 缩放变化后短暂显示的百分比浮层 */
	zoomBadge: number | undefined;
	/** 开关左栏 */
	toggleSidebar: () => void;
	/** 改侧栏宽度并写回本地 */
	updateSidebarWidth: (next: number) => void;
	/** 改收起区高度并写回本地；undefined 回到缺省高度 */
	updateSettledHeight: (height: number | undefined) => void;
	/** 展开或收起会话搜索 */
	setSearchOpen: (open: boolean) => void;
	/** 打开设置弹窗，不动主栏 */
	openSettings: () => void;
	/** 关闭设置弹窗，不动主栏 */
	closeSettings: () => void;
	/** 主栏切到自动化整页（幂等） */
	openAutomations: () => void;
	/** 主栏回到对话 */
	closeAutomations: () => void;
	/** 主栏切到插件中心（幂等） */
	openPlugins: () => void;
	/** 主栏切到指定插件页面（幂等） */
	openPluginPage: (pluginId: string, pageId: string) => void;
	/** 关闭任意非对话主栏视图并回到对话 */
	closeMainView: () => void;
	/** 换设置页的分节 */
	setSettingsSection: (section: SettingsSection) => void;
	/**
	 * 改右栏状态并写回本地。
	 *
	 * 收补丁或更新函数两种写法：更新函数用于「开着就切过去、没开就追加」这类要看当前状态
	 * 的改动（见 `addPanelTab` / `removePanelTab`）。
	 */
	updatePanel: (patch: PanelPatch) => void;
	/** 开关右栏：改意图位 */
	togglePanel: () => void;
	/** 打开一个工具并切过去；中档被折起时把预算让给它 */
	setPanelTab: (tab: RightPanelTab) => void;
	/** 关掉一个工具标签；最后一个关掉后右栏停在启动清单上，不跟着收起 */
	closePanelTab: (tab: RightPanelTab) => void;
	/** 按给定顺序重排右栏已打开的工具标签并写回本地 */
	reorderPanelTabs: (tabs: readonly RightPanelTab[]) => void;
	/** 改索引栏宽度并写回本地：拖动松手时提交一次 */
	/** `⤢` 与 `⤡`：进出宽展开 */
	togglePanelExpanded: () => void;
	/** 应用本机界面缩放 */
	changeUiScale: (next: number) => void;
	/** 代码块主题，浅色与深色各取一份 */
	codeTheme: CodeThemeValue;
}
