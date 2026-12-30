/**
 * 插件托管的外部代理提供者（`ExternalAgentProvider`）契约与主进程侧 `ManagedAgent` 代理实现。
 *
 * 将外部代理（ACP、原生 SDK、远端 HTTP Agent 等）的全部后端特化逻辑（探测、登录、CLI 启停、
 * 工具归一化、权限解析与流式事件转换）下沉到插件子进程内部执行；主进程仅维护轻量的
 * `RemoteExternalAgent`（实现 `ManagedAgent`）承接本地历史缓存与 `SessionHub` 调度。
 */
import type { McpServer as AcpMcpServer } from "@agentclientprotocol/sdk";
import {
	type AcpConfigOption,
	type AcpModeState,
	type AgentCapabilities,
	type ContextBreakdown,
	type ContextRef,
	type ContextUsage,
	DEFAULT_ACP_CAPABILITIES,
	type Entry,
	type ImageBlock,
	type Maintenance,
	type ModelInfo,
	type ModelRef,
	makeAcpLocator,
	type PromptDisposition,
	type QueueDisposition,
	type QueuedInput,
	type SessionEvent,
	type SessionEventListener,
	type SessionOutlineTurn,
	type SessionSnapshot,
	type SessionStats,
	type SlashCommand,
	type TextMention,
	type ThinkingLevel,
	type ToolInfo,
	type UiResponse,
} from "@facet/protocol";
import { computeAcpSessionStats, emptyAcpContextBreakdown } from "./acp/acp-entries.ts";
import type { ManagedAgent } from "./agent-contract.ts";
import type { QueuedMessageItem } from "./queue-state.ts";
import type { ModelMutationOptions, PromptOptions } from "./types.ts";

/** 插件注册外部代理提供者时上报的静态元信息。 */
export interface ExternalAgentProviderMeta {
	/** 代理稳定标识（全局唯一，禁止占用 `pi`） */
	readonly id: string;
	/** 展示名称 */
	readonly name: string;
	/** 必填图标（安全图片 data URL 或内置线性图标 slug） */
	readonly icon: string;
	/** 可选简介 */
	readonly description?: string;
	/** 未安装或未登录时的指引文案 */
	readonly loginHint?: string;
	/** 代理支持的能力位（缺省按外部 ACP 标准能力填充） */
	readonly capabilities?: Partial<AgentCapabilities>;
}

/** 外部代理探测结果。 */
export interface ExternalAgentProbeResult {
	/** 是否可用 */
	readonly available: boolean;
	/** 不可用时的原因说明 */
	readonly issue?: string;
	/** 可选的探测到的可执行文件路径 */
	readonly binaryPath?: string;
}

/** 外部代理流式推回主进程的事件联合体。 */
export type ExternalAgentEvent =
	| { readonly kind: "sessionEvent"; readonly event: SessionEvent }
	| { readonly kind: "entries"; readonly entries: readonly Entry[]; readonly replace?: boolean }
	| {
			readonly kind: "state";
			readonly patch: {
				readonly isBusy?: boolean;
				readonly isStreaming?: boolean;
				readonly name?: string;
				readonly acpMode?: AcpModeState;
				readonly acpConfigOptions?: readonly AcpConfigOption[];
				readonly contextUsage?: ContextUsage;
				readonly commands?: readonly SlashCommand[];
				readonly externalSessionId?: string;
			};
	  };

/** 单个外部代理会话在主进程侧持有的跨进程控制桥。 */
export interface ExternalAgentSessionBridge {
	/** 外部会话 ID（可选；若创建时才分配，后续通过 state 事件回填） */
	readonly externalSessionId?: string;
	prompt(text: string, options?: PromptOptions): Promise<PromptDisposition>;
	abort(): Promise<void>;
	respondUi?(requestId: string, response: UiResponse): Promise<boolean>;
	setMode?(modeId: string): Promise<void>;
	setConfigOption?(configId: string, value: string): Promise<void>;
	setModel?(ref: ModelRef, options?: ModelMutationOptions): Promise<ModelInfo>;
	setThinkingLevel?(level: ThinkingLevel, options?: ModelMutationOptions): Promise<void>;
	dispose(): Promise<void>;
}

