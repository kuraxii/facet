/**
 * 外部 ACP（Agent Client Protocol）代理会话实现。
 *
 * 将单个外部 ACP 会话（如 `agy acp`）包装为 Facet 的 `ManagedAgent`，隔离子进程、
 * `@agentclientprotocol/sdk` JSON-RPC 2.0、权限审批桥接（`session/request_permission`）
 * 与回合状态机。
 */
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { Readable, Writable } from "node:stream";
import {
	type AgentApp,
	type ClientConnection,
	client,
	type McpServer,
	ndJsonStream,
	PROTOCOL_VERSION,
	type RequestPermissionRequest,
	type RequestPermissionResponse,
	type SessionUpdate,
	type Stream,
} from "@agentclientprotocol/sdk";
import {
	type AcpAgentProfile,
	type AcpConfigOption,
	type AcpModeState,
	type AgentCapabilities,
	type ContextBreakdown,
	type ContextUsage,
	DEFAULT_ACP_CAPABILITIES,
	type Entry,
	type ExtensionUiState,
	type Maintenance,
	type ModelInfo,
	type ModelRef,
	makeAcpLocator,
	type PromptDisposition,
	type QueueDisposition,
	type QueuedInput,
	type SessionEvent,
	type SessionEventListener,
	type SessionInitialization,
	type SessionSnapshot,
	type SessionStats,
	type SlashCommand,
	type ThinkingLevel,
	type ToolInfo,
	type TurnPhase,
	type UiPrompt,
	type UiResponse,
	type Usage,
} from "@facet/protocol";
import type { ManagedAgent } from "../agent-contract.ts";
import { collectFileStatsForRefs } from "../file-stat.ts";
import type { QueuedMessageItem } from "../queue-state.ts";
import { compileTurnContext, stripImageIdentity } from "../turn-context.ts";
import type { ModelMutationOptions, PromptOptions } from "../types.ts";
import {
	computeAcpSessionStats,
	emptyAcpContextBreakdown,
	findAcpEntryBefore,
	formatAcpInitFailure,
	sliceAcpEntriesAfter,
	sliceAcpEntryPage,
} from "./acp-entries.ts";

export { formatAcpInitFailure };

import {
	ACP_FULL_ACCESS_MODE_ID,
	type AcpAgentAdapter,
	AcpStreamBuilder,
	extractAcpPromptUsage,
	mergeAcpModeUpdate,
	normalizeAcpSessionState,
	permissionPromptFromAcp,
	resolveAcpWireModeId,
	toAcpPromptBlocks,
} from "./acp-events.ts";
import { resolveCommandPath } from "./acp-registry.ts";
import { spawnAcpProcess, terminateAcpProcess } from "./acp-spawn.ts";

/** stderr 环形诊断缓冲保留上限。 */
const MAX_STDERR_LINES = 25;

/** 进程退出等待宽限期（毫秒）。 */
const KILL_GRACE_MS = 1500;

/** 挂起中的 ACP 权限请求条目。 */
interface PendingPermission {
	readonly prompt: UiPrompt;
	readonly labelToOptionId: Map<string, string>;
	readonly defaultDenyOptionId: string | undefined;
	resolve(response: RequestPermissionResponse): void;
}

/** `AcpAgent` 连接目标工厂：生产用 stdio 子进程，测试可注入内存 `AgentApp` 或自定义 `Stream`。 */
export type AcpTransportTarget =
	| { kind: "spawn"; profile: AcpAgentProfile; cwd: string }
	| { kind: "stream"; stream: Stream; profile: AcpAgentProfile; cwd: string }
	| { kind: "in_process"; app: AgentApp; profile: AcpAgentProfile; cwd: string };

/** 构造 `AcpAgent` 的选项。 */
export interface AcpAgentOptions {
	/** Facet 内部分配的稳定会话标识 */
	id: string;
	/** 后端配置 */
	profile: AcpAgentProfile;
	/** 工作目录 */
	cwd: string;
	/** 恢复已有 ACP 会话时的外部 sessionId；缺省表示新建 */
	externalSessionId?: string;
	/** 会话展示名 */
	name?: string;
	/** 测试可覆写传输连接目标 */
	transport?: AcpTransportTarget;
	/** 后端专属行为适配器（可选） */
	adapter?: AcpAgentAdapter;
	/** 根据后端初始化声明的 MCP 能力解析应透传的服务器配置 */
	resolveMcpServers?: (capabilities: { supportsHttp: boolean }) => McpServer[];
	/** 会话建好、用户发消息或改名后通知上层刷新轻量索引 */
	onIndexSync?: (info: {
		agentId: string;
		externalSessionId: string;
		cwd: string;
		name?: string;
		modified?: number;
		firstMessage: string;
	}) => void;
	onError?: (error: unknown) => void;
}

