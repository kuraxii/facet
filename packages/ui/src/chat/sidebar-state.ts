/**
 * 左侧栏的界面偏好：宽度、收起意图与收起区高度。
 *
 * 它们属于这一台机器上的界面偏好，跟着渲染进程的本地存储走，不进主机设置。
 * 宽度夹紧口径与右栏共用 `clampPaneWidth`；收起区高度只守住下限，上限由侧栏当时的高度算。
 */

import { LAYOUT_PX } from "../layout/layout-contract.ts";
import { clampPaneWidth, type PaneWidthBounds } from "../panel/pane-width.ts";

/** 宽度的默认值与上下限。 */
export const SIDEBAR_DEFAULT_WIDTH = LAYOUT_PX.sidebar.defaultWidth;
export const SIDEBAR_MIN_WIDTH = LAYOUT_PX.sidebar.minWidth;
export const SIDEBAR_MAX_WIDTH = LAYOUT_PX.sidebar.maxWidth;

/** 侧栏宽度的边界与回落值：读盘、落盘与拖动共用这一份。 */
export const SIDEBAR_WIDTH_BOUNDS: PaneWidthBounds = {
	min: SIDEBAR_MIN_WIDTH,
	max: SIDEBAR_MAX_WIDTH,
	defaultWidth: SIDEBAR_DEFAULT_WIDTH,
};

/** 本地存储用的键。 */
const WIDTH_KEY = "facet.sidebar.width";
const COLLAPSED_KEY = "facet.sidebar.collapsed";
const SETTLED_HEIGHT_KEY = "facet.sidebar.settledHeight";

/** 读写本地存储的最小接口，测试里换成假的实现。 */
export interface SidebarStorage {
	getItem: (key: string) => string | null;
	setItem: (key: string, value: string) => void;
}

/** 把宽度收回上下限，读不懂的数按缺省值处理。 */
export function clampSidebarWidth(width: unknown): number {
	return clampPaneWidth(width, SIDEBAR_WIDTH_BOUNDS);
}

/** 从本地存储读出侧栏宽度，没存过时用缺省值。 */
export function readSidebarWidth(storage: SidebarStorage): number {
	return clampSidebarWidth(Number.parseFloat(storage.getItem(WIDTH_KEY) ?? ""));
}

/** 写入侧栏宽度。 */
export function writeSidebarWidth(storage: SidebarStorage, width: number): void {
	storage.setItem(WIDTH_KEY, String(clampSidebarWidth(width)));
}

/** 从本地存储读出侧栏收起意图，未存过默认展开（false）。 */
export function readSidebarCollapsed(storage: SidebarStorage): boolean {
	return storage.getItem(COLLAPSED_KEY) === "1";
}

/** 写入侧栏收起意图。 */
export function writeSidebarCollapsed(storage: SidebarStorage, collapsed: boolean): void {
	storage.setItem(COLLAPSED_KEY, collapsed ? "1" : "0");
}

/** 把收起区高度收回下限；空串、读不懂与「没有偏好」都返回 undefined。 */
export function normalizeSettledHeight(height: unknown): number | undefined {
	if (typeof height !== "number" || !Number.isFinite(height)) {
		return undefined;
	}
	return Math.max(LAYOUT_PX.sidebar.settledMinHeight, Math.round(height));
}

/**
 * 从本地存储读出收起区高度。
 *
 * 缺省返回 undefined，表示随内容长高；上限要看侧栏当时的实际高度，由样式与拖动各自钳制，
 * 这里只守住与可用高度无关的那条下限。
 */
export function readSettledHeight(storage: SidebarStorage): number | undefined {
	return normalizeSettledHeight(Number.parseFloat(storage.getItem(SETTLED_HEIGHT_KEY) ?? ""));
}

/** 写入收起区高度；undefined 时清成空串，读回来仍是「没有偏好」。 */
export function writeSettledHeight(storage: SidebarStorage, height: number | undefined): void {
	const normalized = normalizeSettledHeight(height);
	storage.setItem(SETTLED_HEIGHT_KEY, normalized === undefined ? "" : String(normalized));
}
