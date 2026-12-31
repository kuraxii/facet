/**
 * 一台主机的工作区。
 *
 * DOM 里同时只挂一份：切到别的主机时整棵子树卸载，回来时按端点重新挂上。这样两边的
 * 侧栏、分页与内容不可能串台，界面里也不会有看不见的另一台主机的节点。
 *
 * 组件卸载不等于断开：连接、会话与终端都留在运行时里继续跑，这里只重建「看」的那部分，
 * 起来时从工作区快照与客户端的既有状态接着显示。
 */
import { chatActivity } from "@facet/client-core";
import type { LanguageSetting } from "@facet/i18n";
import {
	type AppearanceSettings,
	type ContextRef,
	type InputSettings,
	matchShortcutAction,
	type NotificationSettings,
	PI_AGENT_ID,
	resolveShortcuts,
	type TerminalLocalSettings,
} from "@facet/protocol";
import {
	type ComposerHandle,
	type QuoteSelectionInput,
	type QuoteTargetSelection,
	TextMenu,
} from "@facet/ui";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { bridge } from "../bridge.ts";
import { useComposer } from "../hooks/useComposer.ts";
import type { GlobalTerminals } from "../hooks/useGlobalTerminals.ts";
import type { HostConnection } from "../hooks/useHostConnection.ts";
import { useMentionDirectoryLister, useMentionFiles } from "../hooks/useMentionFiles.ts";
import { useMultiHostInbox } from "../hooks/useMultiHostInbox.ts";
import { useNoticeBridge } from "../hooks/useNoticeBridge.ts";
import { useSessionLifecycle } from "../hooks/useSessionLifecycle.ts";
import { useSystemNotifications } from "../hooks/useSystemNotifications.ts";
import { useReadMarker, useTranscript } from "../hooks/useTranscript.ts";
import { useWorkspaceDocs } from "../hooks/useWorkspaceDocs.ts";
import { useWorkspaceShell } from "../hooks/useWorkspaceShell.ts";
import { useHostRegistry, useHostRuntime } from "../host-context.tsx";
import { hasLocalAppearance, hasLocalInput, workspaceStorage } from "../local-storage.ts";
import { appendQuoteToComposer, QUOTE_SOURCE_SELECTOR } from "../selection-quote.ts";
import type { ActiveTarget, DraftTarget } from "../session-target.ts";
import { useToast } from "../toast-provider.tsx";
import { workspaceShortcutOf } from "../workspace-shortcuts.ts";
import { evictSessionWorkspaceState, workspaceSessionKey } from "../workspace-state.ts";
import { Workbench } from "./workbench.tsx";

