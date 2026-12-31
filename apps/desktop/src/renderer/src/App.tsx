/**
 * 界面外壳。
 *
 * 启动始终以本机 Host（`LOCAL_TARGET`）为常驻底座：仅当本机尚未就绪时才显示 `BootScreen`；
 * 远程主机的连接、SSH 认证与重连全部在后台并发运行时中进行，绝不阻断或重挂主工作区。
 */
import type { LanguageSetting } from "@facet/i18n";
import type {
	AppearanceSettings,
	InputSettings,
	NotificationSettings,
	TerminalLocalSettings,
} from "@facet/protocol";
import { BOTTOM_TERMINAL_DEFAULT_HEIGHT, I18nProvider, ImagePreviewProvider } from "@facet/ui";
import { useCallback, useEffect, useState } from "react";
import { bridge } from "./bridge.ts";
import { useGlobalTerminals } from "./hooks/useGlobalTerminals.ts";
import { useHostConnection } from "./hooks/useHostConnection.ts";
import { useHosts } from "./hooks/useHosts.ts";
import { useWindowResizeFreeze } from "./hooks/useWindowResizeFreeze.ts";
import { applyAppearance } from "./hooks/useWorkspaceShell.ts";
import { LOCAL_TARGET } from "./host-connection.ts";
import { HostRegistryProvider, HostRuntimeProvider } from "./host-context.tsx";
import {
	readBottomTerminalHeight,
	readLocalAppearance,
	readLocalInput,
	readLocalNotifications,
	readLocalTerminal,
	readTerminalOpen,
	writeBottomTerminalHeight,
	writeLocalAppearance,
	writeLocalInput,
	writeLocalNotifications,
	writeLocalTerminal,
	writeTerminalOpen,
} from "./local-storage.ts";
import type { ActiveTarget, DraftTarget } from "./session-target.ts";
import { ToastProvider, useToast } from "./toast-provider.tsx";
import { BootScreen } from "./views/boot-screen.tsx";
import { HostWorkspace } from "./views/host-workspace.tsx";

/** 界面外壳参数；语言与本机偏好在外层维护。 */
interface AppViewProps {
	languageSetting: LanguageSetting;
	onLanguageChange: (setting: LanguageSetting) => void;
	localAppearance: AppearanceSettings;
	onLocalAppearanceChange: (appearance: AppearanceSettings) => void;
	/** 本机优先的输入偏好 */
	localInput: InputSettings;
	onLocalInputChange: (input: InputSettings) => void;
	/** 本机优先的通知偏好 */
	localNotifications: NotificationSettings;
	onLocalNotificationsChange: (notifications: NotificationSettings) => void;
	/** 本机优先的终端交互偏好 */
	localTerminal: TerminalLocalSettings;
	onLocalTerminalChange: (terminal: TerminalLocalSettings) => void;
}

/** 界面语言与本机外观从本机桥读入，BootScreen 与工作区共用同一份真值。 */
export function App(): React.JSX.Element {
	const [languageSetting, setLanguageSetting] = useState(bridge.languageSetting);
	const [language, setLanguage] = useState(bridge.language);
	const [localAppearance, setLocalAppearance] = useState<AppearanceSettings>(readLocalAppearance);
	const [localInput, setLocalInput] = useState<InputSettings>(readLocalInput);
	const [localNotifications, setLocalNotifications] = useState<NotificationSettings>(readLocalNotifications);
	const [localTerminal, setLocalTerminal] = useState<TerminalLocalSettings>(readLocalTerminal);

	// 界面语言换了就同步到根节点：读屏按它选发音，浏览器按它断行
	useEffect(() => {
		document.documentElement.lang = language;
	}, [language]);

	// 本机外观变化或系统深浅色切换时，立刻作用到根节点（含启动屏与离线状态）
	useEffect(() => {
		applyAppearance(localAppearance);
		if (localAppearance.theme !== "system") {
			return;
		}
		const media = window.matchMedia("(prefers-color-scheme: light)");
		const onChange = (): void => applyAppearance(localAppearance);
		media.addEventListener("change", onChange);
		return () => media.removeEventListener("change", onChange);
	}, [localAppearance]);

	const changeLanguage = useCallback((setting: LanguageSetting) => {
		setLanguageSetting(setting);
		void bridge
			.setLanguage(setting)
			.then(setLanguage)
			.catch(() => undefined);
	}, []);

	const changeAppearance = useCallback((next: AppearanceSettings) => {
		setLocalAppearance(next);
		writeLocalAppearance(next);
	}, []);

	const changeInput = useCallback((next: InputSettings) => {
		setLocalInput(next);
		writeLocalInput(next);
	}, []);

	const changeNotifications = useCallback((next: NotificationSettings) => {
		setLocalNotifications(next);
		writeLocalNotifications(next);
	}, []);

	const changeTerminal = useCallback((next: TerminalLocalSettings) => {
		setLocalTerminal(next);
		writeLocalTerminal(next);
	}, []);

	return (
		<I18nProvider language={language}>
			<ToastProvider>
				<ImagePreviewProvider>
					<AppView
						languageSetting={languageSetting}
						onLanguageChange={changeLanguage}
						localAppearance={localAppearance}
						onLocalAppearanceChange={changeAppearance}
						localInput={localInput}
						onLocalInputChange={changeInput}
						localNotifications={localNotifications}
						onLocalNotificationsChange={changeNotifications}
						localTerminal={localTerminal}
						onLocalTerminalChange={changeTerminal}
					/>
				</ImagePreviewProvider>
			</ToastProvider>
		</I18nProvider>
	);
}