/** 单个外部 ACP Agent 会话适配器。 */
export class AcpAgent implements ManagedAgent {
	readonly id: string;
	readonly agentId: string;
	readonly cwd: string;
	private readonly profile: AcpAgentProfile;
	private readonly transportTarget: AcpTransportTarget;
	private readonly adapter?: AcpAgentAdapter;
	private readonly resolveMcpServers?: AcpAgentOptions["resolveMcpServers"];
	private readonly onIndexSync?: AcpAgentOptions["onIndexSync"];
	private readonly onError?: (error: unknown) => void;

	private externalSessionId: string | undefined;
	private customName: string | undefined;
	private caps: AgentCapabilities = { ...DEFAULT_ACP_CAPABILITIES };
	private modeState: AcpModeState | undefined;
	private modeConfigId: string | undefined;
	private configOptions: AcpConfigOption[] = [];
	private initialization: SessionInitialization = { kind: "starting" };
	private phase: TurnPhase = "idle";
	private abortRequested = false;
	private disposed = false;
	private activePrompt: Promise<PromptDisposition> | undefined;
	private replayingHistory = false;
	private suppressReplayUpdates = false;
	private fullAccessLaunch = false;
	private supportsResume = false;
	private cachedMcpServers: McpServer[] = [];
	private updateChain: Promise<void> = Promise.resolve();

	private child: ChildProcessWithoutNullStreams | undefined;
	private connection: ClientConnection | undefined;
	private readonly stderrLines: string[] = [];
	private readonly listeners = new Set<SessionEventListener>();
	private readonly pendingPermissions = new Map<string, PendingPermission>();
	private readonly builder: AcpStreamBuilder;
	private messageSeq = 0;
	private currentAssistantSeq: number | undefined;
	private currentUserSeq: number | undefined;
	private initPromise: Promise<void> | undefined;

	constructor(options: AcpAgentOptions) {
		this.id = options.id;
		this.agentId = options.profile.id;
		this.profile = options.profile;
		this.cwd = options.cwd;
		this.externalSessionId = options.externalSessionId;
		this.customName = options.name;
		this.transportTarget = options.transport ?? {
			kind: "spawn",
			profile: options.profile,
			cwd: options.cwd,
		};
		this.adapter = options.adapter;
		this.resolveMcpServers = options.resolveMcpServers;
		this.onIndexSync = options.onIndexSync;
		this.onError = options.onError;
		this.builder = new AcpStreamBuilder(this.agentId, this.adapter);
	}

	get file(): string | undefined {
		return this.externalSessionId === undefined
			? undefined
			: makeAcpLocator(this.agentId, this.externalSessionId);
	}

	get name(): string | undefined {
		return this.customName ?? this.builder.title;
	}

	get capabilities(): AgentCapabilities {
		return { ...this.caps };
	}

	get isStreaming(): boolean {
		return this.phase === "running" || this.phase === "stopping";
	}

	get pendingPromptCount(): number {
		return 0;
	}

	get isBusy(): boolean {
		return this.phase !== "idle" || this.activePrompt !== undefined;
	}

	get currentMaintenance(): Maintenance | undefined {
		return undefined;
	}

	/** 对外读取当前外部 ACP 会话标识（初始化成功后一定有值）。 */
	get sessionExternalId(): string | undefined {
		return this.externalSessionId;
	}

	async initialize(): Promise<void> {
		if (this.initPromise !== undefined) {
			return await this.initPromise;
		}
		this.initPromise = this.runInitialize();
		return await this.initPromise;
	}

