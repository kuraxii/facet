/**
 * 托盘右键菜单的条目模板。
 *
 * 与 Electron 解耦成纯数据，便于在 Node 环境里单测菜单顺序与回调绑定。
 */

/** 菜单文案。 */
export interface TrayMenuLabels {
	/** 显示主窗口 */
	readonly show: string;
	/** 退出应用 */
	readonly quit: string;
}

/** 菜单动作。 */
export interface TrayMenuHandlers {
	/** 显示并聚焦主窗口 */
	readonly onShow: () => void;
	/** 触发退出流程 */
	readonly onQuit: () => void;
}

/** 菜单条目：普通项或分隔线。 */
export type TrayMenuItem =
	| { readonly type: "separator" }
	| { readonly type: "normal"; readonly label: string; readonly click: () => void };

/** 组装托盘菜单：显示窗口、分隔线、退出。 */
export function trayMenuTemplate(labels: TrayMenuLabels, handlers: TrayMenuHandlers): TrayMenuItem[] {
	return [
		{ type: "normal", label: labels.show, click: handlers.onShow },
		{ type: "separator" },
		{ type: "normal", label: labels.quit, click: handlers.onQuit },
	];
}

/** 托盘图标点击时主窗口的可见性状态。 */
export interface TrayToggleState {
	/** 窗口当前是否可见 */
	readonly visible: boolean;
	/** 窗口当前是否持有焦点 */
	readonly focused: boolean;
	/** 窗口当前是否最小化 */
	readonly minimized: boolean;
}

/** 点击托盘图标该显示还是隐藏窗口：可见且聚焦时收起，其余情况拉回前台。 */
export function trayClickAction(state: TrayToggleState): "hide" | "show" {
	return state.visible && state.focused && !state.minimized ? "hide" : "show";
}