/** 主进程侧注册的外部代理提供者句柄（由插件子进程通过 IPC 驱动）。 */
export interface ExternalAgentProvider {
	readonly meta: ExternalAgentProviderMeta;
	probe(): Promise<ExternalAgentProbeResult>;
	getDraftConfig?(options: {
		cwd: string;
		configId?: string;
		configValue?: string;
	}): Promise<{ mode?: AcpModeState; configOptions: AcpConfigOption[] }>;
	loginStart?(): Promise<{ loginId: string; authUrl?: string }>;
	loginSubmit?(loginId: string, code: string): Promise<ExternalAgentProbeResult>;
	loginCancel?(loginId: string): Promise<void>;
	startSession(options: {
		sessionId: string;
		externalSessionId?: string;
		cwd: string;
		name?: string;
		automation?: boolean;
		mcpServers?: readonly AcpMcpServer[];
		onEvent: (event: ExternalAgentEvent) => void;
	}): Promise<ExternalAgentSessionBridge>;
}

const DEFAULT_EXTERNAL_CAPABILITIES: AgentCapabilities = { ...DEFAULT_ACP_CAPABILITIES };

/** 构造 `RemoteExternalAgent` 的参数。 */
export interface RemoteExternalAgentOptions {
	readonly id: string;
	readonly cwd: string;
	readonly name?: string;
	readonly externalSessionId?: string;
	readonly automation?: boolean;
	readonly mcpServers?: readonly AcpMcpServer[];
	readonly provider: ExternalAgentProvider;
	readonly onIndexSync?: (info: {
		locator: string;
		agentId: string;
		externalSessionId: string;
		cwd: string;
		name?: string;
		firstMessage?: string;
		modified: number;
	}) => void;
	readonly onError?: (error: unknown) => void;
}

/**
 * 主进程侧的外部代理 `ManagedAgent` 代理实现。
 *
 * 本地缓存历史条目与运行态快照供 `SessionHub` 同步查询，所有控制面调用通过
 * `ExternalAgentSessionBridge` 异步转发至插件子进程执行。
 */
export class RemoteExternalAgent implements ManagedAgent {
	readonly id: string;
	readonly agentId: string;
	readonly capabilities: AgentCapabilities;

	private readonly cwd: string;
	private readonly provider: ExternalAgentProvider;
	private readonly automation: boolean;
	private readonly mcpServers: readonly AcpMcpServer[];
	private readonly onIndexSync: RemoteExternalAgentOptions["onIndexSync"];
	private readonly onError: RemoteExternalAgentOptions["onError"];
	private readonly listeners = new Set<SessionEventListener>();

	private externalSessionId: string;
	private sessionName: string | undefined;
	private firstMessage: string | undefined;
	private busy = false;
	private streaming = false;
	private acpMode: AcpModeState | undefined;
	private acpConfigOptions: AcpConfigOption[] = [];
	private usage: ContextUsage | undefined;
	private slashCommands: SlashCommand[] = [];
	private entries: Entry[] = [];
	private bridge: ExternalAgentSessionBridge | undefined;
	private initPromise: Promise<void> | undefined;
	private disposed = false;

	constructor(options: RemoteExternalAgentOptions) {
		this.id = options.id;
		this.agentId = options.provider.meta.id;
		this.cwd = options.cwd;
		this.sessionName = options.name;
		this.externalSessionId = options.externalSessionId ?? options.id;
		this.automation = options.automation === true;
		this.mcpServers = options.mcpServers ?? [];
		this.provider = options.provider;
		this.onIndexSync = options.onIndexSync;
		this.onError = options.onError;
		this.capabilities = {
			...DEFAULT_EXTERNAL_CAPABILITIES,
			...options.provider.meta.capabilities,
		};
	}

	get file(): string {
		return makeAcpLocator(this.agentId, this.externalSessionId);
	}

	get name(): string | undefined {
		return this.sessionName;
	}

	get isBusy(): boolean {
		return this.busy;
	}

	get isStreaming(): boolean {
		return this.streaming;
	}

	get pendingPromptCount(): number {
		return 0;
	}

	get currentMaintenance(): Maintenance | undefined {
		return undefined;
	}

	async initialize(): Promise<void> {
		if (this.bridge !== undefined) {
			return;
		}
		if (this.initPromise !== undefined) {
			return await this.initPromise;
		}
		this.initPromise = (async () => {
			const bridge = await this.provider.startSession({
				sessionId: this.id,
				externalSessionId: this.externalSessionId,
				cwd: this.cwd,
				name: this.sessionName,
				automation: this.automation,
				mcpServers: this.mcpServers,
				onEvent: (event) => this.handleProviderEvent(event),
			});
			if (this.disposed) {
				await bridge.dispose().catch(() => undefined);
				return;
			}
			this.bridge = bridge;
			if (bridge.externalSessionId !== undefined && bridge.externalSessionId.length > 0) {
				this.externalSessionId = bridge.externalSessionId;
			}
			this.syncIndex();
		})();
		try {
			await this.initPromise;
		} finally {
			this.initPromise = undefined;
		}
	}