	private async runInitialize(): Promise<void> {
		try {
			const connection = this.openConnection();
			this.connection = connection;

			const initResult = await connection.agent.request("initialize", {
				protocolVersion: PROTOCOL_VERSION,
				clientInfo: { name: "facet", version: "0.1.0" },
				clientCapabilities: {},
			});
			const agentCaps = initResult.agentCapabilities;
			const supportsHistoryLoad = Boolean(agentCaps?.loadSession);
			const supportsImages = Boolean(agentCaps?.promptCapabilities?.image);
			this.supportsResume = Boolean(agentCaps?.sessionCapabilities?.resume);
			this.caps = {
				...DEFAULT_ACP_CAPABILITIES,
				supportsHistoryLoad,
				supportsImages,
			};

			if (this.adapter?.auth !== undefined) {
				await connection.agent.request("authenticate", {
					methodId: this.adapter.auth.methodId,
				});
			}

			const mcpServers =
				this.resolveMcpServers?.({ supportsHttp: Boolean(agentCaps?.mcpCapabilities?.http) }) ?? [];
			this.cachedMcpServers = mcpServers;

			if (this.externalSessionId !== undefined) {
				await this.attachExistingSession(
					connection,
					this.externalSessionId,
					supportsHistoryLoad,
					this.supportsResume,
					mcpServers,
				);
			} else {
				const created = await connection.agent.request("session/new", {
					cwd: this.cwd,
					mcpServers,
				});
				this.externalSessionId = created.sessionId;
				const normalized = normalizeAcpSessionState(created.modes, created.configOptions, this.adapter);
				this.modeState = normalized.mode;
				this.modeConfigId = normalized.modeConfigId;
				this.configOptions = normalized.configOptions;
			}

			this.initialization = { kind: "ready" };
			this.emit({ type: "initialized", initialization: this.initialization });
			if (this.modeState !== undefined || this.configOptions.length > 0) {
				this.emit({
					type: "acp_state",
					...(this.modeState === undefined ? {} : { mode: this.modeState }),
					configOptions: this.configOptions,
				});
			}
			this.syncIndex();
		} catch (error) {
			const message = formatAcpInitFailure(error, this.stderrLines, this.profile);
			this.initialization = { kind: "failed", message };
			this.emit({ type: "initialized", initialization: this.initialization });
			this.cleanupConnection();
			throw new Error(message);
		}
	}

	private async attachExistingSession(
		connection: ClientConnection,
		externalSessionId: string,
		supportsHistoryLoad: boolean,
		supportsResume: boolean,
		mcpServers: McpServer[],
	): Promise<void> {
		if (supportsHistoryLoad) {
			this.replayingHistory = true;
			try {
				const loaded = await connection.agent.request("session/load", {
					sessionId: externalSessionId,
					cwd: this.cwd,
					mcpServers,
				});
				await this.updateChain;
				this.builder.finishTurn({ replay: true });
				const normalized = normalizeAcpSessionState(loaded?.modes, loaded?.configOptions, this.adapter);
				this.modeState = normalized.mode;
				this.modeConfigId = normalized.modeConfigId;
				this.configOptions = normalized.configOptions;
				return;
			} finally {
				this.replayingHistory = false;
			}
		}
		if (supportsResume) {
			const resumed = await connection.agent.request("session/resume", {
				sessionId: externalSessionId,
				cwd: this.cwd,
			});
			const normalized = normalizeAcpSessionState(resumed.modes, resumed.configOptions, this.adapter);
			this.modeState = normalized.mode;
			this.modeConfigId = normalized.modeConfigId;
			this.configOptions = normalized.configOptions;
			return;
		}
		// 后端既不支持 loadSession 也不支持 resume 时退回新建外部会话并继承定位记录
		const created = await connection.agent.request("session/new", {
			cwd: this.cwd,
			mcpServers,
		});
		this.externalSessionId = created.sessionId;
		const normalized = normalizeAcpSessionState(created.modes, created.configOptions, this.adapter);
		this.modeState = normalized.mode;
		this.modeConfigId = normalized.modeConfigId;
		this.configOptions = normalized.configOptions;
	}

