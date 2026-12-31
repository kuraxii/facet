/**
 * 外壳的「呈现」部分：聊天 / 设置视图、设置分节、会话搜索、界面缩放与外观。
 *
 * 这一块与档位、抽屉、右栏都没有关系，只跟着设置与窗口走；放成一个叶子 Hook，门面就只剩
 * 接线。
 */
import {
	type AppearanceSettings,
	matchShortcutAction,
	resolveShortcuts,
	type ShortcutOverrides,
} from "@facet/protocol";
import {
	type CodeThemeValue,
	normalizeUiScale,
	resolveAppearance,
	type SettingsSection,
	stepUiScale,
} from "@facet/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { bridge } from "../../bridge.ts";
import { prefersLight } from "./appearance.ts";
import {
	closeAutomationsRoute,
	closeMainViewRoute,
	closeSettingsRoute,
	INITIAL_CHROME_ROUTES,
	openAutomationsRoute,
	openPluginPageRoute,
	openPluginsRoute,
	openSettingsRoute,
	type ShellMainView,
} from "./chrome-routes.ts";
import { shouldPreventSelectAll } from "./select-all-guard.ts";

/** 缩放浮层的停留时间，毫秒。 */
const ZOOM_BADGE_MS = 1200;

/** 外壳呈现的对外形状。 */
export interface ShellChrome {
	/** 会话搜索框是否展开 */
	isSearchOpen: boolean;
	/** 主栏显示对话还是自动化整页 */
	mainView: ShellMainView;
	/** 设置弹窗是否打开（独立叠加层，不影响 mainView） */
	settingsOpen: boolean;
	/** 设置页停在哪一节 */
	settingsSection: SettingsSection;
	/** 本机界面缩放百分比 */
	uiScale: number;
	/** 缩放变化后短暂显示的百分比浮层 */
	zoomBadge: number | undefined;
	/** 代码块主题，浅色与深色各取一份 */
	codeTheme: CodeThemeValue;
	/** 展开或收起会话搜索 */
	setSearchOpen: (open: boolean) => void;
	/** 换设置页的分节 */
	setSettingsSection: (section: SettingsSection) => void;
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
	/** 应用本机界面缩放 */
	changeUiScale: (next: number) => void;
}