	respondUi(requestId: string, response: UiResponse): boolean {
		if (this.bridge?.respondUi === undefined) {
			return false;
		}
		void this.bridge.respondUi(requestId, response).catch((error) => this.onError?.(error));
		return true;
	}

	cancelUi(): void {}

	subscribe(listener: SessionEventListener): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	async prompt(text: string, options?: PromptOptions): Promise<PromptDisposition> {
		await this.initialize();
		if (this.bridge === undefined) {
			throw new Error(`External agent session is disposed: ${this.id}`);
		}
		if (this.firstMessage === undefined && text.trim().length > 0) {
			this.firstMessage = text.trim().slice(0, 200);
			this.syncIndex();
		}
		this.busy = true;
		try {
			return await this.bridge.prompt(text, options);
		} finally {
			this.busy = false;
			this.streaming = false;
			this.syncIndex();
		}
	}

	async steer(
		_text: string,
		_images?: ImageBlock[],
		_refs?: readonly ContextRef[],
		_mentions?: readonly TextMention[],
	): Promise<QueueDisposition> {
		throw new Error(`Agent '${this.agentId}' does not support steering`);
	}

	async followUp(
		_text: string,
		_images?: ImageBlock[],
		_refs?: readonly ContextRef[],
		_mentions?: readonly TextMention[],
	): Promise<QueueDisposition> {
		throw new Error(`Agent '${this.agentId}' does not support follow-up queue`);
	}

	async abort(): Promise<QueuedMessageItem[]> {
		await this.bridge?.abort();
		this.busy = false;
		this.streaming = false;
		return [];
	}

	demoteSteering(): void {}

	clearQueue(): QueuedInput {
		return { steering: [], followUp: [] };
	}

	async promoteFollowUp(_index: number): Promise<void> {}

	removeFollowUp(_index: number): void {}

	setName(name: string): void {
		this.sessionName = name;
		this.syncIndex();
	}

	async compact(_customInstructions?: string): Promise<void> {
		throw new Error(`Agent '${this.agentId}' does not support compaction`);
	}

	async setModel(ref: ModelRef, options?: ModelMutationOptions): Promise<ModelInfo> {
		if (this.bridge?.setModel === undefined) {
			throw new Error(`Agent '${this.agentId}' does not support model selection`);
		}
		return await this.bridge.setModel(ref, options);
	}

	setThinkingLevel(level: ThinkingLevel, options?: ModelMutationOptions): void {
		if (this.bridge?.setThinkingLevel !== undefined) {
			void this.bridge.setThinkingLevel(level, options).catch((error) => this.onError?.(error));
		}
	}

	tools(): ToolInfo[] {
		return [];
	}

	setActiveTools(_names: string[]): void {}

	async setAcpMode(modeId: string): Promise<void> {
		await this.initialize();
		await this.bridge?.setMode?.(modeId);
	}

	async setAcpConfigOption(configId: string, value: string): Promise<void> {
		await this.initialize();
		await this.bridge?.setConfigOption?.(configId, value);
	}

	contextUsage(): ContextUsage | undefined {
		return this.usage;
	}

	contextBreakdown(): ContextBreakdown {
		return emptyAcpContextBreakdown();
	}

	stats(): SessionStats {
		return computeAcpSessionStats(this.id, this.entries, this.usage);
	}

	commands(): SlashCommand[] {
		return [...this.slashCommands];
	}

	entryPage(
		cursor: string | undefined,
		limit: number,
		direction: "older" | "newer" = "older",
	): { entries: Entry[]; nextCursor: string | undefined } {
		const size = Math.max(1, Math.trunc(limit));
		if (direction === "newer") {
			const idx = cursor === undefined ? -1 : this.entries.findIndex((e) => e.id === cursor);
			const start = idx < 0 ? 0 : idx + 1;
			const slice = this.entries.slice(start, start + size);
			const nextCursor = start + size < this.entries.length ? slice.at(-1)?.id : undefined;
			return { entries: slice, nextCursor };
		}
		if (cursor === undefined) {
			const start = Math.max(0, this.entries.length - size);
			return {
				entries: this.entries.slice(start),
				nextCursor: start > 0 ? this.entries[start]?.id : undefined,
			};
		}
		const idx = this.entries.findIndex((e) => e.id === cursor);
		if (idx < 0) {
			throw new Error(`Unknown entry cursor: ${cursor}`);
		}
		const start = Math.max(0, idx - size);
		return {
			entries: this.entries.slice(start, idx),
			nextCursor: start > 0 ? this.entries[start]?.id : undefined,
		};
	}