	private openConnection(extraArgs: readonly string[] = []): ClientConnection {
		const app = client({ name: "facet" })
			.onRequest("session/request_permission", async ({ params }) => {
				return await this.handlePermissionRequest(params);
			})
			.onNotification("session/update", async ({ params }) => {
				if (params.sessionId !== this.externalSessionId || this.suppressReplayUpdates) {
					return;
				}
				const replay = this.replayingHistory;
				this.updateChain = this.updateChain.then(() => {
					this.handleUpdate(params.update, replay);
				});
				await this.updateChain;
			});

		let connection: ClientConnection;
		if (this.transportTarget.kind === "in_process") {
			connection = app.connect(this.transportTarget.app);
		} else if (this.transportTarget.kind === "stream") {
			connection = app.connect(this.transportTarget.stream);
		} else {
			const { profile, cwd } = this.transportTarget;
			const child = spawnAcpProcess({
				command: profile.command,
				args: [...profile.args, ...extraArgs],
				cwd,
				profileEnv: profile.env,
				prepareEnv: this.adapter?.auth?.prepareEnv,
				resolveCommand: (cmd) => resolveCommandPath(cmd),
				onStderrLine: (line) => {
					this.stderrLines.push(line);
					if (this.stderrLines.length > MAX_STDERR_LINES) {
						this.stderrLines.shift();
					}
				},
				onSpawnError: (error) => {
					this.stderrLines.push(error.message);
					if (this.stderrLines.length > MAX_STDERR_LINES) {
						this.stderrLines.shift();
					}
					if (!this.disposed && this.child === child && this.phase !== "idle") {
						this.emit({
							type: "notice",
							level: "error",
							message: `ACP process failed to start: ${error.message}`,
						});
					}
				},
			});
			this.child = child;
			child.on("exit", (code, signal) => {
				if (this.disposed || this.child !== child) {
					return;
				}
				this.cancelUi();
				if (this.phase !== "idle") {
					this.emit({
						type: "notice",
						level: "error",
						message: `ACP process exited unexpectedly (code=${code ?? "null"}, signal=${signal ?? "none"})`,
					});
				}
			});
			const readable = Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>;
			const writable = Writable.toWeb(child.stdin) as WritableStream<Uint8Array>;
			connection = app.connect(ndJsonStream(writable, readable));
		}

		void connection.closed.then(() => {
			if (!this.disposed && this.connection === connection) {
				this.cancelUi();
			}
		});
		return connection;
	}

	private handleUpdate(update: SessionUpdate, replay: boolean): void {
		const events = this.builder.applyUpdate(update, { replay });
		for (const event of events) {
			if (event.type === "acp_state") {
				if (event.mode !== undefined) {
					this.modeState = mergeAcpModeUpdate(this.modeState, event.mode, this.adapter);
				}
				if (event.configOptions !== undefined) {
					this.configOptions = event.configOptions;
				}
				if (!replay) {
					this.emit({
						type: "acp_state",
						...(this.modeState === undefined ? {} : { mode: this.modeState }),
						configOptions: this.configOptions,
					});
				}
				continue;
			}
			if (replay) {
				continue;
			}
			this.emitTrackedEvent(event);
		}
	}

	private emitTrackedEvent(event: SessionEvent): void {
		if (event.type === "message_start") {
			this.messageSeq += 1;
			if (event.message.role === "assistant") {
				this.currentAssistantSeq = this.messageSeq;
			} else if (event.message.role === "user") {
				this.currentUserSeq = this.messageSeq;
			}
			this.emit(event);
			return;
		}
		if (event.type === "entry_committed") {
			const role = event.entry.message?.role;
			const messageSeq =
				role === "assistant" ? this.currentAssistantSeq : role === "user" ? this.currentUserSeq : undefined;
			if (role === "assistant") {
				this.currentAssistantSeq = undefined;
			} else if (role === "user") {
				this.currentUserSeq = undefined;
			}
			this.emit({
				type: "entry_committed",
				entry: event.entry,
				...(messageSeq === undefined ? {} : { messageSeq }),
			});
			return;
		}
		this.emit(event);
	}