export interface HostWorkspaceProps {
	/** 当前目标主机的连接域 */
	host: HostConnection;
	/** 全局多主机终端域 */
	terminals: GlobalTerminals;
	/** 全局终端容器是否打开（侧栏与主栏底部共用，不按项目/会话隔离） */
	terminalOpen: boolean;
	onTerminalOpenChange: (next: boolean | ((current: boolean) => boolean)) => void;
	/** 侧栏模式下全局终端标签是否处于当前聚焦态 */
	terminalPanelFocused: boolean;
	onTerminalPanelFocusedChange: (focused: boolean) => void;
	/** 主栏底部终端高度，像素 */
	bottomTerminalHeight: number;
	onBottomTerminalHeightChange: (height: number) => void;
	/** 主栏底部终端是否最大化占满主栏 */
	bottomTerminalMaximized: boolean;
	onToggleBottomTerminalMaximized: () => void;
	/** 当前主工作区选中的跨主机目标 `(endpoint, file)` */
	activeTarget: ActiveTarget | undefined;
	/** 切换当前主工作区的目标会话 */
	onActiveTargetChange: (target: ActiveTarget | undefined) => void;
	/** 新建会话引导页的目标主机与项目目录（成对存在） */
	draftTarget: DraftTarget;
	/** 更新新建会话引导页的目标主机与项目目录 */
	onDraftTargetChange: (next: DraftTarget | ((current: DraftTarget) => DraftTarget)) => void;
	/** 语言设置与切换 */
	languageSetting: LanguageSetting;
	onLanguageChange: (setting: LanguageSetting) => void;
	/** 本机优先的外观配置 */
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

export function HostWorkspace({
	host,
	terminals,
	terminalOpen,
	onTerminalOpenChange,
	terminalPanelFocused,
	onTerminalPanelFocusedChange,
	bottomTerminalHeight,
	onBottomTerminalHeightChange,
	bottomTerminalMaximized,
	onToggleBottomTerminalMaximized,
	activeTarget,
	onActiveTargetChange,
	draftTarget,
	onDraftTargetChange,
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
}: HostWorkspaceProps): React.JSX.Element {
	const toast = useToast();
	const hosts = useHostRegistry();
	const runtime = useHostRuntime();
	const client = runtime.client;
	const wsStorage = useMemo(() => workspaceStorage(host.endpoint), [host.endpoint]);
	const version = useSyncExternalStore(
		(onChange) => client.store.subscribe(onChange),
		() => client.store.getVersion(),
	);
	void version;

	// 首次升级迁移：如果本机尚未落盘过外观或输入偏好，则从本机服务端继承一次作为初始值，此后始终本机优先
	useEffect(() => {
		if (!runtime.isLocal || host.phase !== "ready") {
			return;
		}
		if (!hasLocalAppearance()) {
			onLocalAppearanceChange(host.settings.appearance);
		}
		if (!hasLocalInput()) {
			onLocalInputChange(host.settings.input);
		}
	}, [
		host.phase,
		host.settings.appearance,
		host.settings.input,
		onLocalAppearanceChange,
		onLocalInputChange,
		runtime.isLocal,
	]);

	/** 删掉会话之后的收尾：滚动位置与草稿在之后建好，这里经 ref 转一层。 */
	const forgetSession = useRef<(path: string) => void>(() => undefined);
	const onSessionRemoved = useCallback((path: string) => forgetSession.current(path), []);
	const [workspaceRevision, setWorkspaceRevision] = useState(0);
	const onSessionReleased = useCallback(
		(file: string) => {
			if (evictSessionWorkspaceState(runtime.workspace, file)) {
				setWorkspaceRevision((n) => n + 1);
			}
		},
		[runtime.workspace],
	);

	const session = useSessionLifecycle({
		client,
		connectEpoch: host.connectEpoch,
		// 启动目录是本机的概念：远端主机上没有这个目录，打包态也可能压根没配
		projectDir: runtime.isLocal && bridge.projectDir.length > 0 ? bridge.projectDir : undefined,
		snapshot: runtime.workspace,
		storage: wsStorage,
		targetFile: activeTarget?.endpoint === host.endpoint ? activeTarget.file : undefined,
		onActiveFileChange: (file) => {
			onActiveTargetChange(file === undefined ? undefined : { endpoint: host.endpoint, file });
		},
		onSessionRemoved,
		onSessionReleased,
	});

	// 系统通知只订阅这台主机的会话：换主机时这棵子树整份卸载，订阅也跟着换；
	// 点通知后切到那个会话，走的是侧栏同一个入口
	useSystemNotifications({ client, onOpen: session.selectSession, settings: localNotifications });

	// 续订回不来（会话文件已经不在了）时退回没有会话的状态，连接本身照常可用
	useEffect(() => {
		runtime.handlers.onSessionLost = () => session.resetActive();
		return () => {
			delete runtime.handlers.onSessionLost;
		};
	}, [runtime, session.resetActive]);

	const hasTargetSession = activeTarget !== undefined || session.activeFile !== undefined;
	const sessionView = hasTargetSession ? client.sessionView() : undefined;
	const chat = hasTargetSession ? client.chatView() : undefined;
	/** 当前会话的标识，图省事时用通道名兜底 */
	const openedSessionId = hasTargetSession ? client.current?.snapshot.id : undefined;
	// 对话此刻的状态由会话状态得出，界面不自己拼布尔量
	const activity = chatActivity(sessionView);
	/** 会话所在的目录，git 命令都在它下面跑 */
	const sessionCwd = sessionView?.state.cwd;
	/** 新建会话引导页选中的目录：仅当当前主机就是引导页目标主机时才暴露 */
	const draftCwd = host.endpoint === draftTarget.endpoint ? draftTarget.cwd : undefined;
	const effectiveCwd = sessionCwd ?? draftCwd;
	/** 终端能力：主机没装 pty 后端时不给入口 */
	const canUseTerminal = host.host?.capabilities.includes("terminal") ?? false;
	/** 新建终端的启动目录：依次取当前会话目录（若仍存在）、引导页目录、最近打开过的目录、已保存的新建目录 */
	const isSessionCwdMissing = sessionView?.state.cwdExists === false;
	const terminalCwd =
		(isSessionCwdMissing ? undefined : sessionCwd) ??
		draftCwd ??
		session.directories[0] ??
		(session.createCwd.length > 0 ? session.createCwd : undefined);

	const sessionKey = workspaceSessionKey(session.activeFile);
	const inbox = useMultiHostInbox(hosts);
	const sessionKeyRef = useRef(sessionKey);
	sessionKeyRef.current = sessionKey;
	const isBottomTerminal = localTerminal.placement === "bottom";
	const openGlobalTerminalInPanel = useCallback(() => {
		onTerminalOpenChange(true);
		onTerminalPanelFocusedChange(true);
	}, [onTerminalOpenChange, onTerminalPanelFocusedChange]);
	const closeGlobalTerminal = useCallback(() => {
		onTerminalOpenChange(false);
		onTerminalPanelFocusedChange(false);
	}, [onTerminalOpenChange, onTerminalPanelFocusedChange]);

	const shell = useWorkspaceShell({
		appearance: localAppearance,
		endpoint: host.endpoint,
		sessionKey,
		workspace: runtime.workspace,
		workspaceRevision,
		shortcuts: localInput.shortcuts,
		globalTerminal: {
			inPanel: !isBottomTerminal && terminalOpen,
			focused: !isBottomTerminal && terminalOpen && terminalPanelFocused,
			onOpen: openGlobalTerminalInPanel,
			onClose: closeGlobalTerminal,
			onFocusedChange: onTerminalPanelFocusedChange,
		},
	});

	const isTerminalTabActive = isBottomTerminal
		? terminalOpen
		: shell.isPanelOpen && shell.panel.activeTab === "terminal";
	useEffect(() => {
		terminals.syncAutoOpen({
			isTerminalTabActive,
			targetEndpoint: host.endpoint,
			targetCwd: terminalCwd,
			targetCanUseTerminal: canUseTerminal,
		});
	}, [canUseTerminal, host.endpoint, isTerminalTabActive, terminalCwd, terminals]);

	const createTerminalOn = useCallback(
		(endpoint: string): void => {
			const cwdHint = endpoint === host.endpoint ? terminalCwd : undefined;
			void terminals.createTerminal(endpoint, cwdHint);
		},
		[host.endpoint, terminalCwd, terminals],
	);

	/** 变更预览是否正在显示：右栏开着且停在变更标签上 */
	const isChangesVisible = shell.isPanelOpen && shell.panel.activeTab === "changes";
	/** 图谱看得见才取提交历史：它是低频的历史态，没人在看就不发请求 */
	const isHistoryVisible = shell.isPanelOpen && shell.panel.activeTab === "git-graph";

	const docs = useWorkspaceDocs({
		client,
		session: sessionView,
		sessionKey,
		snapshot: runtime.workspace,
		workspaceRevision,
		isChangesVisible,
		isHistoryVisible,
	});

	// 主机侧通知与插件的 ctx.ui.notify 都走轻提示：后台会话的提示也能被看见
	useNoticeBridge({ chat, session: sessionView, sessionId: openedSessionId, show: toast.show });

	const transcript = useTranscript({
		client,
		chat,
		activeFile: session.activeFile,
		openedSessionId,
	});

	const composer = useComposer({
		client,
		session: sessionView,
		openedSessionId,
		activeFile: session.activeFile,
		activity,
		host: host.host,
		storage: wsStorage,
		runSessionAction: session.runSessionAction,
		onWillSend: () => transcript.scrollToBottom("auto"),
	});

	// 删掉会话时把它的滚动位置与未发草稿一起收掉（旁路由服务端随 deleteSession 级联释放）
	forgetSession.current = (path: string) => {
		transcript.forgetScroll(path);
		composer.forgetDraft(path);
	};

	useReadMarker({
		client,
		activeFile: session.activeFile,
		activity,
		refreshChanges: docs.refreshChanges,
		isChangesVisible,
	});

	/** 各处复制都走这一份：只写剪贴板，成功与失败都不弹提示，反馈交给按钮自己的样子。 */
	const copyText = useCallback((text: string): void => {
		// 写失败也没有要说明的地方，接住 rejection 免得冒成未处理异常
		navigator.clipboard.writeText(text).catch(() => undefined);
	}, []);

	/** 主聊天输入区的命令式句柄：引用或评论加入后由编辑器恢复焦点 */
	const composerInput = useRef<ComposerHandle>(null);
	/** 旁路问答当前激活时注册的引文投递回调，确保旁路消息内的引用只进入旁路输入区 */
	const sideQuoteHandlerRef = useRef<((quote: QuoteSelectionInput) => void) | undefined>(undefined);

	const registerSideQuote = useCallback(
		(handler: ((quote: QuoteSelectionInput) => void) | undefined): void => {
			sideQuoteHandlerRef.current = handler;
		},
		[],
	);

	/** 把选区做成结构化 `QuoteRef` 芯片放进主聊天输入区并聚焦。 */
	const quoteSelectionIntoMain = useCallback(
		(quote: QuoteSelectionInput): void => {
			appendQuoteToComposer(composer, composerInput, quote);
		},
		[composer],
	);

	/** 文档级右键「引用」根据来源容器路由到旁路问答或主聊天输入区。 */
	const quoteIntoTarget = useCallback(
		(quote: QuoteTargetSelection): void => {
			if (quote.target === "side" && sideQuoteHandlerRef.current !== undefined) {
				sideQuoteHandlerRef.current(quote);
				return;
			}
			quoteSelectionIntoMain(quote);
		},
		[quoteSelectionIntoMain],
	);

	/** 从文件编辑器或补丁区提交结构化引用（`FileRef` / `FileCommentRef`）到主输入区并聚焦。 */
	const addRefIntoMain = useCallback(
		(ref: ContextRef): void => {
			composer.addRef(ref);
			composerInput.current?.focus();
		},
		[composer],
	);

	/** `@` 补全的文件清单：等主机握手就绪且当前目录存在时才拉取，重连后也会刷新；`@` 菜单打开时再补拉一次 */
	const mentionFilesReady = host.phase === "ready" && !(sessionCwd !== undefined && docs.isDirectoryMissing);
	const { files: mentionFiles, refresh: refreshMentionFiles } = useMentionFiles(client, effectiveCwd, {
		enabled: mentionFilesReady,
		epoch: host.connectEpoch,
	});
	const listMentionDirectory = useMentionDirectoryLister(client, effectiveCwd, {
		enabled: mentionFilesReady,
		epoch: host.connectEpoch,
	});

	/*
	 * 全局导航、布局与工作区快捷键：统一走用户自定义键位表（`localInput.shortcuts`）；
	 * 设置弹窗打开期间不触发，避免录制快捷键时误触。
	 */
	const setPanelTab = shell.setPanelTab;
	const sessionAgentId = sessionView?.state.agentId;
	const resolvedShortcuts = useMemo(() => resolveShortcuts(localInput.shortcuts), [localInput.shortcuts]);
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent): void => {
			if (shell.settingsOpen) {
				return;
			}
			const globalAction = matchShortcutAction(event, resolvedShortcuts, [
				"newSession",
				"toggleSidebar",
				"togglePanel",
				"togglePanelMaximize",
				"toggleBottomTerminalMaximize",
			]);
			if (globalAction !== undefined) {
				event.preventDefault();
				event.stopPropagation();
				if (globalAction === "newSession") {
					shell.closeMainView();
					session.resetActive();
					onActiveTargetChange(undefined);
				} else if (globalAction === "toggleSidebar") {
					shell.toggleSidebar();
				} else if (globalAction === "togglePanel") {
					shell.togglePanel();
				} else if (globalAction === "togglePanelMaximize") {
					if (!shell.isNarrow && shell.isPanelOpen) {
						shell.togglePanelExpanded();
					}
				} else if (globalAction === "toggleBottomTerminalMaximize") {
					if (isBottomTerminal && terminalOpen) {
						onToggleBottomTerminalMaximized();
					}
				}
				return;
			}
			const tab = workspaceShortcutOf(event, localInput.shortcuts);
			if (tab === undefined) {
				return;
			}
			if (tab === "browser" && bridge.embedBrowser !== true) {
				return;
			}
			if (tab === "side-question" && sessionAgentId !== PI_AGENT_ID) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			if (tab === "terminal" && isBottomTerminal) {
				onTerminalOpenChange((open) => !open);
				return;
			}
			setPanelTab(tab);
		};
		// 捕获阶段监听：焦点停在 xterm 终端或编辑器内时也能优先拦下全局快捷键（尤其是 Ctrl+`）
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [
		isBottomTerminal,
		localInput.shortcuts,
		onActiveTargetChange,
		onTerminalOpenChange,
		onToggleBottomTerminalMaximized,
		resolvedShortcuts,
		session,
		sessionAgentId,
		setPanelTab,
		shell,
		terminalOpen,
	]);

	return (
		<>
			<Workbench
				host={host}
				session={session}
				shell={shell}
				docs={docs}
				terminals={terminals}
				onCreateTerminal={createTerminalOn}
				bottomTerminalOpen={terminalOpen}
				bottomTerminalHeight={bottomTerminalHeight}
				onToggleBottomTerminal={() => onTerminalOpenChange((open) => !open)}
				onCloseBottomTerminal={closeGlobalTerminal}
				onBottomTerminalHeightChange={onBottomTerminalHeightChange}
				bottomTerminalMaximized={bottomTerminalMaximized}
				onToggleBottomTerminalMaximized={onToggleBottomTerminalMaximized}
				composer={composer}
				transcript={transcript}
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
				workspaceStorage={wsStorage}
				openedSessionId={openedSessionId}
				copyText={copyText}
				composerInput={composerInput}
				mentionFiles={mentionFiles}
				onRefreshMentionFiles={refreshMentionFiles}
				onListMentionDirectory={listMentionDirectory}
				hosts={hosts}
				inbox={inbox}
				activeTarget={activeTarget}
				onActiveTargetChange={onActiveTargetChange}
				draftTarget={draftTarget}
				onDraftTargetChange={onDraftTargetChange}
				onQuoteSelection={quoteSelectionIntoMain}
				onQuoteFile={addRefIntoMain}
				onAddFileComment={addRefIntoMain}
				onRegisterSideQuote={registerSideQuote}
			/>
			{/* 整棵工作区只挂一份：可选中文本处给复制，支持结构化引用的容器另加「引用」 */}
			<TextMenu onCopy={copyText} onQuote={quoteIntoTarget} quoteScope={QUOTE_SOURCE_SELECTOR} />
		</>
	);
}