	entryWindow(
		anchorEntryId: string,
		before: number,
		after: number,
	): { entries: Entry[]; olderCursor: string | undefined; newerCursor: string | undefined } {
		const idx = this.entries.findIndex((e) => e.id === anchorEntryId);
		if (idx < 0) {
			throw new Error(`Unknown entry: ${anchorEntryId}`);
		}
		const start = Math.max(0, idx - Math.max(0, before));
		const end = Math.min(this.entries.length, idx + Math.max(0, after) + 1);
		return {
			entries: this.entries.slice(start, end),
			olderCursor: start > 0 ? this.entries[start]?.id : undefined,
			newerCursor: end < this.entries.length ? this.entries[end - 1]?.id : undefined,
		};
	}

	sessionOutline(): SessionOutlineTurn[] {
		return [];
	}

	entriesAfter(afterEntryId: string | null): { entries: Entry[]; leafId: string | null } {
		const leafId = this.entries.at(-1)?.id ?? null;
		if (afterEntryId === null) {
			return { entries: [...this.entries], leafId };
		}
		const idx = this.entries.findIndex((e) => e.id === afterEntryId);
		if (idx < 0) {
			return { entries: [...this.entries], leafId };
		}
		return { entries: this.entries.slice(idx + 1), leafId };
	}

	entryBefore(entryId: string): string | null {
		const idx = this.entries.findIndex((e) => e.id === entryId);
		return idx > 0 ? (this.entries[idx - 1]?.id ?? null) : null;
	}

	async revertTo(_entryId: string): Promise<string | undefined> {
		throw new Error(`Agent '${this.agentId}' does not support revert`);
	}

	leafEntryId(): string | null {
		return this.entries.at(-1)?.id ?? null;
	}

	snapshot(): SessionSnapshot {
		return {
			id: this.id,
			agentId: this.agentId,
			capabilities: this.capabilities,
			...(this.acpMode === undefined ? {} : { acpMode: this.acpMode }),
			...(this.acpConfigOptions.length === 0 ? {} : { acpConfigOptions: this.acpConfigOptions }),
			initialization: this.bridge !== undefined ? { kind: "ready" } : { kind: "starting" },
			file: this.file,
			cwd: this.cwd,
			name: this.sessionName,
			phase: this.busy || this.streaming ? "running" : "idle",
			maintenance: undefined,
			model: undefined,
			thinkingLevel: "off",
			availableThinkingLevels: [],
			activeToolNames: [],
			queued: { steering: [], followUp: [] },
			contextUsage: this.usage,
			stats: this.stats(),
			modelFallbackMessage: undefined,
		};
	}

	dispose(): void {
		if (this.disposed) {
			return;
		}
		this.disposed = true;
		this.listeners.clear();
		const bridge = this.bridge;
		this.bridge = undefined;
		if (bridge !== undefined) {
			void bridge.dispose().catch((error) => this.onError?.(error));
		}
	}

	private handleProviderEvent(event: ExternalAgentEvent): void {
		if (this.disposed) {
			return;
		}
		if (event.kind === "entries") {
			if (event.replace) {
				this.entries = [...event.entries];
			} else {
				this.entries.push(...event.entries);
			}
			this.syncIndex();
			return;
		}
		if (event.kind === "state") {
			const patch = event.patch;
			if (patch.isBusy !== undefined) this.busy = patch.isBusy;
			if (patch.isStreaming !== undefined) this.streaming = patch.isStreaming;
			if (patch.name !== undefined) this.sessionName = patch.name;
			if (patch.acpMode !== undefined) this.acpMode = patch.acpMode;
			if (patch.acpConfigOptions !== undefined) this.acpConfigOptions = [...patch.acpConfigOptions];
			if (patch.contextUsage !== undefined) this.usage = patch.contextUsage;
			if (patch.commands !== undefined) this.slashCommands = [...patch.commands];
			if (patch.externalSessionId !== undefined && patch.externalSessionId.length > 0) {
				this.externalSessionId = patch.externalSessionId;
			}
			this.syncIndex();
			return;
		}
		for (const listener of this.listeners) {
			try {
				listener(event.event);
			} catch (error) {
				this.onError?.(error);
			}
		}
	}

	private syncIndex(): void {
		this.onIndexSync?.({
			locator: this.file,
			agentId: this.agentId,
			externalSessionId: this.externalSessionId,
			cwd: this.cwd,
			...(this.sessionName === undefined ? {} : { name: this.sessionName }),
			...(this.firstMessage === undefined ? {} : { firstMessage: this.firstMessage }),
			modified: Date.now(),
		});
	}
}