	private async handlePermissionRequest(
		request: RequestPermissionRequest,
	): Promise<RequestPermissionResponse> {
		const isFullAccess = this.modeState?.currentModeId === ACP_FULL_ACCESS_MODE_ID;
		const autoApprove = this.adapter?.fullAccess?.autoApproveRequests === true;
		const isInteractive = this.adapter?.isInteractiveRequest?.(request) === true;
		// 仅在确认处于 full-access 且非交互式提问（如 interaction_*）时自动放行；其他模式一律交还给用户审批
		if (isFullAccess && autoApprove && !isInteractive) {
			const allowOption =
				request.options.find((opt) => opt.kind === "allow_once") ??
				request.options.find((opt) => opt.kind === "allow_always");
			if (allowOption !== undefined) {
				return { outcome: { outcome: "selected", optionId: allowOption.optionId } };
			}
		}

		const requestId = `perm-${randomUUID()}`;
		const warning = this.adapter?.extractPermissionWarning?.(request);
		const mapped = permissionPromptFromAcp(requestId, request, warning);
		const defaultDenyOptionId = mapped.options.find(
			(opt) => opt.kind === "reject_once" || opt.kind === "reject_always",
		)?.optionId;
		return await new Promise<RequestPermissionResponse>((resolve) => {
			this.pendingPermissions.set(requestId, {
				prompt: mapped.prompt,
				labelToOptionId: mapped.labelToOptionId,
				defaultDenyOptionId,
				resolve,
			});
			this.emit({ type: "ui", ui: this.uiStateSnapshot() });
		});
	}

	respondUi(requestId: string, response: UiResponse): boolean {
		const pending = this.pendingPermissions.get(requestId);
		if (pending === undefined) {
			return false;
		}
		this.pendingPermissions.delete(requestId);
		this.emit({ type: "ui", ui: this.uiStateSnapshot() });

		if (response.kind === "select") {
			const optionId = pending.labelToOptionId.get(response.value);
			if (optionId !== undefined) {
				pending.resolve({ outcome: { outcome: "selected", optionId } });
				return true;
			}
		}
		if (response.kind === "confirm" && !response.confirmed && pending.defaultDenyOptionId !== undefined) {
			pending.resolve({ outcome: { outcome: "selected", optionId: pending.defaultDenyOptionId } });
			return true;
		}
		pending.resolve({ outcome: { outcome: "cancelled" } });
		return true;
	}

	cancelUi(): void {
		if (this.pendingPermissions.size === 0) {
			return;
		}
		const entries = [...this.pendingPermissions.values()];
		this.pendingPermissions.clear();
		this.emit({ type: "ui", ui: this.uiStateSnapshot() });
		for (const item of entries) {
			item.resolve({ outcome: { outcome: "cancelled" } });
		}
	}

	private uiStateSnapshot(): ExtensionUiState {
		return {
			prompts: [...this.pendingPermissions.values()].map((item) => item.prompt),
		};
	}

	subscribe(listener: SessionEventListener): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	async prompt(text: string, options: PromptOptions = {}): Promise<PromptDisposition> {
		this.assertAlive();
		const connection = this.connection;
		const externalSessionId = this.externalSessionId;
		if (this.initialization.kind !== "ready" || connection === undefined || externalSessionId === undefined) {
			throw new Error(
				this.initialization.kind === "failed" ? this.initialization.message : "ACP session is not ready",
			);
		}
		if (options.streamingBehavior !== undefined || this.isBusy) {
			throw new Error("ACP agent does not support queueing while running");
		}
		this.abortRequested = false;
		this.setPhase("starting");
		this.emit({ type: "run_start" });
		this.emit({ type: "turn_start" });
		this.setPhase("running");

		const userEntry = this.builder.recordUserTurn(
			text,
			options.images,
			undefined,
			options.refs,
			options.mentions,
		);
		const userMessage = userEntry.message;
		if (userMessage !== undefined) {
			this.emitTrackedEvent({ type: "message_start", message: userMessage });
			this.emitTrackedEvent({ type: "message_end", message: userMessage });
			this.emitTrackedEvent({ type: "entry_committed", entry: userEntry });
		}
		this.syncIndex(Date.now());

		const run = (async (): Promise<PromptDisposition> => {
			let aborted = false;
			let failure: string | undefined;
			let turnUsage: Usage | undefined;
			const promptStartedAt = Date.now();
			try {
				const fileStats = options.refs?.some((ref) => ref.kind === "file" || ref.kind === "file-comment")
					? await collectFileStatsForRefs(options.refs, this.cwd)
					: undefined;
				const compiled = compileTurnContext({
					text,
					refs: options.refs,
					mentions: options.mentions,
					...(fileStats === undefined ? {} : { fileStats }),
				});
				const blocks = toAcpPromptBlocks(
					compiled.text,
					stripImageIdentity(options.images),
					this.caps.supportsImages,
				);
				const response = await connection.agent.request("session/prompt", {
					sessionId: externalSessionId,
					prompt: blocks,
				});
				await this.updateChain;
				turnUsage = extractAcpPromptUsage(response);
				aborted = this.abortRequested || response.stopReason === "cancelled";
			} catch (error) {
				await this.updateChain;
				aborted = this.abortRequested;
				if (!aborted) {
					failure = error instanceof Error ? error.message : String(error);
					this.emit({ type: "notice", level: "error", message: failure });
				}
			} finally {
				this.cancelUi();
				const durationMs = Math.max(0, Date.now() - promptStartedAt);
				const tailEvents = this.builder.finishTurn({
					replay: false,
					aborted,
					...(turnUsage === undefined ? {} : { usage: turnUsage }),
					...(durationMs > 0 ? { durationMs } : {}),
				});
				for (const evt of tailEvents) {
					this.emitTrackedEvent(evt);
				}
				this.activePrompt = undefined;
				this.setPhase("idle");
				this.emit({ type: "run_end", willRetry: false });
				this.emit({ type: "turnFinished", aborted, failure });
				this.syncIndex();
			}
			return "started";
		})();

		this.activePrompt = run;
		return await run;
	}

