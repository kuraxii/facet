/**
 * 主机侧入口。
 *
 * 装配共享的运行时、会话登记与端点监听，供嵌入方（桌面主进程）与独立进程共用。
 */
import { stat } from "node:fs/promises";
import { join } from "node:path";

import { AcpAgentRuntime, listSessionFiles, PiAgentFactory, sameStringSet } from "@facet/agent";
import {
	automationsChannelFor,
	DEFAULT_SESSION_AUTO_NAME_SETTINGS,
	isAcpLocator,
	modelsChannelFor,
	sessionsChannelFor,
} from "@facet/protocol";
import { createAutomationLauncher } from "./automation-launch.ts";
import { AutomationService } from "./automation-service.ts";
import { AutomationStore } from "./automation-store.ts";
import { createAutomationWorktreeManager } from "./automation-worktree.ts";
import { AutomationsChannel } from "./automations-channel.ts";
import { startBuiltinMcpServer } from "./builtin-mcp/index.ts";
import { loadServerConfig, type ServerConfig } from "./config.ts";
import { type EndpointHandle, startEndpoint } from "./endpoint.ts";
import { IGNORED_DIRECTORIES } from "./files.ts";
import { GitRefreshService } from "./git-refresh.ts";
import { type HostIdentity, loadOrCreateHostId } from "./host-identity.ts";
import { debugLog, errorLog, infoLog, setDebugLog, warnLog } from "./log.ts";
import { ModelsChannel } from "./models-channel.ts";
import {
	createPluginAutomationsFacade,
	createPluginHostUtilityFacade,
	createPluginProjectsFacade,
	createPluginTerminalsFacade,
	PluginHost,
} from "./plugin-host.ts";
import { createPluginSessionsFacade } from "./plugin-sessions-facade.ts";
import { ChildPtyBackend } from "./pty-server.ts";
import { RemoteAccessStore } from "./remote-access.ts";
import { archiveSessionRecord } from "./session-archive.ts";
import { SessionAutoNamer } from "./session-auto-name.ts";
import { eventFieldsOf, SessionBackfill } from "./session-backfill.ts";
import { userTextOf } from "./session-hub/record-bridge.ts";
import { normalizeFile } from "./session-hub/types.ts";
import { SessionHub } from "./session-hub.ts";
import { SessionIndex } from "./session-index.ts";
import { SessionStore } from "./session-store.ts";
import { retentionMsOf, SessionSweep } from "./session-sweep.ts";
import { SessionTiers } from "./session-tier.ts";
import { SessionWatch } from "./session-watch.ts";
import { SessionsChannel } from "./sessions-channel.ts";
import { SettingsStore } from "./settings-store.ts";
import { TerminalService } from "./terminals.ts";
import { WorkspaceService } from "./workspaces.ts";

/** 主机启动后的句柄。port 为实际监听端口，hostId 是本进程的主机标识。 */
export interface ServerHandle extends EndpointHandle {
	readonly hostId: string;
	/** 主机身份，含标识、来源与首次生成时间 */
	readonly hostIdentity: HostIdentity;
	/** 实际生效的数据目录 */
	readonly agentDir: string;
	/** 会话登记，嵌入方可直接使用 */
	readonly hub: SessionHub;
	/** 会话记录（事实 + 意图），侧栏列表的来源 */
	readonly sessionStore: SessionStore;
	/** 层级判定，清单读取与每次推送都走它 */
	readonly tiers: SessionTiers;
	/** 立刻跑一次超期归档扫描，返回这次归档了几条 */
	sweepSessions(): number;
	/** 界面偏好设置，持久化在数据目录里 */
	readonly settingsStore: SettingsStore;
	/** 会话清单通道，所有端订阅同一条 */
	readonly sessions: SessionsChannel;
	/** 模型通道，所有端订阅同一条：提供方登录的进展从这里推 */
	readonly modelLog: ModelsChannel;
	/** 自动化调度服务与它的运行历史存储 */
	readonly automationService: AutomationService;
	readonly automationStore: AutomationStore;
	/** 宿主插件管理器 */
	readonly pluginHost: PluginHost;
	/** 终端登记与终端通道 */
	readonly terminals: TerminalService;
	/** 关闭端点并释放全部会话与运行时 */
	close(): Promise<void>;
}

