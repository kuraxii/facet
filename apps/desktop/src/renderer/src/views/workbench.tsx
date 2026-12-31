/**
 * 主工作区。
 *
 * 三栏骨架、顶带三格、右栏与各种弹窗的组装；状态都来自上层建好的几个域，这里只把它们
 * 摆到位并接上回调。
 *
 * 主区只有对话：消息流与输入区直接撑满中列，主区自己不再有标签栏。文件、变更与终端都在
 * 右栏那几个动态标签里（口径见 `docs/layout.md` §2）。顶带三格的分工：左格是侧栏自己的
 * 头部（搜索、新建、收起），中格是会话标题与右栏入口，右格是右栏的标签、`+` 与两枚动作。
 */

import type { ChatView } from "@facet/client-core";
import { chatActivity } from "@facet/client-core";
import type { LanguageSetting } from "@facet/i18n";
import {
	type AcpConfigOption,
	type AcpModeState,
	type AgentCapabilities,
	type AppearanceSettings,
	type FileCommentRef,
	type FileRef,
	type GitBranchesResult,
	type InputSettings,
	type ModelInfo,
	type NotificationSettings,
	PI_AGENT_ID,
	type TerminalLocalSettings,
	type ThinkingLevel,
} from "@facet/protocol";
import {
	BottomTerminalSash,
	CodeThemeProvider,
	type ComposerHandle,
	capabilitiesOf,
	type DraftContextStore,
	type DraftHostOption,
	type DraftWorktreeIntent,
	deriveDraftWorktreeOptions,
	deriveReviewOverviewStats,
	type HostNodeState,
	LoadingBar,
	type McpProjectChoice,
	type MentionDirEntry,
	matchDraftContext,
	NewSessionView,
	normalizeEndpoint,
	PanelToggle,
	parseCommand,
	type QuoteSelectionInput,
	RightPanel,
	readDraftContextStore,
	resolveComposerFilePath,
	resolveEffectiveWorktreeIntent,
	resolveMentionOpenTarget,
	resolveProjectDisplayName,
	resolveSessionTargetFromIntent,
	SessionSearch,
	SessionSidebar,
	SettingsPage,
	SidebarHeader,
	SidebarToggle,
	samePath,
	updateEndpointDraftMemory,
	useI18n,
	useModalPresence,
	useOverlayPresence,
	WorkspaceOverviewButton,
	type WorkspaceTabId,
	writeDraftContextStore,
} from "@facet/ui";
import {
	type CSSProperties,
	type ReactNode,
	type RefObject,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { AppFrame } from "../app-frame.tsx";
import { bridge } from "../bridge.ts";
import { isComposerBlocked } from "../hooks/composer-commands.ts";
import { pickDraftModel } from "../hooks/draft-model.ts";
import { useAutomationsData } from "../hooks/useAutomationsData.ts";
import type { Composer } from "../hooks/useComposer.ts";
import type { GlobalTerminals } from "../hooks/useGlobalTerminals.ts";
import { formatHostFailure, formatHostStage, type HostConnection } from "../hooks/useHostConnection.ts";
import type { Hosts } from "../hooks/useHosts.ts";
import type { MultiHostInbox } from "../hooks/useMultiHostInbox.ts";
import { usePluginsData } from "../hooks/usePluginsData.ts";
import { useRemoteAccess } from "../hooks/useRemoteAccess.ts";
import { useRuntimeProjects } from "../hooks/useRuntimeProjects.ts";
import { useSessionActions } from "../hooks/useSessionActions.ts";
import type { SessionLifecycle } from "../hooks/useSessionLifecycle.ts";
import { useSessionLoadState } from "../hooks/useSessionLoadState.ts";
import { useSettingsData } from "../hooks/useSettingsData.ts";
import type { Transcript } from "../hooks/useTranscript.ts";
import type { WorkspaceDocs } from "../hooks/useWorkspaceDocs.ts";
import type { WorkspaceShell } from "../hooks/useWorkspaceShell.ts";
import { applyAppearance } from "../hooks/useWorkspaceShell.ts";
import { resolveChromeView } from "../hooks/workspace-shell/chrome-routes.ts";
import { usePanelPresence } from "../hooks/workspace-shell/usePanelPresence.ts";
import { LOCAL_TARGET } from "../host-connection.ts";
import { useHostRuntime } from "../host-context.tsx";
import { loadInstalledSystemFonts } from "../local-fonts.ts";
import { appStorage, type ScopedStorage } from "../local-storage.ts";
import { formatMcpAttentionToast, mcpAttentionKey, mcpAttentionServers } from "../mcp-status.ts";
import {
	type ActiveTarget,
	type DraftTarget,
	setDraftProject,
	switchDraftHost,
	toSessionKey,
} from "../session-target.ts";
import { useToast } from "../toast-provider.tsx";
import { workspaceTabItems } from "../workspace-tabs.ts";
import { ChatArea } from "./chat-area.tsx";
import { NonChatMainView } from "./non-chat-main.tsx";
import { SideQuestionTab } from "./workspace/side-question-tab.tsx";
import { TerminalTab } from "./workspace/terminal-tab.tsx";
import { WorkspacePanelControls } from "./workspace-band.tsx";
import { WorkspaceBody } from "./workspace-body.tsx";

const EMPTY_MENTION_FILES: readonly string[] = [];

const ACP_DRAFT_CAPABILITIES: AgentCapabilities = {
	configStyle: "acp",
	canCompact: false,
	hasContextBreakdown: false,
	canFork: false,
	canRevert: false,
	supportsFollowUp: false,
	supportsImages: true,
	hasToolsList: false,
	supportsSteering: false,
	supportsHistoryLoad: false,
};

export interface WorkbenchProps {
	/** 连接域 */
	host: HostConnection;
	/** 会话域 */
	session: SessionLifecycle;
	/** 外壳呈现状态 */
	shell: WorkspaceShell;
	/** 右栏的文档与改动 */
	docs: WorkspaceDocs;
	/** 全局多主机终端域 */
	terminals: GlobalTerminals;
	/** 在指定主机新建终端（带入当前主机目录上下文） */
	onCreateTerminal: (endpoint: string) => void;
	/** 输入区 */
	composer: Composer;
	/** 对话状态 */
	transcript: Transcript;
	/** 语言设置与切换 */
	languageSetting: LanguageSetting;
	onLanguageChange: (setting: LanguageSetting) => void;
	/** 本机优先的外观偏好 */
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
	/** 主栏底部终端是否展开（仅 `localTerminal.placement === "bottom"` 生效，全局统一） */
	bottomTerminalOpen: boolean;
	/** 主栏底部终端高度，像素 */
	bottomTerminalHeight: number;
	/** 切换主栏底部终端显隐 */
	onToggleBottomTerminal: () => void;
	/** 收起主栏底部终端（不终止 PTY） */
	onCloseBottomTerminal: () => void;
	/** 提交拖动后的底部终端高度 */
	onBottomTerminalHeightChange: (height: number) => void;
	/** 主栏底部终端是否最大化占满主栏 */
	bottomTerminalMaximized: boolean;
	/** 切换主栏底部终端最大化/还原 */
	onToggleBottomTerminalMaximized: () => void;
	/** 按主机端点隔离的持久化存储 */
	workspaceStorage?: ScopedStorage;
	/** 当前会话标识 */
	openedSessionId: string | undefined;
	/** 复制一段文本 */
	copyText: (text: string) => void;
	/** 输入区的命令式句柄：引用之后把结构插进去、光标放回末尾 */
	composerInput: RefObject<ComposerHandle | null>;
	/** 可 `@` 引用的文件：项目根下的相对路径 */
	mentionFiles: readonly string[];
	/** `@` 菜单打开时重新拉取工作区文件清单 */
	onRefreshMentionFiles?: (() => void) | undefined;
	/** 按相对目录前缀动态列举目录项（支持 `@../` 上级目录补全） */
	onListMentionDirectory?: ((dirPrefix: string) => Promise<readonly MentionDirEntry[]>) | undefined;
	/** 全局主机注册表与连接管理 */
	hosts: Hosts;
	/** 跨主机 Task Inbox 聚合模型 */
	inbox: MultiHostInbox;
	/** 当前选中的跨主机目标 `(endpoint, file)` */
	activeTarget: ActiveTarget | undefined;
	/** 切换当前主工作区目标 */
	onActiveTargetChange: (target: ActiveTarget | undefined) => void;
	/** 新建会话引导页的目标主机与项目目录（成对存在） */
	draftTarget: DraftTarget;
	/** 更新新建会话引导页的目标主机与项目目录 */
	onDraftTargetChange: (next: DraftTarget | ((current: DraftTarget) => DraftTarget)) => void;
	/** 从右侧终端选区生成结构化引文（投递到主输入区） */
	onQuoteSelection?: ((quote: QuoteSelectionInput) => void) | undefined;
	/** 从右侧代码或补丁引用选区为结构化文件引用（投递到主输入区） */
	onQuoteFile?: ((ref: FileRef) => void) | undefined;
	/** 从右侧代码或补丁生成结构化行内评论（投递到主输入区） */
	onAddFileComment?: ((ref: FileCommentRef) => void) | undefined;
	/** 注册旁路问答容器内文本引用的投递处理函数 */
	onRegisterSideQuote?: ((handler: ((quote: QuoteSelectionInput) => void) | undefined) => void) | undefined;
}

/** 三栏工作区。 */
export function Workbench(props: WorkbenchProps): ReactNode {
	const {
		host,
		session,
		shell,
		docs,
		terminals,
		onCreateTerminal,
		composer,
		transcript,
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
		bottomTerminalOpen,
		bottomTerminalHeight,
		onToggleBottomTerminal,
		onCloseBottomTerminal,
		onBottomTerminalHeightChange,
		bottomTerminalMaximized,
		onToggleBottomTerminalMaximized,
		workspaceStorage,
		openedSessionId,
		copyText,
		composerInput,
		mentionFiles,
		onRefreshMentionFiles,
		onListMentionDirectory,
		hosts,
		inbox,
		activeTarget,
		onActiveTargetChange,
		draftTarget,
		onDraftTargetChange,
		onQuoteSelection,
		onQuoteFile,
		onAddFileComment,
		onRegisterSideQuote,
	} = props;
	const draftEndpoint = draftTarget.endpoint;
	const draftCwd = host.endpoint === draftTarget.endpoint ? draftTarget.cwd : undefined;
	const { t } = useI18n();
	const toast = useToast();
	const runtime = useHostRuntime();
	const client = runtime.client;
	const activeKey =
		activeTarget === undefined ? undefined : toSessionKey(activeTarget.endpoint, activeTarget.file);
	const activeCard = useMemo(
		() => (activeKey === undefined ? undefined : inbox.activeCards.find((card) => card.key === activeKey)),
		[activeKey, inbox.activeCards],
	);

	/** 设置页当前看的那台主机：归档页按它拉清单，主机条也按它显示 */
	const [settingsEndpoint, setSettingsEndpoint] = useState<string>(LOCAL_TARGET);
	const settingsHostOnline = hosts.hostStates.get(settingsEndpoint)?.link.status === "ready";

	const actions = useSessionActions({
		hosts,
		inbox,
		session,
		activeKey,
		activeCard,
		activeTarget,
		onActiveTargetChange,
		settingsEndpoint,
		settingsHostOnline,
		settingsOpen: shell.settingsOpen,
		archivedOpen: shell.settingsOpen && shell.settingsSection === "archived",
		searchOpen: shell.isSearchOpen,
		shortcuts: localInput.shortcuts,
	});
	const {
		settleCard: handleSettleCard,
		reopenItem: handleReopenItem,
		renameSessionFor,
		autoRenameSessionFor,
		deleteSessionFor,
		archiveSessionFor,
		pinSessionFor,
		revealSessionFolderFor,
		archived,
	} = actions;

	const handleSelectTarget = useCallback(
		(endpoint: string, file: string) => {
			if (endpoint !== LOCAL_TARGET && hosts.registry.get(endpoint) === undefined) {
				hosts.connectHost(endpoint);
			}
			if (endpoint === host.endpoint) {
				session.selectSession(file);
				return;
			}
			onActiveTargetChange({ endpoint, file });
		},
		[host.endpoint, hosts, onActiveTargetChange, session],
	);

	const targetSessionFile = activeTarget?.file ?? session.activeFile;
	const hasTargetSession = targetSessionFile !== undefined;
	const sessionView = hasTargetSession ? client.sessionView() : undefined;
	const chat: ChatView | undefined = hasTargetSession ? client.chatView() : undefined;
	const activity = chatActivity(sessionView);
	const sessionCwd: string | undefined = sessionView?.state.cwd;
	const loadState = useSessionLoadState({
		endpoint: host.endpoint,
		targetFile: targetSessionFile,
		loadedFile: client.current?.snapshot.file,
		hasSessionView: sessionView !== undefined,
		hostPhase: host.phase,
		hasError: session.sessionError !== undefined,
	});
	const canUseTerminal = terminals.canOpenAny || terminals.entries.length > 0;
	const canUseBrowser = bridge.embedBrowser === true;
	/** 旁路问答要继承本地条目树，只有已打开的 Pi 会话可用；欢迎屏与 ACP 会话下入口置灰 */
	const canUseSideQuestion = sessionView !== undefined && sessionView.state.agentId === PI_AGENT_ID;
	/** mac 的主修饰键写成 ⌘，其它平台是 Ctrl；启动清单与 `+` 菜单的提示共用这一份 */
	const isMac = bridge.platform === "darwin";
	const tabItems = useMemo(
		() =>
			workspaceTabItems(
				{
					canUseTerminal,
					canUseBrowser,
					canUseSideQuestion,
				},
				{
					files: t("panel.files"),
					changes: t("panel.changes"),
					gitGraph: t("panel.gitGraph"),
					terminal: t("panel.terminal"),
					browser: t("panel.browser"),
					sideQuestion: t("panel.sideQuestion"),
				},
				isMac,
				localInput.shortcuts,
			),
		[canUseBrowser, canUseSideQuestion, canUseTerminal, isMac, localInput.shortcuts, t],
	);
	/** 打开着的那一条在收起区时的样子：归档的会话装不进来，所以标题只查这两处 */
	const activeSettled = useMemo(
		() => (activeKey === undefined ? undefined : inbox.settledItems.find((item) => item.key === activeKey)),
		[activeKey, inbox.settledItems],
	);
	/**
	 * 主区顶带里的会话标题。
	 *
	 * 直接取侧栏那一份投影的结论：标题在 `buildInbox` 里已经按名字 / 首条消息 / 占位词算过一遍，
	 * 这里再按 client store 自己算一次就是两份投影，改一处忘一处时界面会一半新一半旧。
	 */
	const settingsRuntime = hosts.getRuntime(settingsEndpoint);
	const [defaultsRevision, setDefaultsRevision] = useState(0);
	const refreshDefaultsCallback = useCallback(() => {
		setDefaultsRevision((version) => version + 1);
	}, []);
	const settingsData = useSettingsData(settingsRuntime, refreshDefaultsCallback);
	// 自动化只管理本机：数据源固定接本机运行时，不随设置页主机下拉切换
	const automationsData = useAutomationsData(hosts.localRuntime);
	// 宿主插件同样固定接本机运行时
	const {
		data: pluginsData,
		plugins: hostPlugins,
		loaded: hostPluginsLoaded,
	} = usePluginsData(hosts.localRuntime, toast);
	// 插件变更（如安装/启停 ACP 后端插件）后同步刷新 Agent 列表与侧栏可见会话
	const agentIcons = useMemo<ReadonlyMap<string, string>>(() => {
		const map = new Map<string, string>();
		for (const agent of session.agents) {
			if (agent.icon !== undefined) {
				map.set(agent.id, agent.icon);
			}
		}
		return map;
	}, [session.agents]);
	useEffect(() => {
		const store = hosts.localRuntime.client.store;
		let revision = store.pluginRevisionCount;
		return store.subscribe(() => {
			if (store.pluginRevisionCount === revision) {
				return;
			}
			revision = store.pluginRevisionCount;
			void session.refreshAgents();
			void session.refreshSessions();
		});
	}, [hosts.localRuntime, session.refreshAgents, session.refreshSessions]);
	const settingsProjects = useRuntimeProjects(settingsRuntime);
	const mcpProjects = useMemo<readonly McpProjectChoice[]>(
		() =>
			settingsProjects.map((project) => ({
				path: project.path,
				name: resolveProjectDisplayName(project.path, settingsProjects) ?? project.path,
			})),
		[settingsProjects],
	);

	const hostNodeStatuses = useMemo(() => {
		const map = new Map<string, HostNodeState>();
		for (const [endpoint, state] of host.hostStates) {
			map.set(endpoint, {
				phase: state.sshAuthPrompt !== undefined ? "auth" : state.phase,
				isOnline: state.link.status === "ready",
				isReconnecting: state.link.status === "reconnecting",
				failure: state.failure === undefined ? undefined : formatHostFailure(state.failure, t),
				stage: state.phase === "connecting" ? formatHostStage(state.connectStage, t) : undefined,
				sshAuthPrompt:
					state.sshAuthPrompt === undefined
						? undefined
						: { host: state.sshAuthPrompt.host, isRetry: state.sshAuthPrompt.isRetry },
			});
		}
		return map as ReadonlyMap<string, HostNodeState>;
	}, [host.hostStates, t]);

	const targetHosts = useMemo(() => {
		const localReady = hosts.hostStates.get(LOCAL_TARGET)?.link.status === "ready";
		return [
			{
				endpoint: LOCAL_TARGET,
				label: t("app.localHost"),
				isOnline: localReady,
				state: hostNodeStatuses.get(LOCAL_TARGET),
			},
			...host.hostList.hosts.map((entry) => ({
				endpoint: entry.endpoint,
				label: entry.name,
				isOnline: hosts.hostStates.get(entry.endpoint)?.link.status === "ready",
				state: hostNodeStatuses.get(entry.endpoint),
			})),
		];
	}, [host.hostList.hosts, hostNodeStatuses, hosts.hostStates, t]);

	const handleDisconnectHost = useCallback(
		(endpoint: string) => {
			host.disconnectHost(endpoint);
			inbox.clearEndpointOffline(endpoint);
			if (activeTarget?.endpoint === endpoint) {
				onActiveTargetChange(undefined);
			}
		},
		[activeTarget?.endpoint, host, inbox, onActiveTargetChange],
	);

	const handleRemoveHost = useCallback(
		(id: string) => {
			const removedEndpoint = host.hostList.hosts.find((item) => item.id === id)?.endpoint;
			host.removeHost(id);
			if (removedEndpoint !== undefined) {
				inbox.clearEndpointOffline(removedEndpoint);
				if (activeTarget?.endpoint === removedEndpoint) {
					onActiveTargetChange(undefined);
				}
				if (settingsEndpoint === removedEndpoint) {
					setSettingsEndpoint(LOCAL_TARGET);
				}
			}
		},
		[activeTarget?.endpoint, host, inbox, onActiveTargetChange, settingsEndpoint],
	);

	const handleUpdateHost = useCallback(
		(id: string, name: string, address: string): string | undefined => {
			const previousEndpoint = host.hostList.hosts.find((item) => item.id === id)?.endpoint;
			const failure = host.updateHost(id, name, address);
			if (failure !== undefined) {
				return failure;
			}
			const nextEndpoint = normalizeEndpoint(address);
			if (previousEndpoint !== undefined && nextEndpoint !== undefined && previousEndpoint !== nextEndpoint) {
				inbox.clearEndpointOffline(previousEndpoint);
				if (activeTarget?.endpoint === previousEndpoint) {
					onActiveTargetChange(undefined);
				}
				if (settingsEndpoint === previousEndpoint) {
					setSettingsEndpoint(nextEndpoint);
				}
			}
			return undefined;
		},
		[activeTarget?.endpoint, host, inbox, onActiveTargetChange, settingsEndpoint],
	);

	const remoteAccess = useRemoteAccess({
		runtime: hosts.localRuntime,
		active: shell.settingsOpen && shell.settingsSection === "remoteServers",
	});

	const hostManagerProps = useMemo(
		() => ({
			localEndpoint: LOCAL_TARGET,
			localName: t("app.localHost"),
			hosts: host.hostList.hosts,
			statuses: hostNodeStatuses,
			onConnect: host.connectHost,
			onDisconnect: handleDisconnectHost,
			onReconnect: host.reconnectHost,
			onSubmitPassword: host.submitSshPasswordFor,
			onCancelAuth: host.cancelSshAuthFor,
			onAddHost: host.addHost,
			...(bridge.pairHost === undefined ? {} : { onPairHost: host.pairHost }),
			onUpdateHost: handleUpdateHost,
			onRemoveHost: handleRemoveHost,
			onRenameHost: host.renameHost,
			onToggleAutoConnect: host.setHostAutoConnect,
			...(remoteAccess === undefined ? {} : { remoteAccess }),
		}),
		[handleDisconnectHost, handleRemoveHost, handleUpdateHost, host, hostNodeStatuses, remoteAccess, t],
	);

	const [draftContexts, setDraftContexts] = useState<DraftContextStore>(() =>
		readDraftContextStore(appStorage),
	);
	const updateDraftContexts = useCallback((next: DraftContextStore) => {
		setDraftContexts(next);
		writeDraftContextStore(appStorage, next);
	}, []);
	const draftHostOptions = useMemo<readonly DraftHostOption[]>(() => {
		const phaseOf = (endpoint: string) => {
			const state = hosts.hostStates.get(endpoint);
			if (state === undefined) return "idle" as const;
			return state.sshAuthPrompt !== undefined ? ("auth" as const) : state.phase;
		};
		return [
			{ endpoint: LOCAL_TARGET, name: t("app.localHost"), isLocal: true, phase: phaseOf(LOCAL_TARGET) },
			...host.hostList.hosts.map((entry) => ({
				endpoint: entry.endpoint,
				name: entry.name,
				isLocal: false,
				phase: phaseOf(entry.endpoint),
			})),
		];
	}, [host.hostList.hosts, hosts.hostStates, t]);
	const draftHostLabel = useMemo(
		() =>
			draftEndpoint === LOCAL_TARGET
				? t("app.localHost")
				: (host.hostList.hosts.find((entry) => entry.endpoint === draftEndpoint)?.name ?? draftEndpoint),
		[draftEndpoint, host.hostList.hosts, t],
	);

	const capabilities = capabilitiesOf(sessionView?.state.capabilities);
	const mcpAttention = mcpAttentionServers(sessionView?.state.mcpServers ?? []);
	const mcpAttentionSummary = mcpAttentionKey(mcpAttention);
	const mcpAttentionScopeKey =
		mcpAttention.length === 0 ? "" : `${sessionView?.channel ?? ""}\0${mcpAttentionSummary}`;
	const lastNotifiedMcpKeyRef = useRef<string>("");
	useEffect(() => {
		if (mcpAttentionScopeKey.length === 0) {
			lastNotifiedMcpKeyRef.current = "";
			return;
		}
		if (lastNotifiedMcpKeyRef.current === mcpAttentionScopeKey) {
			return;
		}
		lastNotifiedMcpKeyRef.current = mcpAttentionScopeKey;
		const { level, message } = formatMcpAttentionToast(mcpAttention);
		const targetEndpoint = activeTarget?.endpoint ?? LOCAL_TARGET;
		toast.show({
			level,
			message,
			action: {
				label: t("panel.mcpSettings"),
				onClick: () => {
					setSettingsEndpoint(targetEndpoint);
					shell.setSettingsSection("mcp");
					shell.openSettings();
				},
			},
		});
	}, [activeTarget?.endpoint, mcpAttention, mcpAttentionScopeKey, shell, t, toast]);
	const providerAuth = host.catalog.auth;
	const draftCommand = parseCommand(composer.draft.trim());
	const isExtensionCommand =
		draftCommand !== undefined &&
		composer.commands.some((item) => item.source === "extension" && item.name === draftCommand.name);
	const isBlocked = isComposerBlocked({
		isOnline: host.isOnline,
		isViewer: host.host?.role === "viewer",
		activity,
		isDirectoryMissing: docs.isDirectoryMissing,
		sessionView,
		providerAuth,
		configStyle: capabilities.configStyle,
		isExtensionCommand,
	});
	const queued = sessionView?.state.queued ?? { steering: [], followUp: [] };
	const canFork =
		activity === "idle" &&
		sessionView?.state.maintenance === undefined &&
		sessionView?.state.initialization.kind === "ready" &&
		sessionView.state.extensionUi.prompts.length === 0;
	const [draftModel, setDraftModel] = useState<ModelInfo | undefined>(undefined);
	const [draftThinkingLevel, setDraftThinkingLevel] = useState<ThinkingLevel | undefined>(undefined);
	const [draftAcpState, setDraftAcpState] = useState<
		{ mode?: AcpModeState; configOptions: AcpConfigOption[] } | undefined
	>(undefined);
	useEffect(() => {
		if (host.phase !== "ready" || session.selectedAgentId !== PI_AGENT_ID) {
			return;
		}
		void defaultsRevision;
		let cancelled = false;
		void client
			.getAgentDefaults()
			.then((defaults) => {
				if (cancelled) {
					return;
				}
				const picked = pickDraftModel({ defaults, models: host.catalog.models });
				setDraftModel(picked.model);
				setDraftThinkingLevel(picked.thinkingLevel);
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, [client, defaultsRevision, host.catalog.models, host.phase, session.selectedAgentId]);

	useEffect(() => {
		if (host.phase !== "ready" || session.selectedAgentId === PI_AGENT_ID || sessionView !== undefined) {
			return;
		}
		let cancelled = false;
		setDraftAcpState(undefined);
		void client
			.getAcpDraftConfig({
				agentId: session.selectedAgentId,
				...(draftCwd === undefined ? {} : { cwd: draftCwd }),
			})
			.then((result) => {
				if (!cancelled) {
					setDraftAcpState(result);
				}
			})
			.catch(() => {
				if (!cancelled) {
					setDraftAcpState(undefined);
				}
			});
		return () => {
			cancelled = true;
		};
	}, [client, draftCwd, host.phase, session.selectedAgentId, sessionView]);

	const updateDraftAcpMode = useCallback((modeId: string) => {
		setDraftAcpState((current) =>
			current?.mode === undefined
				? current
				: { ...current, mode: { ...current.mode, currentModeId: modeId } },
		);
	}, []);

	const updateDraftAcpConfigOption = useCallback(
		(configId: string, value: string) => {
			setDraftAcpState((current) =>
				current === undefined
					? current
					: {
							...current,
							configOptions: current.configOptions.map((opt) =>
								opt.id === configId ? { ...opt, currentValue: value } : opt,
							),
						},
			);
			if (host.phase !== "ready" || session.selectedAgentId === PI_AGENT_ID) {
				return;
			}
			void client
				.getAcpDraftConfig({
					agentId: session.selectedAgentId,
					...(draftCwd === undefined ? {} : { cwd: draftCwd }),
					configId,
					configValue: value,
				})
				.then((result) => {
					setDraftAcpState((current) => ({
						mode: current?.mode ?? result.mode,
						configOptions: result.configOptions,
					}));
				})
				.catch(() => undefined);
		},
		[client, draftCwd, host.phase, session.selectedAgentId],
	);
	const lastSessionErrorRef = useRef<typeof session.sessionError>(undefined);
	useEffect(() => {
		if (session.sessionError === undefined) {
			lastSessionErrorRef.current = undefined;
			return;
		}
		if (lastSessionErrorRef.current === session.sessionError) {
			return;
		}
		lastSessionErrorRef.current = session.sessionError;
		const { message, retry } = session.sessionError;
		toast.show({
			level: "error",
			message,
			action: {
				label: t("common.retry"),
				onClick: retry,
			},
		});
		// 错误已转交 Toast 队列，清空本地状态，避免重渲染残留或压住后续同类提示
		session.setSessionError(undefined);
	}, [session, t, toast]);

	const isBottomTerminal = localTerminal.placement === "bottom";
	/**
	 * 打开工作区的一件工具（启动清单、`+` 菜单与标签栏三处共用）。
	 *
	 * 终端设为「主栏底部」时，点「终端」直接展开或收起全局底部抽屉；否则切到右栏终端标签页。
	 * 终端页进入后若全局终端池为空，由 `HostWorkspace` 的 `syncAutoOpen` 按当前主机自动拉起。
	 */
	const selectWorkspaceTab = useCallback(
		(id: WorkspaceTabId): void => {
			if (id === "terminal" && isBottomTerminal) {
				onToggleBottomTerminal();
				return;
			}
			shell.setPanelTab(id);
		},
		[isBottomTerminal, onToggleBottomTerminal, shell],
	);

	/**
	 * 点输入区里的 `@文件` 胶囊：打开右栏的文件页并把它打开。
	 *
	 * 只是看文件，不碰草稿——用户多半是照着引用核对一眼，回来还要接着写。右栏收起或没开
	 * 文件页时 `setPanelTab` 会顺手把它们打开。
	 */
	const openMentionFile = useCallback(
		(filePath: string): void => {
			if (sessionCwd === undefined) {
				return;
			}
			selectWorkspaceTab("files");
			const target = resolveMentionOpenTarget(sessionCwd, filePath);
			void docs.openFile(target.cwd, target.path);
		},
		[docs, selectWorkspaceTab, sessionCwd],
	);

	/**
	 * 关掉右栏的一个标签。
	 *
	 * 终端已升级为全局多主机终端池：关掉外层工作区标签只切走或收起面板，不杀后台进程；
	 * 终止单个终端由内层终端标签栏自己的 `×` 触发。
	 */
	const serverSideSessionId = sessionView?.state.sideSessionId;
	const closeSideQuestionOnServer = useCallback(() => {
		shell.closePanelTab("side-question");
	}, [shell]);
	const closeWorkspaceTab = useCallback(
		(id: WorkspaceTabId): void => {
			if (id === "side-question") {
				void runtime.sideSessions.destroy(openedSessionId, serverSideSessionId);
			}
			shell.closePanelTab(id);
		},
		[openedSessionId, runtime.sideSessions, serverSideSessionId, shell],
	);

	/** 本次会话里是否手动切过引导页主机（切过之后项目一律从「无项目」开始） */
	const draftHostSwitched = useRef(false);

	const handleSelectDraftHost = useCallback(
		(endpoint: string) => {
			if (endpoint !== LOCAL_TARGET) {
				hosts.connectHost(endpoint);
			}
			// 点的就是当前主机：只当重连，不动项目选择
			if (endpoint === draftEndpoint) {
				return;
			}
			draftHostSwitched.current = true;
			// 主机与项目目录成对切换：切主机原子性清零目录，不把上一台主机的路径带过去
			onDraftTargetChange((current) => switchDraftHost(current, endpoint));
		},
		[draftEndpoint, hosts, onDraftTargetChange],
	);

	const handleSelectDraftCwd = useCallback(
		(cwd: string | undefined) => {
			const next = setDraftProject(draftTarget, cwd);
			onDraftTargetChange(next);
			updateDraftContexts(updateEndpointDraftMemory(draftContexts, draftEndpoint, { cwd: next.cwd }));
		},
		[draftContexts, draftEndpoint, draftTarget, onDraftTargetChange, updateDraftContexts],
	);

	/** 现场选一个目录当落点：登记进主机项目表并选定为当前落点 */
	const pickDraftFolder = useCallback(() => {
		void bridge
			.pickDirectory()
			.then(async (picked) => {
				if (picked === undefined) {
					return;
				}
				try {
					const saved = await session.addProject(picked);
					handleSelectDraftCwd(saved.path);
				} catch (error) {
					toast.show({
						level: "error",
						message: error instanceof Error ? error.message : String(error),
					});
				}
			})
			.catch(() => undefined);
	}, [handleSelectDraftCwd, session, toast]);

	const handleAddProjectPath = useCallback(
		async (path: string) => {
			const saved = await session.addProject(path);
			handleSelectDraftCwd(saved.path);
		},
		[handleSelectDraftCwd, session],
	);

	const handleRemoveProject = useCallback(
		async (path: string) => {
			await session.removeProject(path);
			if (draftCwd !== undefined && samePath(draftCwd, path)) {
				handleSelectDraftCwd(undefined);
			}
		},
		[draftCwd, handleSelectDraftCwd, session],
	);

	const [draftBranches, setDraftBranches] = useState<GitBranchesResult | undefined>(undefined);
	const [worktreeIntent, setWorktreeIntent] = useState<DraftWorktreeIntent>({ kind: "local" });
	const [worktreeBusy, setWorktreeBusy] = useState(false);

	// 切换草稿目录或主机时清空上个项目的 worktree 选择意图，避免跨仓误用
	useEffect(() => {
		void draftCwd;
		void draftEndpoint;
		setWorktreeIntent({ kind: "local" });
	}, [draftCwd, draftEndpoint]);

	const loadDraftBranches = session.gitBranches;
	const knownWorktrees = session.worktrees;
	// 停留在引导页时按当前项目拉取本地分支与工作区 dirty 状态
	useEffect(() => {
		if (
			sessionView !== undefined ||
			host.phase !== "ready" ||
			draftCwd === undefined ||
			draftCwd.length === 0
		) {
			setDraftBranches(undefined);
			return;
		}
		let cancelled = false;
		void knownWorktrees;
		void loadDraftBranches(draftCwd)
			.then((branches) => {
				if (!cancelled) {
					setDraftBranches(branches);
				}
			})
			.catch(() => {
				if (!cancelled) {
					setDraftBranches(undefined);
				}
			});
		return () => {
			cancelled = true;
		};
	}, [draftCwd, host.phase, knownWorktrees, loadDraftBranches, sessionView]);

	const draftRunningPaths = useMemo(() => {
		const running = new Set<string>();
		for (const [path, status] of session.statuses) {
			if (status.activity !== "idle") {
				running.add(path);
			}
		}
		return running;
	}, [session.statuses]);
	const hostSessions = client.store.sessionList();
	const draftWorktrees = useMemo(
		() => deriveDraftWorktreeOptions(session.worktrees, draftCwd, hostSessions, draftRunningPaths),
		[draftCwd, draftRunningPaths, hostSessions, session.worktrees],
	);
	const effectiveWorktreeIntent = useMemo(
		() => resolveEffectiveWorktreeIntent(worktreeIntent, draftBranches, draftWorktrees),
		[draftBranches, draftWorktrees, worktreeIntent],
	);

	const refreshDraftBranches = useCallback(async (): Promise<GitBranchesResult | undefined> => {
		if (draftCwd === undefined || draftCwd.length === 0) {
			return undefined;
		}
		try {
			const next = await loadDraftBranches(draftCwd);
			setDraftBranches(next);
			return next;
		} catch {
			return undefined;
		}
	}, [draftCwd, loadDraftBranches]);

	const checkoutDraftBranch = session.gitCheckout;
	const handleCheckoutDraftBranch = useCallback(
		async (branch: string): Promise<void> => {
			if (draftCwd === undefined) {
				return;
			}
			setWorktreeBusy(true);
			try {
				await checkoutDraftBranch(draftCwd, branch);
				const next = await loadDraftBranches(draftCwd);
				setDraftBranches(next);
			} finally {
				setWorktreeBusy(false);
			}
		},
		[checkoutDraftBranch, draftCwd, loadDraftBranches],
	);

	const removeDraftWorktree = session.removeWorktree;
	const handleRemoveDraftWorktree = useCallback(
		async (path: string, removeOptions?: { force?: boolean }): Promise<void> => {
			setWorktreeBusy(true);
			try {
				await removeDraftWorktree(path, removeOptions?.force === true);
			} finally {
				setWorktreeBusy(false);
			}
		},
		[removeDraftWorktree],
	);

	/** 已经回填过引导页项目的主机：只在该主机上做一次，不复写用户之后的选择 */
	const refilledDraftEndpoint = useRef<string | undefined>(undefined);
	/**
	 * 进入引导页时把该主机记住的项目目录回填到 Project 选择器上。
	 *
	 * 逐字段匹配：目录已不在清单里时保持「无项目」，不把选择器带到一个不存在的值上。项目只在
	 * 没手动切过主机时回填：切过主机之后停在「无项目」，不把另一台主机的记忆带进来。
	 */
	useEffect(() => {
		if (sessionView !== undefined || host.phase !== "ready") {
			return;
		}
		if (refilledDraftEndpoint.current === draftEndpoint) {
			return;
		}
		const memory = draftContexts.byEndpoint[draftEndpoint];
		if (memory === undefined) {
			return;
		}
		const projectsReady = session.projectsLoaded || session.directories.length > 0;
		// 项目清单是连接就绪后异步取回的，缺它会把目录误判成「匹配不上」
		if (memory.cwd !== undefined && !projectsReady) {
			return;
		}
		refilledDraftEndpoint.current = draftEndpoint;
		// 未接入项目表的主机仍兼容把暂未建会话的记忆目录留作候选；已接入项目表的以持久化表为准
		const target = matchDraftContext(memory, {
			cwds:
				session.projectsLoaded || memory.cwd === undefined
					? session.directories
					: [...session.directories, memory.cwd],
		});
		// 项目只在没切过主机时按记忆回填；切过主机后停在「无项目」，等用户自己选
		if (!draftHostSwitched.current && target.cwd !== undefined && target.cwd !== draftCwd) {
			onDraftTargetChange((current) => setDraftProject(current, target.cwd));
		}
	}, [
		draftContexts.byEndpoint,
		draftCwd,
		draftEndpoint,
		host.phase,
		onDraftTargetChange,
		session.directories,
		session.projectsLoaded,
		sessionView,
	]);

	const isRemoteActive = activeTarget !== undefined && activeTarget.endpoint !== LOCAL_TARGET;
	const hasRemoteHost = host.hostList.hosts.some(
		(entry) => hosts.hostStates.get(entry.endpoint)?.link.status === "ready",
	);
	const activeHostLabel = useMemo(() => {
		if (activeTarget === undefined || activeTarget.endpoint === LOCAL_TARGET) {
			return t("app.localHost");
		}
		return (
			host.hostList.hosts.find((entry) => entry.endpoint === activeTarget.endpoint)?.name ??
			activeTarget.endpoint
		);
	}, [activeTarget, host.hostList.hosts, t]);
	const activeSessionProjectCwd =
		sessionView === undefined
			? undefined
			: ((sessionCwd === undefined
					? undefined
					: session.worktrees.find((wt) => samePath(wt.path, sessionCwd))?.projectPath) ??
				client.store.sessionList().find((entry) => entry.summary.path === sessionView.state.file)?.summary
					.projectPath ??
				sessionCwd);
	const chromeView = resolveChromeView({
		mainView: shell.mainView,
		...(activeKey === undefined
			? {}
			: {
					activeSession: {
						key: activeKey,
						title: activeCard?.title ?? activeSettled?.title,
						projectLabel: resolveProjectDisplayName(activeSessionProjectCwd, session.projects),
					},
				}),
	});
	// 仅桌面端本地主机允许选本地文件与把拖入的 OS 文件转为路径引用；远程会话与 Web 端统一关闭
	const activeLocalCwd = sessionView === undefined ? draftCwd : sessionCwd;
	const isLocalComposerTarget = sessionView === undefined ? draftEndpoint === LOCAL_TARGET : runtime.isLocal;
	const canAddFiles = isLocalComposerTarget && bridge.pickFiles !== undefined;
	const handlePickFiles = useCallback(async (): Promise<readonly string[]> => {
		if (!canAddFiles || bridge.pickFiles === undefined) {
			return [];
		}
		const paths = await bridge.pickFiles(activeLocalCwd).catch(() => []);
		return paths.map((item) => resolveComposerFilePath(item, activeLocalCwd));
	}, [activeLocalCwd, canAddFiles]);
	const resolveDroppedFilePaths = useMemo(
		() =>
			isLocalComposerTarget && bridge.getPathForFile !== undefined
				? (files: readonly File[]): readonly string[] =>
						files
							.map((file) => bridge.getPathForFile?.(file) ?? "")
							.filter((item) => item.length > 0)
							.map((item) => resolveComposerFilePath(item, activeLocalCwd))
				: undefined,
		[activeLocalCwd, isLocalComposerTarget],
	);
	const activeHostFailure =
		activeTarget === undefined ? undefined : host.hostStates.get(activeTarget.endpoint)?.failure;
	const offlineTargetKey =
		isRemoteActive && !host.isOnline && activeTarget !== undefined
			? `${activeTarget.endpoint}\0${activeHostFailure?.code ?? ""}\0${activeHostFailure?.message ?? ""}`
			: "";
	const lastOfflineTargetKeyRef = useRef<string>("");
	useEffect(() => {
		if (offlineTargetKey.length === 0 || activeTarget === undefined) {
			lastOfflineTargetKeyRef.current = "";
			return;
		}
		if (lastOfflineTargetKeyRef.current === offlineTargetKey) {
			return;
		}
		lastOfflineTargetKeyRef.current = offlineTargetKey;
		const endpoint = activeTarget.endpoint;
		toast.show({
			level: "error",
			...(activeHostFailure === undefined
				? { message: activeHostLabel }
				: { title: activeHostLabel, message: formatHostFailure(activeHostFailure, t) }),
			...(activeHostFailure?.code === "incompatible_protocol"
				? {}
				: {
						action: {
							label: t("common.retry"),
							onClick: () => hosts.reconnectHost(endpoint),
						},
					}),
		});
	}, [activeHostFailure, activeHostLabel, activeTarget, hosts, offlineTargetKey, t, toast]);

	const directoryMissingKey =
		sessionView !== undefined && docs.isDirectoryMissing && sessionCwd !== undefined
			? `${sessionView.channel}\0${sessionCwd}`
			: "";
	const lastDirectoryMissingKeyRef = useRef<string>("");
	useEffect(() => {
		if (directoryMissingKey.length === 0 || sessionCwd === undefined) {
			lastDirectoryMissingKeyRef.current = "";
			return;
		}
		if (lastDirectoryMissingKeyRef.current === directoryMissingKey) {
			return;
		}
		lastDirectoryMissingKeyRef.current = directoryMissingKey;
		toast.show({
			level: "warning",
			message: t("panel.directoryMissing", { path: sessionCwd }),
		});
	}, [directoryMissingKey, sessionCwd, t, toast]);

	/** 主区的内容：非对话整页视图占满主栏；否则目标会话装载中只铺纯背景，无目标会话渲染新建引导页，就绪后渲染对话 */
	const mainContent =
		chromeView.page !== "chat" ? (
			<NonChatMainView
				page={chromeView.page}
				activePluginPage={chromeView.activePluginPage}
				automationsData={automationsData}
				pluginsData={pluginsData}
				initialPlugins={hostPluginsLoaded ? hostPlugins : undefined}
				canManage={hosts.localRuntime.getSnapshot().handshake?.canManage === true}
				onOpenPluginPage={shell.openPluginPage}
				onOpenSession={(file: string) => {
					shell.closeMainView();
					session.selectSession(file);
				}}
			/>
		) : loadState.isLoading ? (
			<div className="empty-wrap" />
		) : sessionView === undefined ? (
			<div className="empty-wrap">
				<NewSessionView
					hostName={draftHostLabel}
					hosts={draftHostOptions}
					selectedHostEndpoint={draftEndpoint}
					onSelectHost={handleSelectDraftHost}
					cwd={draftCwd}
					projects={session.projects}
					directories={session.directories}
					agents={session.agents}
					selectedAgentId={session.selectedAgentId}
					onSelectCwd={handleSelectDraftCwd}
					onSelectAgent={session.selectAgent}
					canCreate={host.phase === "ready"}
					value={composer.draft}
					mentions={composer.draftMentions}
					onChange={composer.updateDraft}
					onDraftChange={composer.updateDraftContent}
					onEnsureInlineFileRef={composer.ensureInlineFileRef}
					onSend={async (text, mentions): Promise<boolean> => {
						updateDraftContexts(updateEndpointDraftMemory(draftContexts, draftEndpoint, { cwd: draftCwd }));
						const draftKeyBeforeCreate = composer.draftKey;
						const refs = composer.peekPendingRefs(mentions);
						const images = await composer.encodePendingImages(composer.pendingImages);
						const target = resolveSessionTargetFromIntent(draftCwd, effectiveWorktreeIntent);
						const acpConfig =
							session.selectedAgentId !== PI_AGENT_ID && draftAcpState !== undefined
								? Object.fromEntries(draftAcpState.configOptions.map((opt) => [opt.id, opt.currentValue]))
								: undefined;
						const created = await session.createSession(target.cwd ?? "", text, {
							...(session.selectedAgentId === PI_AGENT_ID && draftModel !== undefined
								? { model: { provider: draftModel.provider, id: draftModel.id } }
								: {}),
							...(session.selectedAgentId === PI_AGENT_ID && draftThinkingLevel !== undefined
								? { thinkingLevel: draftThinkingLevel }
								: {}),
							...(session.selectedAgentId !== PI_AGENT_ID && draftAcpState?.mode !== undefined
								? { acpModeId: draftAcpState.mode.currentModeId }
								: {}),
							...(acpConfig !== undefined && Object.keys(acpConfig).length > 0 ? { acpConfig } : {}),
							...(images.length === 0 ? {} : { images }),
							...(refs.length === 0 ? {} : { refs }),
							...(mentions === undefined || mentions.length === 0 ? {} : { mentions }),
							...(target.worktreeBaseRef !== undefined ? { worktreeBaseRef: target.worktreeBaseRef } : {}),
						});
						if (!created) {
							return false;
						}
						composer.forgetDraft(draftKeyBeforeCreate);
						setWorktreeIntent({ kind: "local" });
						return true;
					}}
					gitBranches={draftBranches}
					worktrees={draftWorktrees}
					worktreeIntent={effectiveWorktreeIntent}
					worktreeBusy={worktreeBusy}
					onCheckoutBranch={handleCheckoutDraftBranch}
					onRefreshBranches={refreshDraftBranches}
					onChangeWorktreeIntent={setWorktreeIntent}
					onRemoveWorktree={handleRemoveDraftWorktree}
					refs={composer.pendingRefs}
					onRemoveRef={composer.removeRef}
					onPickFolder={pickDraftFolder}
					onAddProjectPath={handleAddProjectPath}
					onRemoveProject={handleRemoveProject}
					shiftEnterToSend={localInput.sendKey === "shiftEnter"}
					capabilities={session.selectedAgentId === PI_AGENT_ID ? undefined : ACP_DRAFT_CAPABILITIES}
					acpMode={session.selectedAgentId === PI_AGENT_ID ? undefined : draftAcpState?.mode}
					acpConfigOptions={
						session.selectedAgentId === PI_AGENT_ID ? undefined : draftAcpState?.configOptions
					}
					onAcpModeChange={updateDraftAcpMode}
					onAcpConfigOptionChange={updateDraftAcpConfigOption}
					model={session.selectedAgentId === PI_AGENT_ID ? draftModel : undefined}
					models={session.selectedAgentId === PI_AGENT_ID ? host.catalog.models : undefined}
					thinkingLevel={session.selectedAgentId === PI_AGENT_ID ? draftThinkingLevel : undefined}
					thinkingLevels={session.selectedAgentId === PI_AGENT_ID ? draftModel?.thinkingLevels : undefined}
					providerAuth={session.selectedAgentId === PI_AGENT_ID ? host.catalog.auth : undefined}
					onModelChange={setDraftModel}
					onThinkingLevelChange={setDraftThinkingLevel}
					attachments={composer.pendingImages.map((item) => ({
						id: item.id,
						name: item.name,
						previewUrl: item.previewUrl,
					}))}
					onPickImages={composer.pickImages}
					onPickFiles={handlePickFiles}
					resolveDroppedFilePaths={resolveDroppedFilePaths}
					onAddFileRef={(path) => composer.addRef({ kind: "file", path })}
					onAddImages={composer.addImages}
					canAddImages={draftModel?.input.includes("image") ?? true}
					canAddFiles={canAddFiles}
					onRemoveAttachment={composer.removeImage}
					attachmentNotice={composer.imageNotice}
					onDismissAttachmentNotice={composer.dismissImageNotice}
					mentionFiles={draftCwd === undefined ? EMPTY_MENTION_FILES : mentionFiles}
					onRefreshMentionFiles={onRefreshMentionFiles}
					onListMentionDirectory={draftCwd === undefined ? undefined : onListMentionDirectory}
				/>
			</div>
		) : (
			<ChatArea
				host={host}
				session={session}
				composer={composer}
				transcript={transcript}
				sessionView={sessionView}
				chat={chat}
				openedSessionId={openedSessionId}
				activity={activity}
				sessionCwd={sessionCwd}
				canFork={canFork}
				isBlocked={isBlocked}
				queued={queued}
				copyText={copyText}
				composerInput={composerInput}
				mentionFiles={mentionFiles}
				onRefreshMentionFiles={onRefreshMentionFiles}
				onListMentionDirectory={onListMentionDirectory}
				onOpenMentionFile={openMentionFile}
				localInput={localInput}
				canAddFiles={canAddFiles}
				onPickFiles={handlePickFiles}
				resolveDroppedFilePaths={resolveDroppedFilePaths}
			/>
		);

	/* 右栏占着列时，它的控件在顶带右格里；否则顶带中格右端只留一个入口。浏览器、全局终端与旁路问答在无项目时也可用 */
	const hasWorkspaceCwd = sessionCwd !== undefined || draftCwd !== undefined;
	const hasSessionWorkspace = sessionCwd !== undefined && !docs.isDirectoryMissing;
	const hasBrowserTab = canUseBrowser && shell.panel.openTabs.includes("browser");
	const hasTerminalTab = !isBottomTerminal && canUseTerminal && shell.panel.openTabs.includes("terminal");
	const hasSideQuestionTab = canUseSideQuestion && shell.panel.openTabs.includes("side-question");
	const hasWorkspaceTab = hasWorkspaceCwd || hasBrowserTab || hasTerminalTab || hasSideQuestionTab;
	const hasPanelColumn = !loadState.isLoading && shell.panelVisible && hasWorkspaceTab;
	const panelTabItems = useMemo(
		() => (isBottomTerminal ? tabItems.filter((item) => item.id !== "terminal") : tabItems),
		[isBottomTerminal, tabItems],
	);
	const showBottomTerminal = isBottomTerminal && bottomTerminalOpen;
	const bottomTermPresence = useOverlayPresence(showBottomTerminal, "--dur-structural");
	const isBottomTermMaximized = showBottomTerminal && bottomTerminalMaximized;
	const mainClassName = [
		"main",
		bottomTermPresence.mounted ? "has-bottom-term" : undefined,
		isBottomTermMaximized ? "is-bottom-term-maximized" : undefined,
	]
		.filter((item) => item !== undefined)
		.join(" ");
	const overviewItems = useMemo(
		() =>
			hasSessionWorkspace
				? tabItems
				: tabItems.map((item) =>
						item.id === "files" || item.id === "changes" || item.id === "git-graph"
							? { ...item, disabled: true }
							: item,
					),
		[hasSessionWorkspace, tabItems],
	);
	const reviewStats = useMemo(
		() => (hasSessionWorkspace ? deriveReviewOverviewStats(docs.changes.status) : undefined),
		[docs.changes.status, hasSessionWorkspace],
	);
	const refreshOverviewChanges = useCallback(() => {
		if (hasSessionWorkspace) {
			void docs.refreshChanges({ force: true });
		}
	}, [docs, hasSessionWorkspace]);
	const settingsOpen = shell.settingsOpen;
	const settingsMounted = useModalPresence(settingsOpen);
	const shellRef = useRef<HTMLDivElement | null>(null);
	const panelPresence = usePanelPresence(hasPanelColumn, shellRef, loadState.panelContextKey);
	const panelChromeClass = ["chrome-slot", "is-panel", hasPanelColumn ? "is-open" : undefined]
		.filter((item) => item !== undefined)
		.join(" ");
	const panelChromeStyle = { "--panel-box-width": `${shell.panelEffectiveWidth}px` } as CSSProperties;

	return (
		<CodeThemeProvider value={shell.codeTheme}>
			<AppFrame
				sidebarWidth={`${shell.sidebarEffectiveWidth}px`}
				// 列轨道用实占宽：偏好宽可能比「给正文留够地方」之后剩下的宽度更宽
				panelWidth={`${shell.panelEffectiveWidth}px`}
				sidebarVisible={shell.sidebarVisible}
				panelVisible={hasPanelColumn}
				panelExpanded={shell.isPanelExpanded}
				chrome={
					<>
						<div
							className={shell.isSidebarOpen ? "chrome-slot is-sidebar is-open" : "chrome-slot is-sidebar"}
						>
							<SidebarHeader
								isSearchOpen={shell.isSearchOpen}
								onToggleSearch={() => shell.setSearchOpen(!shell.isSearchOpen)}
							/>
						</div>
						<div className="chrome-slot is-main">
							{chromeView.title === undefined ? null : (
								<>
									{chromeView.projectLabel === undefined ? null : (
										<>
											<span className="chrome-project">{chromeView.projectLabel}</span>
											<span className="chrome-crumb-sep">/</span>
										</>
									)}
									<span className="chrome-title">{chromeView.title}</span>
								</>
							)}
							<span className="chrome-spacer" />
							{overviewItems.some((item) => item.disabled !== true) ? (
								<WorkspaceOverviewButton
									items={overviewItems}
									isPanelOpen={shell.panelVisible}
									activeTab={shell.panel.activeTab}
									reviewStats={reviewStats}
									canTogglePanel={hasWorkspaceTab}
									onOpenTab={selectWorkspaceTab}
									onOpenOverview={hasSessionWorkspace ? refreshOverviewChanges : undefined}
									onRefreshReview={hasSessionWorkspace ? refreshOverviewChanges : undefined}
									onTogglePanel={shell.togglePanel}
								/>
							) : null}
						</div>
						{panelPresence.mounted ? (
							<div className={panelChromeClass} style={panelChromeStyle}>
								<div className="chrome-slot-row">
									<WorkspacePanelControls
										shell={shell}
										items={panelTabItems}
										onSelectTab={selectWorkspaceTab}
										onCloseTab={closeWorkspaceTab}
										controlsId="workspace-panel"
										showExpand={!shell.isNarrow}
									/>
								</div>
							</div>
						) : null}
						{/* 左右栏开关各自固定在顶带两端（置于 slot 之后以防兄弟拖窗层截获命中），仅形变内部竖线 */}
						<div className="chrome-brand">
							<span className="sb-title">Facet</span>
							<SidebarToggle isOpen={shell.sidebarVisible} onToggle={shell.toggleSidebar} />
						</div>
						{hasWorkspaceTab ? (
							<PanelToggle isOpen={shell.panelVisible} onToggle={shell.togglePanel} />
						) : null}
					</>
				}
			>
				<div className="shell" ref={shellRef}>
					<SessionSidebar
						activeCards={inbox.activeCards}
						settledItems={inbox.settledItems}
						activeKey={chromeView.activeSessionKey}
						onSelectTarget={(endpoint, file) => {
							shell.closeMainView();
							handleSelectTarget(endpoint, file);
						}}
						onSettle={handleSettleCard}
						onReopen={handleReopenItem}
						onStartNew={() => {
							shell.closeMainView();
							session.resetActive();
							onActiveTargetChange(undefined);
						}}
						canCreate={host.phase === "ready" || hosts.localRuntime.getSnapshot().phase === "ready"}
						onOpenSearch={() => shell.setSearchOpen(true)}
						width={shell.sidebarEffectiveWidth}
						onWidthChange={shell.updateSidebarWidth}
						settledHeight={shell.settledHeight}
						onSettledHeightChange={shell.updateSettledHeight}
						maxWidth={shell.sidebarMaxWidth}
						onDraggingChange={shell.setPaneResizing}
						// 缩到最小宽一半以内松手就收起侧栏，与点收起按钮同一条路
						onDragCollapse={shell.toggleSidebar}
						onRevealSessionFolder={revealSessionFolderFor}
						onRenameSession={renameSessionFor}
						onAutoRenameSession={autoRenameSessionFor}
						onDeleteSession={deleteSessionFor}
						onArchiveSession={archiveSessionFor}
						onPinSession={pinSessionFor}
						onOpenSettings={shell.openSettings}
						isSettingsOpen={shell.settingsOpen}
						onOpenAutomations={shell.openAutomations}
						isAutomationsOpen={chromeView.page === "automations"}
						onOpenPlugins={shell.openPlugins}
						isPluginsOpen={chromeView.page === "plugins"}
						plugins={hostPlugins}
						agentIcons={agentIcons}
						activePluginPage={chromeView.activePluginPage}
						onOpenPluginPage={shell.openPluginPage}
						hasRemoteHost={hasRemoteHost}
					/>

					{/* 主列：默认单岛占满；底部终端挂载期间拆为上下两块独立圆角岛，全局终端不按项目隔离 */}
					<main className={mainClassName}>
						<div className="main-primary">
							<LoadingBar active={loadState.showLoadingBar} delayMs={0} />
							{mainContent}
						</div>
						{bottomTermPresence.mounted ? (
							<section
								className="bottom-term-drawer"
								data-closing={bottomTermPresence.closing ? "true" : undefined}
								aria-label={t("terminal.panel")}
								style={{ "--bottom-term-height": `${bottomTerminalHeight}px` } as CSSProperties}
							>
								{isBottomTermMaximized ? null : (
									<BottomTerminalSash
										height={bottomTerminalHeight}
										onHeightChange={onBottomTerminalHeightChange}
										onDragCollapse={onCloseBottomTerminal}
										label={t("terminal.resize")}
									/>
								)}
								<div className="bottom-term-body">
									<TerminalTab
										terminals={terminals}
										onCreateTerminal={onCreateTerminal}
										isActive={showBottomTerminal}
										title={t("panel.terminal")}
										onDismiss={onCloseBottomTerminal}
										isMaximized={isBottomTermMaximized}
										onToggleMaximize={onToggleBottomTerminalMaximized}
										copyText={copyText}
										onQuoteSelection={onQuoteSelection}
									/>
								</div>
							</section>
						) : null}
					</main>

					{panelPresence.mounted ? (
						<RightPanel
							/*
							 * 始终把实占宽传给右栏作为 `--panel-box-width`，只通过 `onWidthChange` 开关分隔条；
							 * 展开/还原过渡时右侧栏据此在固定位置与整行宽之间平滑伸缩覆盖主栏。
							 */
							width={shell.panelEffectiveWidth}
							onWidthChange={shell.isPanelExpanded ? undefined : (width) => shell.updatePanel({ width })}
							maxWidth={shell.panelMaxWidth}
							onDraggingChange={(dragging) => shell.setPaneResizing(dragging)}
							// 缩到最小宽一半以内松手就收起右栏，已打开的标签不动
							onDragCollapse={shell.togglePanel}
							bodyClassName="is-workspace"
						>
							<WorkspaceBody
								openTabs={shell.panel.openTabs}
								activeTab={shell.panel.activeTab}
								items={panelTabItems}
								onOpenTab={selectWorkspaceTab}
								docs={docs}
								terminals={terminals}
								onCreateTerminal={onCreateTerminal}
								sessionCwd={sessionCwd}
								storage={workspaceStorage}
								canWriteGit={host.host?.role !== "viewer"}
								copyText={copyText}
								onQuoteSelection={onQuoteSelection}
								onQuoteFile={onQuoteFile}
								onAddFileComment={onAddFileComment}
								sideQuestion={
									canUseSideQuestion ? (
										<SideQuestionTab
											host={host}
											openedSessionId={openedSessionId}
											serverSideSessionId={serverSideSessionId}
											sessionCwd={sessionCwd}
											canUseSideQuestion={canUseSideQuestion}
											onServerClosed={closeSideQuestionOnServer}
											copyText={copyText}
											mentionFiles={mentionFiles}
											onRefreshMentionFiles={onRefreshMentionFiles}
											onListMentionDirectory={onListMentionDirectory}
											onOpenMentionFile={openMentionFile}
											localInput={localInput}
											canAddFiles={canAddFiles}
											onPickFiles={handlePickFiles}
											resolveDroppedFilePaths={resolveDroppedFilePaths}
											onRegisterSideQuote={onRegisterSideQuote}
										/>
									) : undefined
								}
							/>
						</RightPanel>
					) : null}

					<SessionSearch
						isOpen={shell.isSearchOpen}
						activeCards={inbox.activeCards}
						settledItems={inbox.settledItems}
						activeKey={activeKey}
						onClose={() => shell.setSearchOpen(false)}
						onSelectTarget={handleSelectTarget}
					/>

					{settingsMounted ? (
						<SettingsPage
							open={settingsOpen}
							section={shell.settingsSection}
							onSectionChange={shell.setSettingsSection}
							onClose={shell.closeSettings}
							data={settingsData}
							automationSettings={
								automationsData.loadSettings !== undefined && automationsData.saveSettings !== undefined
									? { load: automationsData.loadSettings, save: automationsData.saveSettings }
									: undefined
							}
							onSettingsApplied={(next) => settingsRuntime.applySettings(next)}
							onAppearancePreview={(appearance) => {
								applyAppearance(appearance);
							}}
							about={{
								appVersion: bridge.appVersion,
								runtime: `Electron ${bridge.platform}`,
								endpoint: settingsEndpoint,
							}}
							targetHosts={targetHosts}
							selectedHostEndpoint={settingsEndpoint}
							onSelectTargetHost={setSettingsEndpoint}
							onConnectTargetHost={(endpoint) => hosts.connectHost(endpoint)}
							hostManager={hostManagerProps}
							uiScale={bridge.platform === "web" ? undefined : shell.uiScale}
							onUiScaleChange={bridge.platform === "web" ? undefined : shell.changeUiScale}
							languageSetting={languageSetting}
							onLanguageChange={onLanguageChange}
							loadSystemFonts={loadInstalledSystemFonts}
							localAppearance={localAppearance}
							onLocalAppearanceChange={onLocalAppearanceChange}
							localInput={localInput}
							onLocalInputChange={onLocalInputChange}
							localNotifications={localNotifications}
							onLocalNotificationsChange={onLocalNotificationsChange}
							localTerminal={localTerminal}
							onLocalTerminalChange={onLocalTerminalChange}
							// 浏览器入口改不了主机配置，桌面与 SSH 通道可以
							canEdit={settingsRuntime.getSnapshot().handshake?.canManage === true}
							archived={archived}
							mcpProjects={mcpProjects}
						/>
					) : null}
				</div>
			</AppFrame>
			{shell.zoomBadge === undefined ? null : (
				<div className="zoom-badge" role="status">
					{shell.zoomBadge}%
				</div>
			)}
		</CodeThemeProvider>
	);
}