	async steer(): Promise<QueueDisposition> {
		throw new Error("ACP agent does not support steering");
	}

	async followUp(): Promise<QueueDisposition> {
		throw new Error("ACP agent does not support followUp queue");
	}

	async abort(): Promise<QueuedMessageItem[]> {
		this.abortRequested = true;
		this.cancelUi();
		if (this.phase !== "idle") {
			this.setPhase("stopping");
		}
		if (this.connection !== undefined && this.externalSessionId !== undefined) {
			await this.connection.agent
				.notify("session/cancel", { sessionId: this.externalSessionId })
				.catch(() => undefined);
		}
		return [];
	}

	demoteSteering(): void {
		throw new Error("ACP agent does not support steering demotion");
	}

	clearQueue(): QueuedInput {
		return { steering: [], followUp: [] };
	}

	async promoteFollowUp(): Promise<void> {
		throw new Error("ACP agent does not support followUp queue");
	}

	removeFollowUp(): void {
		throw new Error("ACP agent does not support followUp queue");
	}

	setName(name: string): void {
		const trimmed = name.trim();
		this.customName = trimmed.length > 0 ? trimmed : undefined;
		this.emit({ type: "name", name: this.name });
		this.syncIndex();
	}

	async compact(): Promise<void> {
		throw new Error("ACP agent does not support manual compaction");
	}

	async setModel(_ref: ModelRef, _options?: ModelMutationOptions): Promise<ModelInfo> {
		throw new Error("Use ACP config options instead of setModel");
	}

	setThinkingLevel(_level: ThinkingLevel, _options?: ModelMutationOptions): void {
		throw new Error("Use ACP config options instead of setThinkingLevel");
	}

	tools(): ToolInfo[] {
		return [];
	}

	setActiveTools(): void {
		throw new Error("ACP agent does not support setActiveTools");
	}

	async setAcpMode(modeId: string): Promise<void> {
		this.assertAlive();
		if (this.connection === undefined || this.externalSessionId === undefined) {
			throw new Error("ACP session is not ready");
		}
		const targetModeId = resolveAcpWireModeId(modeId, this.adapter);
		const wantFullAccess = modeId === ACP_FULL_ACCESS_MODE_ID;
		const launchArgs = this.adapter?.fullAccess?.launchArgs;
		if (
			this.transportTarget.kind === "spawn" &&
			launchArgs !== undefined &&
			launchArgs.length > 0 &&
			wantFullAccess !== this.fullAccessLaunch
		) {
			if (this.isBusy) {
				throw new Error("Cannot switch full-access mode while a turn is running");
			}
			await this.reconnectForFullAccess(wantFullAccess, modeId, targetModeId);
			return;
		}
		await this.applyWireMode(this.connection, this.externalSessionId, modeId, targetModeId);
	}