/**
 * 启动主机侧服务。
 *
 * 缺省只监听回环地址、由系统分配端口，因此适合嵌入到桌面主进程；独立运行时通过
 * FACET_PORT 指定固定端口。
 */
export async function startServer(options: Partial<ServerConfig> = {}): Promise<ServerHandle> {
	const config: ServerConfig = { ...loadServerConfig(), ...options };
	setDebugLog(config.debug);
	const settingsStore = await SettingsStore.open({ file: join(config.configDir, "settings.json") });
	const factory = await PiAgentFactory.create({
		agentDir: config.agentDir,
		sessionDir: config.sessionDir,
		onError: (error) => errorLog("pi-agent", "Pi agent runtime error", error),
		disabledSkills: () => settingsStore.get().skills?.disabled ?? [],
	});
	const acpRuntime = new AcpAgentRuntime({
		agentDir: factory.agentDir,
		configDir: config.configDir,
		acpDir: config.acpDir,
		resolveMcpServers: (opts) => factory.resolveAcpMcpServers(opts),
		onError: (error) => errorLog("acp", "ACP runtime error", error),
	});
	const hostIdentity = await loadOrCreateHostId({ dataDir: config.dataDir });
	const hostId = hostIdentity.id;
	const sessions = new SessionsChannel(config.replayLimit);
	const modelLog = new ModelsChannel(config.replayLimit);
	const automationsLog = new AutomationsChannel(config.replayLimit);
	// 登录进展从工厂流向模型通道，所有端看到同一份顺序；回放缓冲让断线重连补齐
	const stopProviderLogin = factory.onProviderLogin((update) => {
		modelLog.publishLogin(modelsChannelFor(hostId), update.loginId, update.providerId, update.event);
	});
	// 会话记录：一个会话一行，事件组与用户意图同表不同列。侧栏的常态 I/O 就是读这张表
	const sessionStore = await SessionStore.open({
		file: join(factory.agentDir, "session.db"),
		scratchDir: config.scratchDir,
	});
	// 自动化：存储、调度与执行都跑在本机 host daemon 里，随 Facet 启停
	const automationStore = await AutomationStore.open({ file: join(config.dataDir, "automations.db") });
	// 会话归属落在会话库里：旧库按现有自动化运行历史补一遍缺失的归属，已有归属原样保留
	sessionStore.backfillAutomationSessionOwners(
		automationStore
			.listSessionOwners()
			.map(({ automationId, sessionFile }) => ({ automationId, path: normalizeFile(sessionFile) })),
	);
	let sessionIndex: SessionIndex | undefined;
	let autoNamer: SessionAutoNamer | undefined;
	const hub = new SessionHub({
		factory,
		acpRuntime,
		scratchDir: config.scratchDir,
		replayLimit: config.replayLimit,
		idleCloseMs: config.sessionIdleMs,
		onSessionChanged: (file, change) => sessionIndex?.note(file, change),
		onStatusChanged: (file, status) => {
			sessionIndex?.noteStatus(file, status);
			// 首轮跑完后做一次兜底检查（常规情况已在首条用户消息发出时并行命名）
			if (status.activity === "idle" && status.turnOutcome !== undefined) {
				void autoNamer?.noteTurnFinished(file);
			}
		},
		onUserMessage: (file, text) => {
			// 首条用户消息发出后立刻并行启动自动命名，不必等首轮回复结束
			void autoNamer?.noteUserMessage(file, text);
		},
		archivedOf: (file) => sessionStore.findByPath(file)?.archivedAt !== undefined,
		seenWatermarks: sessionStore,
		records: sessionStore,
	});
	// 层级判定：清单读取与每次推送都走同一份实现，两边算出来的结果不会分叉
	const tiers = new SessionTiers(sessionStore);
	// 系统上下文（提示词、MCP 配置与 OAuth、禁用技能）落盘后统一驱动活跃会话自动重载
	const stopContextReload = factory.onSystemContextChanged((scope) => {
		hub.invalidateSystemContext(scope);
	});
	const stopSettingsContextReload = settingsStore.onChange((next, previous) => {
		if (!sameStringSet(previous.skills?.disabled, next.skills?.disabled)) {
			hub.invalidateSystemContext({ kind: "global" });
		}
	});
	const sessionAutoNamer = new SessionAutoNamer({
		configOf: () => settingsStore.get().session.autoName ?? DEFAULT_SESSION_AUTO_NAME_SETTINGS,
		defaultsOf: () => factory.agentDefaults(),
		generate: (input) => factory.completeSessionName(input),
		modelOf: (file) => {
			const sessionId = hub.sessionIdByFile(file);
			if (sessionId === undefined) {
				return undefined;
			}
			try {
				const model = hub.agent(sessionId).snapshot().model;
				return model === undefined ? undefined : { provider: model.provider, id: model.id };
			} catch {
				return undefined;
			}
		},
		nameOf: (file) => sessionStore.findByPath(file)?.name,
		recentUserMessagesOf: (file, limit) => {
			// 已打开的会话优先从运行态取最近若干条用户消息（Pi 与 ACP 均适用）
			const sessionId = hub.sessionIdByFile(file);
			if (sessionId !== undefined) {
				try {
					const entries = hub.agent(sessionId).entryPage(undefined, 100, "older").entries;
					const texts: string[] = [];
					for (const entry of entries) {
						if (entry.kind === "message" && entry.message !== undefined && entry.message.role === "user") {
							const text = userTextOf(entry.message);
							if (text.length > 0) {
								texts.push(text);
							}
						}
					}
					if (texts.length > 0) {
						return texts.slice(-limit);
					}
				} catch {
					// 回落到文件/索引路径
				}
			}
			if (isAcpLocator(file)) {
				const first = acpRuntime.index.summaryOf(file)?.firstMessage?.trim() ?? "";
				return first.length > 0 ? [first] : [];
			}
			return [];
		},
		skip: (file) => sessionStore.findByPath(file)?.hidden === true,
		rename: async (file, name) => {
			await hub.renameSession(file, name);
		},
	});
	autoNamer = sessionAutoNamer;
	// 索引要读会话目录与运行状态，两样都在 hub 建好之后才齐
	sessionIndex = new SessionIndex({
		channel: sessions,
		uri: sessionsChannelFor(hostId),
		tierOf: (file) => tiers.of(file),
		pinnedOf: (file) => sessionStore.findByPath(file)?.pinnedAt !== undefined,
		hiddenOf: (file) => sessionStore.findByPath(file)?.hidden === true,
		source: {
			// 会话文件变化或首次打开时读一次那份摘要，顺手把记录校正过来：侧栏的列表读记录表，
			// 这一笔写下去之后下一次冷启动就不用再碰这个文件
			summaryOf: async (file) => {
				const recordProjectOf = (summaryFile: string, cwd: string): string | undefined =>
					sessionStore.findByPath(summaryFile)?.projectPath ??
					sessionStore.getWorktreeByPath(cwd)?.projectPath;
				if (isAcpLocator(file)) {
					const acpSummary = acpRuntime.index.summaryOf(file);
					if (acpSummary === undefined) {
						return undefined;
					}
					if (acpSummary.agentId !== undefined && !acpRuntime.hasAgent(acpSummary.agentId)) {
						return undefined;
					}
					const projectPath = acpSummary.projectPath ?? recordProjectOf(file, acpSummary.cwd);
					return projectPath === undefined ? acpSummary : { ...acpSummary, projectPath };
				}
				const summary = await factory.sessionSummary(file);
				if (summary !== undefined) {
					// 先落盘合并缓冲中的行内事件，避免读到旧的 lastActivityAt
					await sessionStore.flush();
					const existing = sessionStore.findByPath(file);
					// 本机已装载的会话以 SessionHub 锚定的 lastActivityAt 为准，防止运行期间 JSONL 追加把侧栏顺序冲乱
					const preservedActivityAt =
						hub.sessionIdByFile(file) !== undefined && existing?.lastActivityAt !== undefined
							? existing.lastActivityAt
							: undefined;
					const info = await stat(file).catch(() => undefined);
					if (info !== undefined) {
						const fields = eventFieldsOf(summary, { size: info.size, mtimeMs: info.mtimeMs });
						sessionStore.upsertEvent(
							preservedActivityAt === undefined ? fields : { ...fields, lastActivityAt: preservedActivityAt },
						);
					}
					const projectPath = summary.projectPath ?? recordProjectOf(file, summary.cwd);
					const modified = preservedActivityAt ?? summary.modified;
					return {
						...summary,
						modified,
						...(projectPath === undefined ? {} : { projectPath }),
					};
				}
				return summary;
			},
			statusOf: (file) => hub.statusOf(file),
		},
	});
	// 会话文件由主机与命令行工具共同写入，监听目录比定时扫描及时得多；
	// 变化先丢掉摘要缓存，再交给索引推一条新的
	const sessionWatch = new SessionWatch({
		sessionsDir: factory.sessionsDir,
		onChange: (changes) => {
			for (const change of changes) {
				factory.invalidateSession(change.file);
				sessionIndex?.note(change.file, change.kind);
			}
		},
	});
	void sessionWatch.start();
	// 每隔一段时间按数量上限回收闲置会话：长时间开着也不该越攒越多
	const evictionTimer = setInterval(() => {
		try {
			const removed = hub.enforceLimits({ maxSessions: 8 });
			if (removed.length > 0) {
				infoLog("server", "Evicted idle sessions", { removed: removed.length, ...hub.stats() });
			}
		} catch (error) {
			warnLog("server", "Failed to evict idle sessions", error);
		}
	}, 60_000);
	evictionTimer.unref();

	// 超期归档：启动扫一次，之后每天一次。改保留天数时由 RPC 层立刻再扫一次
	const sweep = new SessionSweep({
		store: sessionStore,
		retentionMs: () => retentionMsOf(settingsStore.get().session.retentionDays),
		isBusy: (path) => hub.holdsOf(path),
		archive: (record, at) =>
			archiveSessionRecord(
				{
					store: sessionStore,
					evict: (path, recordId) => hub.archiveEvict(path, recordId),
					touched: (path) => sessionIndex?.note(path),
				},
				record,
				at,
			),
	});
	sweep.start();

	// 终端跑在单独的 pty 子进程里，登记写进数据目录，主机重启后据此把以前开过的列成已结束
	const terminals = new TerminalService({
		backend: new ChildPtyBackend(),
		file: join(config.dataDir, "terminals.json"),
	});
	await terminals.load().catch((error: unknown) => {
		errorLog("terminals", "Failed to read the terminal registry", error);
	});
	if (terminals.unavailable !== undefined) {
		warnLog("terminals", "Terminal backend unavailable", { reason: terminals.unavailable });
	} else {
		debugLog("server", "Terminals ready", { unavailable: terminals.unavailable });
	}
	// 迁移补行与前一次运行留下的记录对账都在后台跑：首屏先按已有记录渲染，补到一行多用一行
	const backfill = new SessionBackfill({
		sessionsDir: factory.sessionsDir,
		store: sessionStore,
		summaryOf: (file) => factory.sessionSummary(file),
	});
	const backfillTask = (async () => {
		const files = await listSessionFiles(factory.sessionsDir);
		const swept = sessionStore.reconcile(new Set(files));
		if (swept.removed > 0 || swept.orphaned > 0) {
			debugLog("sessions", "Session records reconciled", swept);
		}
		await backfill.run();
	})().catch((error: unknown) => {
		errorLog("sessions", "Session record backfill failed", String(error));
	});

	// 工作树监听按订阅者建在目录上：端订阅时会话里的项目目录，没人看了就停
	const workspaces = new WorkspaceService({ ignored: IGNORED_DIRECTORIES });
	// 同一个仓库的探测排队跑：磁盘上的信号一来一串，每来一个都拉一次 git 是白烧 CPU
	const gitRefresh = new GitRefreshService();

	const remoteAccessStore = new RemoteAccessStore({
		file: join(config.configDir, "remote-access.json"),
	});
	await remoteAccessStore.load();

	/** 删除一组会话文件；文件已不存在时清理孤儿记录并通知清单移除。 */
	const deleteSessionFiles = async (files: readonly string[]): Promise<number> => {
		let removed = 0;
		for (const file of files) {
			try {
				await hub.deleteSession(file);
				removed += 1;
			} catch {
				const normalized = normalizeFile(file);
				const record = sessionStore.findByPath(normalized);
				if (record !== undefined) {
					sessionStore.remove(record.id);
					removed += 1;
				}
				sessionIndex?.note(normalized, "removed");
			}
		}
		return removed;
	};

	const automationService = new AutomationService({
		store: automationStore,
		launcher: createAutomationLauncher({
			hub,
			worktree: createAutomationWorktreeManager({
				sessionStore,
				worktreeDir: config.worktreeDir,
				hostId,
				sessions,
			}),
		}),
		channel: automationsLog,
		channelUri: automationsChannelFor(hostId),
		scratchDir: config.scratchDir,
		deleteAutomationSessions: async (automationId) => {
			await deleteSessionFiles(sessionStore.automationSessionFiles(automationId));
		},
	});

	const publishProjects = (): void => {
		sessions.publish(sessionsChannelFor(hostId), {
			type: "sessions/projectsChanged",
			projects: sessionStore.listProjects(),
		});
	};
	const publishWorktrees = (): void => {
		sessions.publish(sessionsChannelFor(hostId), {
			type: "sessions/worktreesChanged",
			worktrees: sessionStore.listWorktrees(),
		});
	};

	let lastPluginMcpSignature = "";
	let syncPluginMcp = (): void => {};

	const pluginHost = new PluginHost({
		pluginsDir: config.pluginsDir ?? join(config.dataDir, "..", "plugins"),
		acpRuntime,
		onAgentUnregistered: (agentId) => {
			hub.disposeSessionsForAgent(agentId);
		},
		onChanged: () => {
			sessions.publish(sessionsChannelFor(hostId), { type: "plugins/changed" });
			// 仅在插件暴露的 MCP 端点集合真正变化时才通知重载，避免插件常规状态刷新触发所有空闲会话重复 reload
			syncPluginMcp();
		},
		sessionsFactory: (pluginId) =>
			createPluginSessionsFacade(pluginId, {
				sessionStore,
				hub,
				tiers,
				factory,
				deleteSessionFiles,
			}),
		projectsFactory: (pluginId, permissions) =>
			createPluginProjectsFacade(pluginId, permissions, {
				sessionStore,
				hub,
				worktreeDir: config.worktreeDir,
				scratchDir: config.scratchDir,
				publishProjects,
				publishWorktrees,
			}),
		terminalsFactory: (pluginId, permissions) =>
			createPluginTerminalsFacade(pluginId, permissions, terminals),
		automationsFactory: (pluginId, permissions) =>
			createPluginAutomationsFacade(pluginId, permissions, automationService),
		hostFactory: (pluginId, permissions) =>
			createPluginHostUtilityFacade(pluginId, permissions, { acpRuntime }),
	});

	const builtinMcp = await startBuiltinMcpServer({
		automations: automationService,
		sessionStore,
		hub,
		plugins: pluginHost,
		acpRuntime,
		factory,
		worktreeDir: config.worktreeDir,
		scratchDir: config.scratchDir,
		touchSession: (file) => sessionIndex?.note(file),
		publishProjects,
		publishWorktrees,
	});
	factory.setBuiltinMcp({
		name: builtinMcp.name,
		description: builtinMcp.description,
		url: builtinMcp.url,
		readonlyUrl: builtinMcp.readonlyUrl,
		headers: builtinMcp.headers,
		defaultExposure: "direct",
	});
	const pluginMcpSignature = (): string =>
		builtinMcp
			.listPluginRegistrations()
			.map((item) => `${item.name}|${item.url}|${item.readonlyUrl}`)
			.sort()
			.join("\n");
	lastPluginMcpSignature = pluginMcpSignature();
	syncPluginMcp = (): void => {
		const next = pluginMcpSignature();
		if (next === lastPluginMcpSignature) {
			return;
		}
		lastPluginMcpSignature = next;
		factory.notifyMcpChanged();
	};
	factory.setPluginMcpProvider(() => builtinMcp.listPluginRegistrations());

	await pluginHost.start();
	const endpoint = await startEndpoint({
		config,
		factory,
		acpRuntime,
		hub,
		sessionStore,
		tiers,
		onSessionTouched: (file) => sessionIndex?.note(file),
		sweepSessions: () => sweep.run(),
		autoRenameSession: (file) => sessionAutoNamer.renameNow(file),
		settingsStore,
		hostId,
		hostSource: hostIdentity.source,
		sessions,
		modelLog,
		automations: { channel: automationsLog, service: automationService },
		plugins: pluginHost,
		terminals,
		workspaces,
		gitRefresh,
		remoteAccessStore,
	});
	automationService.start();
	infoLog("server", "Host endpoint ready", {
		endpoint: endpoint.socketPath ?? `ws://${endpoint.host}:${endpoint.port}/endpoint`,
		webPort: endpoint.webPort,
		hostId,
	});

	return {
		...endpoint,
		hostId,
		hostIdentity,
		agentDir: factory.agentDir,
		hub,
		sessionStore,
		tiers,
		sweepSessions: () => sweep.run(),
		settingsStore,
		sessions,
		modelLog,
		automationService,
		automationStore,
		pluginHost,
		terminals,
		close: async () => {
			clearInterval(evictionTimer);
			automationService.stop();
			await pluginHost.close();
			// 先让补行在当前批结束后收手，再关库：否则它会把下一批写到已经关掉的连接上
			backfill.stop();
			await backfillTask;
			// 关库会先把攒着的更新落盘：不等它结束，进程可能在写到一半时退出
			await sessionStore.close();
			automationStore.close();
			stopProviderLogin();
			stopContextReload();
			stopSettingsContextReload();
			sweep.stop();
			sessionIndex?.stop();
			sessionWatch.stop();
			await endpoint.close();
			await builtinMcp.close();
			workspaces.stopAll();
			terminals.dispose();
			hub.dispose();
			factory.dispose();
		},
	};
}