export function useShellChrome(appearance: AppearanceSettings, shortcuts?: ShortcutOverrides): ShellChrome {
	const [isSearchOpen, setIsSearchOpen] = useState(false);
	const [routes, setRoutes] = useState(INITIAL_CHROME_ROUTES);
	const [settingsSection, setSettingsSection] = useState<SettingsSection>("general");
	const [uiScale, setUiScale] = useState(bridge.uiScale);
	const [zoomBadge, setZoomBadge] = useState<number | undefined>(undefined);
	const [systemLight, setSystemLight] = useState<boolean>(() => prefersLight());
	/** 缩放浮层的定时器 */
	const zoomBadgeTimer = useRef<number | undefined>(undefined);
	const resolvedShortcuts = resolveShortcuts(shortcuts);
	const shortcutsRef = useRef(resolvedShortcuts);
	shortcutsRef.current = resolvedShortcuts;
	const settingsOpenRef = useRef(routes.settingsOpen);
	settingsOpenRef.current = routes.settingsOpen;

	// 系统深浅色切换时重新解析编辑器主题，代码块与代码编辑器跟着一起换
	useEffect(() => {
		const media = window.matchMedia("(prefers-color-scheme: light)");
		const onChange = (): void => setSystemLight(media.matches);
		media.addEventListener("change", onChange);
		return () => media.removeEventListener("change", onChange);
	}, []);

	// 搜索会话快捷键（默认 ⌘K / Ctrl+K，支持设置页自定义）
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent): void => {
			if (settingsOpenRef.current) return;
			if (matchShortcutAction(event, shortcutsRef.current, ["searchSessions"]) === "searchSessions") {
				event.preventDefault();
				setIsSearchOpen(true);
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, []);

	// 非编辑区拦下 Ctrl+A / ⌘A，避免浏览器把整页可选正文全部选中
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent): void => {
			if (shouldPreventSelectAll(event)) {
				event.preventDefault();
			}
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, []);

	/** 应用本机界面缩放并让窗口重新测量。 */
	const changeUiScale = useCallback((next: number) => {
		const scale = normalizeUiScale(next);
		setUiScale(scale);
		bridge.setUiScale?.(scale);
		setZoomBadge(scale);
		if (zoomBadgeTimer.current !== undefined) window.clearTimeout(zoomBadgeTimer.current);
		zoomBadgeTimer.current = window.setTimeout(() => setZoomBadge(undefined), ZOOM_BADGE_MS);
		window.requestAnimationFrame(() => window.dispatchEvent(new Event("facet:zoom-changed")));
	}, []);

	// 界面缩放快捷键（默认 Mod+= / Mod+- / Mod+0，支持设置页自定义）
	useEffect(() => {
		if (bridge.platform === "web") return;
		const onKeyDown = (event: KeyboardEvent): void => {
			if (settingsOpenRef.current) return;
			const action = matchShortcutAction(event, shortcutsRef.current, ["zoomIn", "zoomOut", "zoomReset"]);
			if (action === undefined) return;
			event.preventDefault();
			if (action === "zoomReset") {
				changeUiScale(100);
				return;
			}
			changeUiScale(stepUiScale(uiScale, action === "zoomIn" ? 1 : -1));
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [changeUiScale, uiScale]);

	useEffect(() => {
		return () => {
			if (zoomBadgeTimer.current !== undefined) window.clearTimeout(zoomBadgeTimer.current);
		};
	}, []);

	// Electron zoom 改变时 devicePixelRatio 跟着变；通知 xterm 与 CodeMirror 重新量字符网格
	useEffect(() => {
		let query: MediaQueryList | undefined;
		let dispose: (() => void) | undefined;
		const watch = (): void => {
			dispose?.();
			query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
			const onChange = (): void => {
				window.dispatchEvent(new Event("facet:zoom-changed"));
				watch();
			};
			query.addEventListener("change", onChange, { once: true });
			dispose = () => query?.removeEventListener("change", onChange);
		};
		watch();
		return () => dispose?.();
	}, []);

	const setSearchOpen = useCallback((open: boolean) => setIsSearchOpen(open), []);
	const openSettings = useCallback(() => setRoutes(openSettingsRoute), []);
	const closeSettings = useCallback(() => setRoutes(closeSettingsRoute), []);
	const openAutomations = useCallback(() => setRoutes(openAutomationsRoute), []);
	const closeAutomations = useCallback(() => setRoutes(closeAutomationsRoute), []);
	const openPlugins = useCallback(() => setRoutes(openPluginsRoute), []);
	const openPluginPage = useCallback(
		(pluginId: string, pageId: string) => setRoutes((state) => openPluginPageRoute(state, pluginId, pageId)),
		[],
	);
	const closeMainView = useCallback(() => setRoutes(closeMainViewRoute), []);

	/** 代码编辑器主题跟着本机外观走，解析后交给正文与代码块共用。 */
	const codeTheme = useMemo<CodeThemeValue>(() => {
		const resolved = resolveAppearance(appearance, systemLight);
		return { editorThemeId: resolved.editorThemeId, base: resolved.editorBase };
	}, [appearance, systemLight]);

	return {
		isSearchOpen,
		mainView: routes.mainView,
		settingsOpen: routes.settingsOpen,
		settingsSection,
		uiScale,
		zoomBadge,
		codeTheme,
		setSearchOpen,
		setSettingsSection,
		openSettings,
		closeSettings,
		openAutomations,
		closeAutomations,
		openPlugins,
		openPluginPage,
		closeMainView,
		changeUiScale,
	};
}