	private async applyWireMode(
		connection: ClientConnection,
		externalSessionId: string,
		displayModeId: string,
		wireModeId: string,
	): Promise<void> {
		if (this.modeConfigId !== undefined) {
			// 优先走 ACP 新版 session/set_config_option（v2 已移除 session/set_mode）
			const response = await connection.agent.request("session/set_config_option", {
				sessionId: externalSessionId,
				configId: this.modeConfigId,
				value: wireModeId,
			});
			const normalized = normalizeAcpSessionState(undefined, response.configOptions, this.adapter);
			const nextBase = normalized.mode ?? this.modeState;
			this.modeState =
				nextBase !== undefined
					? { ...nextBase, currentModeId: displayModeId }
					: { currentModeId: displayModeId, availableModes: [] };
			if (normalized.modeConfigId !== undefined) {
				this.modeConfigId = normalized.modeConfigId;
			}
			this.configOptions = normalized.configOptions;
			this.emit({ type: "acp_state", mode: this.modeState, configOptions: this.configOptions });
			return;
		}
		await connection.agent.request("session/set_mode", {
			sessionId: externalSessionId,
			modeId: wireModeId,
		});
		if (this.modeState !== undefined) {
			this.modeState = { ...this.modeState, currentModeId: displayModeId };
		} else {
			this.modeState = { currentModeId: displayModeId, availableModes: [] };
		}
		this.emit({ type: "acp_state", mode: this.modeState, configOptions: this.configOptions });
	}

	/** 进出进程级 full-access 时重启子进程，并以 `session/resume` 优先无重放接回原外部会话。 */
	private async reconnectForFullAccess(
		enableFullAccess: boolean,
		displayModeId: string,
		wireModeId: string,
	): Promise<void> {
		const externalSessionId = this.externalSessionId;
		if (externalSessionId === undefined) {
			throw new Error("ACP session is not ready");
		}
		const previousChoices = this.configOptions.map((opt) => [opt.id, opt.currentValue] as const);
		this.cleanupConnection();

		const extraArgs = enableFullAccess ? (this.adapter?.fullAccess?.launchArgs ?? []) : [];
		const connection = this.openConnection(extraArgs);
		this.connection = connection;

		await connection.agent.request("initialize", {
			protocolVersion: PROTOCOL_VERSION,
			clientInfo: { name: "facet", version: "0.1.0" },
			clientCapabilities: {},
		});
		if (this.adapter?.auth !== undefined) {
			await connection.agent.request("authenticate", {
				methodId: this.adapter.auth.methodId,
			});
		}

		let rawModes: Parameters<typeof normalizeAcpSessionState>[0];
		let rawConfigs: Parameters<typeof normalizeAcpSessionState>[1];
		if (this.supportsResume) {
			const resumed = await connection.agent.request("session/resume", {
				sessionId: externalSessionId,
				cwd: this.cwd,
			});
			rawModes = resumed.modes;
			rawConfigs = resumed.configOptions;
		} else if (this.caps.supportsHistoryLoad) {
			this.suppressReplayUpdates = true;
			try {
				const loaded = await connection.agent.request("session/load", {
					sessionId: externalSessionId,
					cwd: this.cwd,
					mcpServers: this.cachedMcpServers,
				});
				rawModes = loaded?.modes;
				rawConfigs = loaded?.configOptions;
			} finally {
				this.suppressReplayUpdates = false;
			}
		} else {
			const created = await connection.agent.request("session/new", {
				cwd: this.cwd,
				mcpServers: this.cachedMcpServers,
			});
			this.externalSessionId = created.sessionId;
			rawModes = created.modes;
			rawConfigs = created.configOptions;
		}

		this.fullAccessLaunch = enableFullAccess;
		const normalized = normalizeAcpSessionState(rawModes, rawConfigs, this.adapter);
		this.modeState = normalized.mode;
		this.modeConfigId = normalized.modeConfigId;
		this.configOptions = normalized.configOptions;

		const activeSessionId = this.externalSessionId ?? externalSessionId;
		await this.applyWireMode(connection, activeSessionId, displayModeId, wireModeId);

		// 若重连后的会话未沿用原模型/思考深度，按之前选中的值补齐
		for (const [configId, value] of previousChoices) {
			const current = this.configOptions.find((opt) => opt.id === configId);
			if (current !== undefined && current.currentValue !== value) {
				await this.setAcpConfigOption(configId, value);
			}
		}
	}

