/**
 * 外壳路由状态的纯逻辑：主栏视图与设置弹窗是两条正交的轴。
 *
 * `mainView` 决定主栏显示对话还是自动化整页；`settingsOpen` 只控制设置叠加层。打开 / 关闭
 * 设置不动主栏，打开自动化页也不会碰设置弹窗，因此两个入口都是幂等的「打开」命令。
 */

/** 主栏视图。 */
export type ShellMainView = "chat" | "automations";

/** 外壳路由状态。 */
export interface ChromeRoutes {
	/** 主栏显示对话还是自动化整页 */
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

/** 主栏回到对话（自动化页关闭），不动设置弹窗。 */
export function closeAutomationsRoute(state: ChromeRoutes): ChromeRoutes {
	return state.mainView === "chat" ? state : { ...state, mainView: "chat" };
}
