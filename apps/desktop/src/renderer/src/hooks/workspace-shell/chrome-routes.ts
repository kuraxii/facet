/**
 * 外壳路由状态的纯逻辑：主栏视图与设置弹窗是两条正交的轴。
 *
 * `mainView` 决定主栏显示对话、自动化、插件中心还是某个插件页面；`settingsOpen` 只控制设置
 * 叠加层。打开 / 关闭设置不动主栏，切换主栏视图也不碰设置弹窗，因此各入口都是幂等的。
 */
import type { ActivePluginPageRef } from "@facet/ui";

/** 主栏视图。 */
export type ShellMainView =
	| "chat"
	| "automations"
	| "plugins"
	| { kind: "plugin"; pluginId: string; pageId: string };

/** 外壳路由状态。 */
export interface ChromeRoutes {
	/** 主栏当前显示哪一页 */
	mainView: ShellMainView;
	/** 设置弹窗是否打开（独立叠加层） */
	settingsOpen: boolean;
}

/** 初始路由：对话 + 设置关闭。 */
export const INITIAL_CHROME_ROUTES: ChromeRoutes = { mainView: "chat", settingsOpen: false };

/** 打开设置弹窗，不动主栏。 */
export function openSettingsRoute(state: ChromeRoutes): ChromeRoutes {
	return state.settingsOpen ? state : { ...state, settingsOpen: true };
}

/** 关闭设置弹窗，不动主栏。 */
export function closeSettingsRoute(state: ChromeRoutes): ChromeRoutes {
	return state.settingsOpen ? { ...state, settingsOpen: false } : state;
}

/** 切到自动化整页，不动设置弹窗；重复调用保持原地。 */
export function openAutomationsRoute(state: ChromeRoutes): ChromeRoutes {
	return state.mainView === "automations" ? state : { ...state, mainView: "automations" };
}

/** 切到插件中心列表/详情页，不动设置弹窗；重复调用保持原地。 */
export function openPluginsRoute(state: ChromeRoutes): ChromeRoutes {
	return state.mainView === "plugins" ? state : { ...state, mainView: "plugins" };
}

/** 切到指定插件页面，不动设置弹窗；重复调用保持原地。 */
export function openPluginPageRoute(state: ChromeRoutes, pluginId: string, pageId: string): ChromeRoutes {
	if (
		typeof state.mainView === "object" &&
		state.mainView.pluginId === pluginId &&
		state.mainView.pageId === pageId
	) {
		return state;
	}
	return { ...state, mainView: { kind: "plugin", pluginId, pageId } };
}

/** 主栏回到对话，不动设置弹窗。 */
export function closeMainViewRoute(state: ChromeRoutes): ChromeRoutes {
	return state.mainView === "chat" ? state : { ...state, mainView: "chat" };
}

/** 兼容别名：关闭自动化或任意非对话主栏视图并回到对话。 */
export function closeAutomationsRoute(state: ChromeRoutes): ChromeRoutes {
	return closeMainViewRoute(state);
}

/** 顶栏与侧栏需要的当前会话展示信息。 */
export interface ChromeViewSession {
	/** 联合会话键 `<endpoint>::<file>` */
	key: string;
	/** 顶栏显示的会话标题（来自侧栏投影） */
	title: string | undefined;
	/** 顶栏显示的项目前缀 */
	projectLabel: string | undefined;
}

/** 主视图投影的输入。 */
export interface ChromeViewInput {
	/** 当前主栏路由 */
	mainView: ShellMainView;
	/** 当前会话页选中的会话；非对话主栏视图时忽略 */
	activeSession?: ChromeViewSession;
}

/** 由路由推导出的界面状态：主栏页面、侧栏高亮会话/插件与顶栏文案。 */
export interface ChromeView {
	/** 主栏当前页类型 */
	page: "chat" | "automations" | "plugins" | "plugin";
	/** 侧栏应高亮的会话键；非对话页为空 */
	activeSessionKey: string | undefined;
	/** 侧栏应高亮的插件页面；非插件页为空 */
	activePluginPage: ActivePluginPageRef | undefined;
	/** 顶栏标题；非对话页不显示顶栏文案 */
	title: string | undefined;
	/** 顶栏项目前缀 */
	projectLabel: string | undefined;
}

/**
 * 把路由与当前会话合成一份界面投影。
 *
 * 非对话主栏视图（自动化、插件中心、插件页面）由页面自己的页头表达：侧栏不挂会话高亮，
 * 顶栏不显示标题与项目前缀；回到会话页再恢复选中会话的展示。
 */
export function resolveChromeView(input: ChromeViewInput): ChromeView {
	if (input.mainView === "automations") {
		return {
			page: "automations",
			activeSessionKey: undefined,
			activePluginPage: undefined,
			title: undefined,
			projectLabel: undefined,
		};
	}
	if (input.mainView === "plugins") {
		return {
			page: "plugins",
			activeSessionKey: undefined,
			activePluginPage: undefined,
			title: undefined,
			projectLabel: undefined,
		};
	}
	if (typeof input.mainView === "object" && input.mainView.kind === "plugin") {
		return {
			page: "plugin",
			activeSessionKey: undefined,
			activePluginPage: { pluginId: input.mainView.pluginId, pageId: input.mainView.pageId },
			title: undefined,
			projectLabel: undefined,
		};
	}
	return {
		page: "chat",
		activeSessionKey: input.activeSession?.key,
		activePluginPage: undefined,
		title: input.activeSession?.title,
		projectLabel: input.activeSession?.projectLabel,
	};
}