	async setAcpConfigOption(configId: string, value: string): Promise<void> {
		this.assertAlive();
		if (this.connection === undefined || this.externalSessionId === undefined) {
			throw new Error("ACP session is not ready");
		}
		const response = await this.connection.agent.request("session/set_config_option", {
			sessionId: this.externalSessionId,
			configId,
			value,
		});
		const normalized = normalizeAcpSessionState(undefined, response.configOptions, this.adapter);
		if (normalized.mode !== undefined) {
			this.modeState = mergeAcpModeUpdate(this.modeState, normalized.mode, this.adapter);
		}
		if (normalized.modeConfigId !== undefined) {
			this.modeConfigId = normalized.modeConfigId;
		}
		this.configOptions = normalized.configOptions;
		this.emit({ type: "acp_state", mode: this.modeState, configOptions: this.configOptions });
	}

	contextUsage(): ContextUsage | undefined {
		return this.builder.contextUsage;
	}

	contextBreakdown(): ContextBreakdown {
		return emptyAcpContextBreakdown();
	}

	stats(): SessionStats {
		return computeAcpSessionStats(this.id, this.builder.entries, this.contextUsage());
	}

	commands(): SlashCommand[] {
		return [...this.builder.commands];
	}

	entryPage(cursor: string | undefined, limit: number): { entries: Entry[]; nextCursor: string | undefined } {
		return sliceAcpEntryPage(this.builder.entries, cursor, limit);
	}

	entriesAfter(afterEntryId: string | null): { entries: Entry[]; leafId: string | null } {
		return sliceAcpEntriesAfter(this.builder.entries, afterEntryId);
	}

	entryBefore(entryId: string): string | null {
		return findAcpEntryBefore(this.builder.entries, entryId);
	}

	async revertTo(): Promise<string | undefined> {
		throw new Error("ACP agent does not support revertTo");
	}

	leafEntryId(): string | null {
		const entries = this.builder.entries;
		return entries[entries.length - 1]?.id ?? null;
	}

	snapshot(): SessionSnapshot {
		return {
			id: this.id,
			agentId: this.agentId,
			capabilities: this.capabilities,
			...(this.modeState === undefined ? {} : { acpMode: this.modeState }),
			...(this.configOptions.length === 0 ? {} : { acpConfigOptions: this.configOptions }),
			initialization: this.initialization,
			extensionUi: this.uiStateSnapshot(),
			file: this.file,
			cwd: this.cwd,
			name: this.name,
			phase: this.phase,
			maintenance: undefined,
			model: undefined,
			thinkingLevel: "off",
			availableThinkingLevels: [],
			activeToolNames: [],
			queued: { steering: [], followUp: [] },
			contextUsage: this.contextUsage(),
			stats: this.stats(),
			modelFallbackMessage: undefined,
		};
	}

	dispose(): void {
		if (this.disposed) {
			return;
		}
		this.disposed = true;
		this.cancelUi();
		this.listeners.clear();
		this.cleanupConnection();
	}

	private cleanupConnection(): void {
		try {
			this.connection?.close();
		} catch {
			// 关闭连接失败不阻塞进程清理
		}
		this.connection = undefined;
		const child = this.child;
		this.child = undefined;
		terminateAcpProcess(child, KILL_GRACE_MS);
	}

	private setPhase(phase: TurnPhase): void {
		if (this.phase === phase) {
			return;
		}
		this.phase = phase;
		this.emit({ type: "phase", phase, maintenance: undefined });
	}

	private syncIndex(modified?: number): void {
		if (this.externalSessionId === undefined) {
			return;
		}
		this.onIndexSync?.({
			agentId: this.agentId,
			externalSessionId: this.externalSessionId,
			cwd: this.cwd,
			name: this.name,
			...(modified === undefined ? {} : { modified }),
			firstMessage: this.builder.firstUserText(),
		});
	}

	private emit(event: SessionEvent): void {
		for (const listener of [...this.listeners]) {
			try {
				listener(event);
			} catch (error) {
				this.onError?.(error);
			}
		}
	}

	private assertAlive(): void {
		if (this.disposed) {
			throw new Error(`ACP session ${this.id} has been disposed`);
		}
	}
}