export type { ChannelAction } from "./action-projector.ts";
export { ActionProjector } from "./action-projector.ts";
export type { AuditEntry } from "./audit.ts";
export { AuditLog } from "./audit.ts";
export type { ServerConfig } from "./config.ts";
export { defaultSocketPath, generateToken, loadServerConfig } from "./config.ts";
export type { DiscoveryEndpoint, DiscoveryRecord } from "./discovery.ts";
export {
	DISCOVERY_SCHEMA_VERSION,
	describeDiscovery,
	discoveryFile,
	parseDiscovery,
	writeDiscovery,
} from "./discovery.ts";
export type { EndpointHandle } from "./endpoint.ts";
export { EventLog } from "./event-log.ts";
export type { GitRefreshOptions } from "./git-refresh.ts";
export { GitRefreshService } from "./git-refresh.ts";
export type { HostIdentity, HostSource } from "./host-identity.ts";
export { loadOrCreateHostId } from "./host-identity.ts";
export {
	closeLog,
	configureLog,
	debugLog,
	errorLog,
	flushLog,
	flushLogSync,
	getLogFilePath,
	infoLog,
	installProcessErrorGuards,
	isDebugLogEnabled,
	setDebugLog,
	warnLog,
} from "./log.ts";
export type { ProjectChange, ProjectWatchOptions } from "./project-watch.ts";
export { ProjectWatch } from "./project-watch.ts";
export type { PtyBackend, PtyHandle, PtySink, PtySpawnOptions } from "./pty-server.ts";
export { ChildPtyBackend, DisabledPtyBackend } from "./pty-server.ts";
export type { BackfillResult, SessionBackfillOptions } from "./session-backfill.ts";
export { SessionBackfill } from "./session-backfill.ts";
export type { ActionSink, HubAgent, Subscription } from "./session-hub.ts";
export {
	ChannelNotFoundError,
	SessionBoundaryNotFoundError,
	SessionHub,
	SessionNotFoundError,
} from "./session-hub.ts";
export type { SessionChange, SessionIndexSource } from "./session-index.ts";
export { SessionIndex } from "./session-index.ts";
export type { SessionEventFields, SessionRecord, SessionStoreOptions } from "./session-store.ts";
export { hasUserIntent, SessionStore } from "./session-store.ts";
export type { SessionFileChange, SessionWatchOptions } from "./session-watch.ts";
export { SessionWatch } from "./session-watch.ts";
export { SessionsChannel } from "./sessions-channel.ts";
export type { CreateTerminalOptions, TerminalSink, TerminalSnapshot } from "./terminals.ts";
export { TerminalService } from "./terminals.ts";
export type { WorkspaceServiceOptions, WorkspaceSink } from "./workspaces.ts";
export { WorkspaceService } from "./workspaces.ts";