function AppView({
	languageSetting,
	onLanguageChange,
	localAppearance,
	onLocalAppearanceChange,
	localInput,
	onLocalInputChange,
	localNotifications,
	onLocalNotificationsChange,
	localTerminal,
	onLocalTerminalChange,
}: AppViewProps) {
	const toast = useToast();
	const hosts = useHosts();
	const [activeTarget, setActiveTarget] = useState<ActiveTarget | undefined>(undefined);
	const [draftTarget, setDraftTarget] = useState<DraftTarget>({ endpoint: LOCAL_TARGET, cwd: undefined });
	const targetEndpoint = activeTarget?.endpoint ?? draftTarget.endpoint;
	const targetRuntime = hosts.getRuntime(targetEndpoint);

	const localHost = useHostConnection({ runtime: hosts.localRuntime, hosts });
	const targetHost = useHostConnection({ runtime: targetRuntime, hosts });
	const terminals = useGlobalTerminals({
		hosts,
		localTerminal,
		showToast: toast.show,
	});
	// 全局终端容器显隐、侧栏聚焦位与底部抽屉高度统一挂在应用根部，不随项目/会话/主机切换丢失
	const [terminalOpen, setTerminalOpenState] = useState<boolean>(readTerminalOpen);
	const [terminalPanelFocused, setTerminalPanelFocused] = useState<boolean>(
		() => localTerminal.placement === "panel" && readTerminalOpen(),
	);
	const [bottomTerminalHeight, setBottomTerminalHeightState] = useState<number>(() =>
		readBottomTerminalHeight(BOTTOM_TERMINAL_DEFAULT_HEIGHT),
	);
	const [bottomTerminalMaximized, setBottomTerminalMaximized] = useState(false);
	const setTerminalOpen = useCallback((next: boolean | ((current: boolean) => boolean)): void => {
		setTerminalOpenState((current) => {
			const resolved = typeof next === "function" ? next(current) : next;
			if (resolved !== current) {
				writeTerminalOpen(resolved);
				if (!resolved) {
					setBottomTerminalMaximized(false);
				}
			}
			return resolved;
		});
	}, []);
	const setBottomTerminalHeight = useCallback((height: number): void => {
		setBottomTerminalHeightState(height);
		writeBottomTerminalHeight(height);
	}, []);
	const toggleBottomTerminalMaximized = useCallback(() => {
		setBottomTerminalMaximized((current) => !current);
	}, []);
	// 底部模式打开终端时同步把侧栏聚焦位设为 true，这样在设置里切回侧栏模式时无需额外迁移即可直接展开终端页
	useEffect(() => {
		if (localTerminal.placement === "bottom" && terminalOpen) {
			setTerminalPanelFocused(true);
		}
		if (localTerminal.placement !== "bottom") {
			setBottomTerminalMaximized(false);
		}
	}, [localTerminal.placement, terminalOpen]);
	// 拖窗口边缘期间把全仓过渡冻住：否则每一帧的尺寸变化会叠成一条追赶动画
	useWindowResizeFreeze();

	// 仅本机底座还没连上时阻塞启动屏；远程主机永不接管整个窗口
	if (localHost.phase !== "ready") {
		return <BootScreen host={localHost} />;
	}

	return (
		<HostRegistryProvider hosts={hosts}>
			<HostRuntimeProvider runtime={targetRuntime}>
				<HostWorkspace
					host={targetHost}
					terminals={terminals}
					terminalOpen={terminalOpen}
					onTerminalOpenChange={setTerminalOpen}
					terminalPanelFocused={terminalPanelFocused}
					onTerminalPanelFocusedChange={setTerminalPanelFocused}
					bottomTerminalHeight={bottomTerminalHeight}
					onBottomTerminalHeightChange={setBottomTerminalHeight}
					bottomTerminalMaximized={bottomTerminalMaximized}
					onToggleBottomTerminalMaximized={toggleBottomTerminalMaximized}
					activeTarget={activeTarget}
					onActiveTargetChange={setActiveTarget}
					draftTarget={draftTarget}
					onDraftTargetChange={setDraftTarget}
					languageSetting={languageSetting}
					onLanguageChange={onLanguageChange}
					localAppearance={localAppearance}
					onLocalAppearanceChange={onLocalAppearanceChange}
					localInput={localInput}
					onLocalInputChange={onLocalInputChange}
					localNotifications={localNotifications}
					onLocalNotificationsChange={onLocalNotificationsChange}
					localTerminal={localTerminal}
					onLocalTerminalChange={onLocalTerminalChange}
				/>
			</HostRuntimeProvider>
		</HostRegistryProvider>
	);
}
