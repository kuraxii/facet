import type {
	AgentSession,
	AgentSessionEvent,
	ModelRuntime,
	SessionEntry,
	SessionManager,
} from "@earendil-works/pi-coding-agent";
import {
	type ContextBreakdown,
	type ContextRef,
	type ContextUsage,
	type Entry,
	type ImageBlock,
	type Maintenance,
	type McpSessionServerStatus,
	type Message,
	type ModelInfo,
	type ModelRef,
	PI_AGENT_CAPABILITIES,
	PI_AGENT_ID,
	type PromptDisposition,
	type QueueDisposition,
	type QueuedInput,
	type SessionEvent,
	type SessionEventListener,
	type SessionInitialization,
	type SessionOutlineTurn,
	type SessionSnapshot,
	type SessionStats,
	type SlashCommand,
	type TextMention,
	type ThinkingLevel,
	type ToolInfo,
	type TurnPhase,
	type UiResponse,
} from "@facet/protocol";
import { isBuiltinSkillFile } from "./builtin-skills.ts";
import { buildContextBreakdown, type ContextObserverState } from "./context-breakdown/index.ts";
import { toMessage, toMessages, toModelInfo } from "./convert.ts";
import {
	collectCommittedEntries,
	createPendingEntrySeqTracker,
	resetPendingEntrySeqTracker,
	toEntry,
	trackStartedMessage,
} from "./entry-commit.ts";
import {
	reduceTurnState,
	sameTurnState,
	type TurnInput,
	type TurnState,
	toSessionEvents,
	turnFailure,
} from "./events.ts";
import type { ExtensionUi } from "./extension-ui.ts";
import { type BranchSnapshot, branchSnapshot, pageOf } from "./paging.ts";
import {
	attachTurnContextToEntry,
	attachTurnContextToMessage,
	buildTurnContextPayload,
	FACET_CONTEXT_ENTRY_TYPE,
	rawUserTextOf,
	readTurnContextByEntryId,
	type TurnContextObserver,
	type TurnContextPayload,
} from "./pi-turn-context.ts";
import {
	mergeClearedSteering,
	mergeQueuedTurns,
	partitionSteeringMirror,
	type QueuedMessageItem,
	syncSteeringMirror,
} from "./queue-state.ts";
import { buildSessionOutline, sliceEntriesWindow, sliceNewerEntries } from "./session-outline.ts";
import { stripImageIdentity } from "./turn-context.ts";
import type { ModelMutationOptions, PromptOptions } from "./types.ts";

/** entriesAfter 一次允许回溯的最大条目数。 */
const MAX_ENTRIES_AFTER = 2_000;

/** 构造 PiAgent 所需的会话与共享资源。 */
export interface PiAgentContext {
	/** 已建好的 pi 会话 */
	session: AgentSession;
	/** 进程内共享的模型运行时 */
	modelRuntime: ModelRuntime;
	/** 恢复会话时模型回退的提示 */
	modelFallbackMessage?: string;
	/** 扩展加载期的错误与警告，格式为「路径: 说明」 */
	extensionIssues?: string[];
	/** 重载后读取最新扩展错误与警告 */
	readExtensionIssues?: () => string[];
	/** 重载完成、广播工具状态之前执行的收尾钩子（例如重新剔除自动化会话的破坏性工具） */
	onAfterReload?: () => void;
	/** 内部错误上报，主要是事件监听器抛出的错误 */
	onError?: (error: unknown) => void;
	/** 当前会话的交互请求所有者。 */
	ui?: ExtensionUi;
	/** 扩展初始化入口，登记之后才启动。 */
	initialize?: () => Promise<void>;
	/** 运行期上下文观察态，用于补充 hiddenTools 与 forcedPrompt 信息。 */
	contextObserver?: Readonly<ContextObserverState>;
	/** 结构化上下文注入桥接，用于把本轮未落盘上下文交给 `context` 扩展钩子。 */
	turnContext?: TurnContextObserver;
	/** 会话内 MCP 服务器状态来源。 */
	mcpStatus?: {
		/** 当前各服务器的运行期状态 */
		snapshot(): McpSessionServerStatus[];
		/** 订阅状态变化，返回取消订阅函数 */
		subscribe(listener: () => void): () => void;
	};
}

/**
 * 图形界面自己实现的基础命令。
 *
 * 只列真的能用的命令：模型与思考档位在输入区芯片切换，会话改名走侧栏菜单；别的内置命令
 * （`/tree`、`/export`、`/login` 之类）属于终端交互，列出来点了也没反应。
 */
export const FACET_COMMANDS: readonly SlashCommand[] = [
	{
		name: "compact",
		description: "Summarize earlier history to free context",
		source: "builtin",
		handler: "facet",
	},
];

/** 包内会话引用表：供工厂克隆活动分支条目而不把 SDK 类型挂到 `PiAgent` 公共方法上。 */
const AGENT_SESSIONS = new WeakMap<object, AgentSession>();

/**
 * 深拷贝一份会话的活动分支条目，用作另一份会话的起步上下文。
 *
 * 取的是 `buildContextEntries()` 而不是整条分支：压缩之前的历史不该跟着继承，否则临时会话
 * 一开始就超上下文。条目 id 原样保留，调用方据此定位继承段的边界。
 *
 * 只有 Pi 会话在引用表里；其他后端（ACP）没有本地条目树，返回 `undefined` 由调用方决定
 * 怎么拒绝。
 */
export function cloneContextEntries(sessionManager: SessionManager): SessionEntry[] {
	return structuredClone(sessionManager.buildContextEntries());
}

/** 包内桥接：深拷贝 PiAgent 当前活动分支的底层条目，用于无盘派生临时会话。 */
export function cloneAgentBranchEntries(agent: object): SessionEntry[] | undefined {
	const session = AGENT_SESSIONS.get(agent);
	return session === undefined ? undefined : cloneContextEntries(session.sessionManager);
}

export class PiAgent {
	/** 会话 id，与持久化文件里的会话 id 一致 */
	readonly id: string;
	/** 所属代理后端标识 */
	readonly agentId = PI_AGENT_ID;
	/** 原生 Pi 会话能力集合 */
	readonly capabilities = PI_AGENT_CAPABILITIES;
	/** 会话的工作目录，创建后不再变化 */
	readonly cwd: string;
	private readonly session: AgentSession;
	private readonly modelRuntime: ModelRuntime;
	private readonly modelFallbackMessage: string | undefined;
	private extensionIssues: string[];
	private readonly readExtensionIssues: (() => string[]) | undefined;
	private readonly onAfterReload: (() => void) | undefined;
	private readonly onError: ((error: unknown) => void) | undefined;
	private readonly listeners = new Set<SessionEventListener>();
	private readonly unsubscribeSession: () => void;
	/** 本轮的生命周期与维护动作，只在变化时对外发事件；变更一律经 `dispatchTurn` */
	private turnState: TurnState = { phase: "idle", maintenance: undefined };
	private disposed = false;
	private readonly ui: ExtensionUi | undefined;
	/** 最后一个 turn 的失败原因，turnFinished 到达时取走 */
	private lastTurnFailure: string | undefined;
	private readonly initializeExtensions: (() => Promise<void>) | undefined;
	private initialization: SessionInitialization;
	private initializationPromise: Promise<void> | undefined;
	private readonly stopUi: (() => void) | undefined;
	private readonly contextObserver: Readonly<ContextObserverState> | undefined;
	private readonly turnContext: TurnContextObserver | undefined;
	private readonly mcpStatus: PiAgentContext["mcpStatus"];
	private mcpServers: McpSessionServerStatus[];
	private readonly stopMcp: (() => void) | undefined;
	/** 活动分支快照，叶子变化时重建 */
	private branch: BranchSnapshot | undefined;
	/** 由 Facet 持有的待发后续消息（本轮结束后统一合并发出，支持图片与结构化引用一起携带） */
	private followUpQueue: QueuedMessageItem[] = [];
	/** 已交给 pi SDK 的待插话消息镜像（保留图片身份与引用，供退回与 abort 回收） */
	private steeringQueue: QueuedMessageItem[] = [];
	/** 刚被 SDK 取出准备依次触发 `message_start` 的插话项 */
	private deliveringSteering: QueuedMessageItem[] = [];
	/** `prompt(..., { streamingBehavior: "steer" })` 在同步入队瞬间附带的图片、引用与偏移 */
	private pendingPromptSteer:
		| {
				readonly images?: ImageBlock[];
				readonly refs?: readonly ContextRef[];
				readonly mentions?: readonly TextMention[];
		  }
		| undefined;
	/** 正常启动的一轮尚未绑定到 `message_start` 用户消息的上下文载荷 */
	private pendingTurnContext: TurnContextPayload | undefined;
	/** 已启动但尚未落盘完成的用户消息上下文，供 `message_start` / `message_end` 配对使用 */
	private readonly inFlightUserContexts = new WeakMap<object, TurnContextPayload>();
	/** `message_end` 先于 `SessionManager.appendMessage` 触发时暂存，待 `flushCommittedEntries` 落盘后补写 `facet:context` */
	private pendingContextCommits: Array<{
		readonly message: object;
		readonly timestamp: number | undefined;
		readonly rawText: string;
		readonly payload: TurnContextPayload;
	}> = [];
	/** 已对外同步过的最新持久化叶子 id，用来增量取出刚写盘的条目 */
	private lastCommittedLeafId: string | null;
	/** 本会话内 `message_start` 的递增序号，与投影层的 `m*` 标识一一对应 */
	private messageSeq = 0;
	/** 按消息角色/工具调用 ID 追踪尚未落盘认领的流式消息序号 */
	private readonly pendingEntrySeqs = createPendingEntrySeqTracker();
	/** 是否已安排微任务补发刚落盘的条目 */
	private commitFlushScheduled = false;

	/** 构造后立即订阅，保证首次 prompt 之前的运行不会漏事件。 */
	constructor(context: PiAgentContext) {
		this.session = context.session;
		AGENT_SESSIONS.set(this, context.session);
		this.modelRuntime = context.modelRuntime;
		this.modelFallbackMessage = context.modelFallbackMessage;
		this.extensionIssues = context.extensionIssues ?? [];
		this.readExtensionIssues = context.readExtensionIssues;
		this.onAfterReload = context.onAfterReload;
		this.onError = context.onError;
		this.ui = context.ui;
		this.contextObserver = context.contextObserver;
		this.turnContext = context.turnContext;
		this.initializeExtensions = context.initialize;
		this.initialization = context.initialize === undefined ? { kind: "ready" } : { kind: "starting" };
		this.stopUi = this.ui?.subscribe((ui) => this.emit({ type: "ui", ui }));
		this.mcpStatus = context.mcpStatus;
		this.mcpServers = context.mcpStatus?.snapshot() ?? [];
		this.stopMcp = context.mcpStatus?.subscribe(() => this.emitMcpState());
		this.id = this.session.sessionId;
		this.cwd = this.session.sessionManager.getCwd();
		this.lastCommittedLeafId = this.session.sessionManager.getLeafId();
		this.unsubscribeSession = this.session.subscribe((event) => {
			this.handleSessionEvent(event);
		});
	}

	/** 会话文件路径，内存会话为空 */
	get file(): string | undefined {
		return this.session.sessionFile;
	}

	/** 会话展示名，未命名或名字被清空时为空 */
	get name(): string | undefined {
		const name = this.session.sessionName;
		return typeof name === "string" && name.trim().length > 0 ? name : undefined;
	}

	/** 当前生效的系统提示词，含尚未发送给模型的部分 */
	get systemPrompt(): string {
		return this.session.systemPrompt;
	}

	/** 本轮的生命周期 */
	get currentPhase(): TurnPhase {
		return this.turnState.phase;
	}

	/** 与本轮并行的维护动作 */
	get currentMaintenance(): Maintenance | undefined {
		return this.turnState.maintenance;
	}

	/** 恢复会话时模型回退的提示，需要展示给用户 */
	get fallbackNotice(): string | undefined {
		return this.modelFallbackMessage;
	}

	/** 扩展加载期的错误与警告 */
	get issues(): readonly string[] {
		return this.extensionIssues;
	}

	get isStreaming(): boolean {
		return this.session.isStreaming;
	}

	get isCompacting(): boolean {
		return this.session.isCompacting;
	}

	/** 待答的扩展交互数。主机据此判「需要输入」，与「在不在忙」分开看。 */
	get pendingPromptCount(): number {
		return this.ui?.snapshot().prompts.length ?? 0;
	}

	/** 会话仍在推进:本轮未回到 idle,或有维护动作在跑。 */
	get isBusy(): boolean {
		return (
			this.initialization.kind === "starting" ||
			this.turnState.phase !== "idle" ||
			this.turnState.maintenance !== undefined ||
			(this.ui?.snapshot().prompts.length ?? 0) > 0
		);
	}

	/** 初始化扩展；可在等待交互时继续订阅与应答，多次调用共用一次执行。 */
	initialize(): Promise<void> {
		this.assertAlive();
		if (this.initializeExtensions === undefined) return Promise.resolve();
		this.initializationPromise ??= this.runInitialization();
		return this.initializationPromise;
	}

	private async runInitialization(): Promise<void> {
		try {
			await this.initializeExtensions?.();
			this.assertAlive();
			this.initialization = { kind: "ready" };
		} catch (error) {
			if (this.disposed) return;
			this.initialization = {
				kind: "failed",
				message: error instanceof Error ? error.message : String(error),
			};
			this.ui?.cancel();
			this.emit({ type: "initialized", initialization: this.initialization });
			throw error;
		}
		this.emit({ type: "initialized", initialization: this.initialization });
		// 扩展初始化阶段可能新注册 MCP/扩展工具，就绪后推送一次最新工具清单与诊断
		this.emitToolsState();
	}

	/** 独立于常规操作队列消费应答，防止等待交互的操作阻塞自身。 */
	respondUi(requestId: string, response: UiResponse): boolean {
		this.assertAlive();
		return this.ui?.respond(requestId, response) ?? false;
	}

	/** 取消当前操作留下的全部交互。 */
	cancelUi(): void {
		this.ui?.cancel();
	}

	/** 订阅事件，返回取消订阅函数。多个订阅方互不影响。 */
	subscribe(listener: SessionEventListener): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	/**
	 * 发送用户消息。
	 *
	 * 会话正在运行时必须指定投递方式，缺省直接拒绝，避免消息去向不明。
	 * 返回值说明这次输入是被扩展消费、排队，还是开启了运行。
	 *
	 * 运行一旦开始就立即返回，不等整轮结束：回合的后续进展由事件推送，运行开始之后才出现
	 * 的失败无法再回执，改发一条 notice。这样同一会话的其它动作不会被整轮阻塞，停止请求
	 * 也能落在运行期而不必排在回合之后。
	 */
	async prompt(text: string, options: PromptOptions = {}): Promise<PromptDisposition> {
		await this.initialize();
		this.assertAlive();
		this.ui?.resume();
		if (this.session.isStreaming && !options.streamingBehavior) {
			throw new Error("prompt rejected: the session is streaming and no streamingBehavior was given");
		}
		if (this.session.isStreaming && options.streamingBehavior === "followUp") {
			this.followUpQueue.push({
				text,
				...(options.images === undefined || options.images.length === 0 ? {} : { images: options.images }),
				...(options.refs === undefined || options.refs.length === 0 ? {} : { refs: options.refs }),
				...(options.mentions === undefined || options.mentions.length === 0
					? {}
					: { mentions: options.mentions }),
			});
			this.emitQueue();
			return "queued";
		}
		// 运行开始之前就置成 starting:界面立刻看到忙碌,空闲回收也会等到这一段落定
		this.dispatchTurn({ kind: "prompt_requested", streaming: this.session.isStreaming });
		let disposition: PromptDisposition | undefined;
		let acceptRun!: (value: PromptDisposition) => void;
		const started = new Promise<PromptDisposition>((resolve) => {
			acceptRun = resolve;
		});
		const hadPendingSteer = this.session.isStreaming && options.streamingBehavior === "steer";
		if (
			hadPendingSteer &&
			((options.images !== undefined && options.images.length > 0) ||
				(options.refs !== undefined && options.refs.length > 0) ||
				(options.mentions !== undefined && options.mentions.length > 0))
		) {
			this.pendingPromptSteer = {
				...(options.images !== undefined && options.images.length > 0 ? { images: options.images } : {}),
				...(options.refs !== undefined && options.refs.length > 0 ? { refs: options.refs } : {}),
				...(options.mentions !== undefined && options.mentions.length > 0
					? { mentions: options.mentions }
					: {}),
			};
		}
		const normalTurnContext = hadPendingSteer
			? undefined
			: buildTurnContextPayload(options.refs, options.images, options.mentions);
		if (normalTurnContext !== undefined) {
			this.pendingTurnContext = normalTurnContext;
		}
		const run = this.session.prompt(text, {
			images: stripImageIdentity(options.images),
			streamingBehavior: options.streamingBehavior,
			preflightResult: (value) => {
				if (
					value !== "started" &&
					normalTurnContext !== undefined &&
					this.pendingTurnContext === normalTurnContext
				) {
					this.pendingTurnContext = undefined;
				}
				if (value === "started" && this.ui?.isCancelled) {
					// input hook 等待期间尚无模型运行；启动回执处再次传递停止信号。
					void this.session.abort();
				}
				disposition = value;
				acceptRun(value);
			},
		});
		// 启动之前的失败要回给调用方；启动之后的失败已经无法回执
		const failure: Promise<Error | undefined> = run.then(
			() => undefined,
			(error: unknown) => (error instanceof Error ? error : new Error(String(error))),
		);
		const first = await Promise.race([
			started.then((value) => ({ kind: "accepted" as const, value })),
			failure.then((error) => ({ kind: "failed" as const, error })),
		]);
		if (hadPendingSteer) {
			this.pendingPromptSteer = undefined;
		}
		if (first.kind === "failed") {
			if (normalTurnContext !== undefined && this.pendingTurnContext === normalTurnContext) {
				this.pendingTurnContext = undefined;
			}
			// 没能进入运行,阶段退回空闲
			this.dispatchTurn({ kind: "command_finally", streaming: this.session.isStreaming });
			if (first.error === undefined) {
				return disposition ?? "started";
			}
			throw first.error;
		}
		if (first.value !== "started") {
			// 被扩展消费或排队,这一轮没有开始
			this.dispatchTurn({ kind: "command_finally", streaming: this.session.isStreaming });
		}
		void failure.then((error) => {
			if (error !== undefined && first.value === "started") {
				this.emit({ type: "notice", level: "error", message: error.message });
			}
		});
		return first.value;
	}

	/** 排队一条消息，在当前助手回合的工具调用执行完后插入。 */
	async steer(
		text: string,
		images?: ImageBlock[],
		refs?: readonly ContextRef[],
		mentions?: readonly TextMention[],
	): Promise<QueueDisposition> {
		this.ui?.resume();
		const entry: QueuedMessageItem = {
			text,
			...(images === undefined || images.length === 0 ? {} : { images }),
			...(refs === undefined || refs.length === 0 ? {} : { refs }),
			...(mentions === undefined || mentions.length === 0 ? {} : { mentions }),
		};
		this.steeringQueue.push(entry);
		try {
			return await this.session.steer(text, stripImageIdentity(images));
		} catch (error) {
			const idx = this.steeringQueue.lastIndexOf(entry);
			if (idx >= 0) {
				this.steeringQueue.splice(idx, 1);
			}
			throw error;
		}
	}

	/** 排队一条消息，在本轮全部工作完成后插入。 */
	async followUp(
		text: string,
		images?: ImageBlock[],
		refs?: readonly ContextRef[],
		mentions?: readonly TextMention[],
	): Promise<QueueDisposition> {
		this.ui?.resume();
		if (this.session.isStreaming) {
			this.followUpQueue.push({
				text,
				...(images === undefined || images.length === 0 ? {} : { images }),
				...(refs === undefined || refs.length === 0 ? {} : { refs }),
				...(mentions === undefined || mentions.length === 0 ? {} : { mentions }),
			});
			this.emitQueue();
			return "queued";
		}
		return await this.session.followUp(text, stripImageIdentity(images));
	}

	/**
	 * 中止当前操作并等待会话空闲。
	 *
	 * 中止前先排空所有尚未被模型消费的插话与后续排队内容并返回给发起方，避免继续在
	 * 后台被消费或静默丢失。
	 */
	async abort(): Promise<QueuedMessageItem[]> {
		const reclaimed = this.drainAllQueued();
		this.cancelUi();
		this.dispatchTurn({ kind: "abort_requested" });
		try {
			await this.session.abort();
		} finally {
			// turnFinished 先到的话这里已经是 idle，转移函数原样返回，不会把阶段推回去
			this.dispatchTurn({ kind: "command_finally", streaming: this.session.isStreaming });
		}
		return reclaimed;
	}

	/** 等待会话空闲，不中止正在执行的操作。 */
	async waitForIdle(): Promise<void> {
		await this.session.waitForIdle();
	}

	/** 排空全部待插话与待后续消息（含图片附件），供 abort 时退回输入框。 */
	private drainAllQueued(): QueuedMessageItem[] {
		const cleared = this.session.clearQueue();
		const steering = mergeClearedSteering(this.steeringQueue, cleared.steering);
		const sdkFollowUp = cleared.followUp.map((text): QueuedMessageItem => ({ text }));
		const followUp = [...sdkFollowUp, ...this.followUpQueue];
		this.steeringQueue = [];
		this.deliveringSteering = [];
		this.followUpQueue = [];
		if (steering.length > 0 || followUp.length > 0) {
			this.emitQueue();
		}
		return [...steering, ...followUp];
	}

	/** 将全部待插话消息撤回并放回后续排队列表头部，保留图片与顺序。 */
	demoteSteering(): void {
		const cleared = this.session.clearQueue();
		const demoted = mergeClearedSteering(this.steeringQueue, cleared.steering);
		const sdkFollowUp = cleared.followUp.map((text): QueuedMessageItem => ({ text }));
		this.steeringQueue = [];
		if (demoted.length === 0 && sdkFollowUp.length === 0) {
			return;
		}
		this.followUpQueue = [...demoted, ...sdkFollowUp, ...this.followUpQueue];
		this.emitQueue();
	}

	/** 清空排队并返回其中内容，供界面还原到输入框。 */
	clearQueue(): QueuedInput {
		const cleared = this.session.clearQueue();
		const followUp = this.followUpQueue.map((item) => item.text);
		this.steeringQueue = [];
		this.deliveringSteering = [];
		this.followUpQueue = [];
		this.emitQueue();
		return {
			steering: [...cleared.steering],
			followUp: [...cleared.followUp, ...followUp],
		};
	}

	/** 将指定索引的后续排队消息转为插话立即发送（空闲时直接开启新回合）。 */
	async promoteFollowUp(index: number): Promise<void> {
		if (index < 0 || index >= this.followUpQueue.length) {
			return;
		}
		const [item] = this.followUpQueue.splice(index, 1);
		if (item === undefined) {
			return;
		}
		this.emitQueue();
		if (this.session.isStreaming) {
			await this.steer(item.text, item.images, item.refs, item.mentions);
			return;
		}
		await this.prompt(item.text, {
			...(item.images === undefined ? {} : { images: item.images }),
			...(item.refs === undefined ? {} : { refs: item.refs }),
			...(item.mentions === undefined ? {} : { mentions: item.mentions }),
		});
	}

	/** 从后续排队消息中移除指定索引的条目。 */
	removeFollowUp(index: number): void {
		if (index < 0 || index >= this.followUpQueue.length) {
			return;
		}
		this.followUpQueue.splice(index, 1);
		this.emitQueue();
	}

	queued(): QueuedInput {
		return {
			steering: [...this.session.getSteeringMessages()],
			followUp: [...this.session.getFollowUpMessages(), ...this.followUpQueue.map((item) => item.text)],
		};
	}

	private emitQueue(): void {
		const snapshot = this.queued();
		this.emit({ type: "queue", steering: snapshot.steering, followUp: snapshot.followUp });
	}

	/** 切换模型。pi 不发模型变更事件，这里主动补发，保证订阅方只有一个状态来源。 */
	async setModel(ref: ModelRef, options: ModelMutationOptions = {}): Promise<ModelInfo> {
		const model = this.modelRuntime.getModel(ref.provider, ref.id);
		if (!model) {
			throw new Error(`unknown model: ${ref.provider}/${ref.id}`);
		}
		await this.session.setModel(model, { persist: options.persist });
		const info = toModelInfo(model);
		this.emit({ type: "model", model: info, availableThinkingLevels: this.availableThinkingLevels() });
		return info;
	}

	/** 在可用模型间循环切换。只有一个可用模型时返回空，界面据此关闭循环入口。 */
	async cycleModel(
		direction: "forward" | "backward" = "forward",
		options: ModelMutationOptions = {},
	): Promise<ModelInfo | undefined> {
		const result = await this.session.cycleModel(direction, { persist: options.persist });
		if (!result) {
			return undefined;
		}
		const info = toModelInfo(result.model);
		this.emit({ type: "model", model: info, availableThinkingLevels: this.availableThinkingLevels() });
		return info;
	}

	/** 设置思考档位，超出模型能力时会被夹紧。档位变化由 pi 的会话事件发出。 */
	setThinkingLevel(level: ThinkingLevel, options: ModelMutationOptions = {}): void {
		this.session.setThinkingLevel(level, { persist: options.persist });
	}

	model(): ModelInfo | undefined {
		const model = this.session.model;
		return model ? toModelInfo(model) : undefined;
	}

	thinkingLevel(): ThinkingLevel {
		return this.session.thinkingLevel;
	}

	/** 当前模型支持的档位，用于禁用不可选的档 */
	availableThinkingLevels(): ThinkingLevel[] {
		return this.session.getAvailableThinkingLevels();
	}

	/** 已声明给模型的工具名 */
	activeToolNames(): string[] {
		return this.session.getActiveToolNames();
	}

	/** 全部已注册工具的清单，附带是否激活 */
	tools(): ToolInfo[] {
		const active = new Set(this.session.getActiveToolNames());
		return this.session.getAllTools().map((tool) => ({
			name: tool.name,
			description: tool.description,
			active: active.has(tool.name),
		}));
	}

	/** 设置激活的工具集合，下一次请求生效，并通知订阅端同步清单。 */
	setActiveTools(names: string[]): void {
		this.session.setActiveToolsByName(names);
		this.emitToolsState();
	}

	/** 重载扩展与 MCP 配置，刷新可用工具清单与加载诊断。 */
	async reload(): Promise<void> {
		await this.initialize();
		this.assertAlive();
		await this.session.reload();
		this.assertAlive();
		this.onAfterReload?.();
		if (this.readExtensionIssues !== undefined) {
			this.extensionIssues = this.readExtensionIssues();
		}
		this.emitToolsState();
		this.emit({ type: "reloaded" });
	}

	/** 手动压缩上下文，可附带摘要指令。 */
	async compact(customInstructions?: string): Promise<void> {
		await this.initialize();
		this.ui?.resume();
		await this.session.compact(customInstructions);
	}

	abortCompaction(): void {
		this.session.abortCompaction();
	}

	abortRetry(): void {
		this.session.abortRetry();
	}

	setAutoCompaction(enabled: boolean): void {
		this.session.setAutoCompactionEnabled(enabled);
	}

	setAutoRetry(enabled: boolean): void {
		this.session.setAutoRetryEnabled(enabled);
	}

	/**
	 * 回退到某条用户消息之前。
	 *
	 * 只把分支指针挪到这条消息的前一条，会话文件仍然只追加：被放弃的那段留在文件里成为另一条
	 * 分支。返回这条消息的文本，供界面放回输入框。
	 */
	/** 分支切换或回退后同步最新提交叶子与条目序号水位。 */
	syncBranchNavigation(): void {
		this.lastCommittedLeafId = this.session.sessionManager.getLeafId();
		resetPendingEntrySeqTracker(this.pendingEntrySeqs);
	}

	async revertTo(entryId: string): Promise<string | undefined> {
		this.ui?.resume();
		const result = await this.session.navigateTree(entryId);
		if (result.cancelled) {
			throw new Error("Revert was cancelled");
		}
		this.syncBranchNavigation();
		return result.editorText;
	}

	/** 设置会话展示名，写入一条 session_info 条目，变化由 pi 的会话事件发出。 */
	setName(name: string): void {
		this.session.setSessionName(name);
	}

	/** 当前活跃分支的消息，已按压缩结果重建。完整历史用 entries 读取。 */
	messages(): Message[] {
		return toMessages(this.session.messages);
	}

	/**
	 * 按页读取活动分支的条目。
	 *
	 * 分页从 cursor 指向的条目往更早取，cursor 缺省表示从叶子开始；nextCursor 为空表示
	 * 已经到最早。只在窗口内做 toEntry 映射，整份历史的映射不发生在分页里。
	 * 条目 id 稳定且只追加，因此游标跨进程重启仍然有效。
	 */
	entryPage(
		cursor: string | undefined,
		limit: number,
		direction: "older" | "newer" = "older",
	): { entries: Entry[]; nextCursor: string | undefined } {
		const branch = this.branchSnapshot();
		if (direction === "newer") {
			if (cursor === undefined) {
				throw new Error("cursor is required when direction is newer");
			}
			const newer = sliceNewerEntries(branch.entries, cursor, limit, branch.indexById);
			if (newer.missing) {
				throw new Error(`unknown session entry: ${cursor}`);
			}
			const contextByEntryId = readTurnContextByEntryId(branch.entries);
			return {
				entries: newer.window.map((entry) => attachTurnContextToEntry(toEntry(entry), contextByEntryId)),
				nextCursor: newer.nextCursor,
			};
		}
		const page = pageOf(branch.entries, cursor, limit, branch.indexById);
		if (page.missing) {
			throw new Error(`unknown session entry: ${cursor}`);
		}
		const contextByEntryId = readTurnContextByEntryId(branch.entries);
		return {
			entries: page.window.map((entry) => attachTurnContextToEntry(toEntry(entry), contextByEntryId)),
			nextCursor: page.nextCursor,
		};
	}

	/** 按锚点拉取双向历史窗口，仅对窗口内条目做完整映射。 */
	entryWindow(
		anchorEntryId: string,
		before: number,
		after: number,
	): { entries: Entry[]; olderCursor: string | undefined; newerCursor: string | undefined } {
		const branch = this.branchSnapshot();
		const sliced = sliceEntriesWindow(branch.entries, anchorEntryId, before, after, branch.indexById);
		if (sliced.missing) {
			throw new Error(`unknown session entry: ${anchorEntryId}`);
		}
		const contextByEntryId = readTurnContextByEntryId(branch.entries);
		return {
			entries: sliced.window.map((entry) => attachTurnContextToEntry(toEntry(entry), contextByEntryId)),
			olderCursor: sliced.olderCursor,
			newerCursor: sliced.newerCursor,
		};
	}

	/** 从当前活动分支提取轻量会话大纲索引。 */
	sessionOutline(): SessionOutlineTurn[] {
		return buildSessionOutline(this.branchSnapshot().entries);
	}

	/** 取当前活动分支的快照；叶子没变时复用上一份。 */
	private branchSnapshot(): BranchSnapshot {
		const manager = this.session.sessionManager;
		const leafId = manager.getLeafId();
		if (this.branch?.leafId === leafId) {
			return this.branch;
		}
		this.branch = branchSnapshot(leafId, manager.getBranch());
		return this.branch;
	}

	contextUsage(): ContextUsage | undefined {
		return this.session.getContextUsage();
	}

	/** 当前活动分支的上下文窗口明细，按系统提示词、指令文件、Skills、工具与消息分类统计。 */
	contextBreakdown(): ContextBreakdown {
		return buildContextBreakdown(this.session, this.contextObserver);
	}

	/**
	 * 会话里能用的命令。
	 *
	 * 界面自己实现的四条放前面，后面接扩展注册的命令、提示词模板与技能。后面这些发出去就是
	 * 一条消息，由 pi 分发或展开，图形界面不必逐条实现。
	 */
	commands(): SlashCommand[] {
		const extensionCommands = this.session.extensionRunner.getRegisteredCommands().map((command) => ({
			name: command.invocationName,
			...(command.description === undefined ? {} : { description: command.description }),
			source: "extension" as const,
			handler: "pi" as const,
			...(command.sourceInfo?.path === undefined ? {} : { origin: command.sourceInfo.path }),
		}));
		const templates = this.session.promptTemplates.map((template) => ({
			name: template.name,
			description: template.description,
			...(template.argumentHint === undefined ? {} : { argumentHint: template.argumentHint }),
			source: "prompt" as const,
			handler: "pi" as const,
			...(template.sourceInfo?.path === undefined ? {} : { origin: template.sourceInfo.path }),
		}));
		const skills = this.session.resourceLoader.getSkills().skills.map((skill) => ({
			name: `skill:${skill.name}`,
			...(skill.description === undefined ? {} : { description: skill.description }),
			source: "skill" as const,
			handler: "pi" as const,
			...(!isBuiltinSkillFile(skill.filePath) ? {} : { builtin: true }),
			...(skill.sourceInfo?.path === undefined ? {} : { origin: skill.sourceInfo.path }),
		}));
		return [...FACET_COMMANDS, ...extensionCommands, ...templates, ...skills];
	}

	/**
	 * 取 afterEntryId 之后到叶子的条目，按从早到晚排列。
	 *
	 * 在活动分支快照里定位边界，只返回它之后的窗口。afterEntryId 给 null 表示整条分支；
	 * 边界不在活动分支上或超出回溯上限时抛错，调用方据此重新装载最近历史。
	 */
	entriesAfter(afterEntryId: string | null): { entries: Entry[]; leafId: string | null } {
		const branch = this.branchSnapshot();
		const start = afterEntryId === null ? 0 : (branch.indexById.get(afterEntryId) ?? -1);
		if (start < 0) {
			throw new Error(`unknown session entry: ${afterEntryId}`);
		}
		const from = afterEntryId === null ? 0 : start + 1;
		const count = branch.entries.length - from;
		if (count > MAX_ENTRIES_AFTER) {
			throw new Error(`session entries after the boundary exceed ${MAX_ENTRIES_AFTER}: ${count}`);
		}
		const contextByEntryId = readTurnContextByEntryId(branch.entries);
		return {
			entries: branch.entries
				.slice(from)
				.map((entry) => attachTurnContextToEntry(toEntry(entry), contextByEntryId)),
			leafId: branch.leafId,
		};
	}

	/** 活动分支的末条目 id，空会话为空。 */
	leafEntryId(): string | null {
		return this.session.sessionManager.getLeafId();
	}

	/**
	 * 活动分支上某个条目前一条的 id，用来把「下一轮开始处」换成「上一轮结束处」。
	 * 条目不在分支上或是分支第一条时返回 null。
	 */
	entryBefore(entryId: string): string | null {
		const branch = this.branchSnapshot();
		const index = branch.indexById.get(entryId);
		if (index === undefined || index <= 0) {
			return null;
		}
		return branch.entries[index - 1]?.id ?? null;
	}

	/** 统计覆盖整个会话，含已被压缩掉的历史，因此 token 与成本反映实际计费。 */
	stats(): SessionStats {
		const stats = this.session.getSessionStats();
		return {
			sessionId: stats.sessionId,
			sessionFile: stats.sessionFile,
			userMessages: stats.userMessages,
			assistantMessages: stats.assistantMessages,
			toolCalls: stats.toolCalls,
			toolResults: stats.toolResults,
			totalMessages: stats.totalMessages,
			tokens: { ...stats.tokens },
			cost: stats.cost,
			contextUsage: stats.contextUsage ? { ...stats.contextUsage } : undefined,
		};
	}

	/** 新接入方一次拿到的完整状态，不含消息体，历史走 entries。 */
	snapshot(): SessionSnapshot {
		return {
			id: this.id,
			agentId: this.agentId,
			capabilities: this.capabilities,
			initialization: this.initialization,
			extensionUi: this.ui?.snapshot(),
			file: this.file,
			cwd: this.cwd,
			name: this.name,
			phase: this.turnState.phase,
			maintenance: this.turnState.maintenance,
			model: this.model(),
			thinkingLevel: this.thinkingLevel(),
			availableThinkingLevels: this.availableThinkingLevels(),
			activeToolNames: this.activeToolNames(),
			tools: this.tools(),
			...(this.extensionIssues.length > 0 ? { extensionIssues: [...this.extensionIssues] } : {}),
			...(this.mcpServers.length > 0 ? { mcpServers: this.mcpServers.map((item) => ({ ...item })) } : {}),
			queued: this.queued(),
			contextUsage: this.contextUsage(),
			stats: this.stats(),
			modelFallbackMessage: this.modelFallbackMessage,
		};
	}

	/** 释放会话，可重复调用。已完成的消息都已写盘，未完成的运行被中止。 */
	dispose(): void {
		if (this.disposed) {
			return;
		}
		this.disposed = true;
		this.followUpQueue = [];
		this.ui?.dispose();
		this.stopUi?.();
		this.stopMcp?.();
		this.unsubscribeSession();
		this.listeners.clear();
		this.session.dispose();
	}

	private emitToolsState(): void {
		this.emit({
			type: "tools",
			tools: this.tools(),
			activeToolNames: this.activeToolNames(),
			extensionIssues: [...this.extensionIssues],
		});
	}

	private emitMcpState(): void {
		if (this.disposed) {
			return;
		}
		const servers = this.mcpStatus?.snapshot() ?? [];
		this.mcpServers = servers;
		this.emit({ type: "mcp", servers: servers.map((item) => ({ ...item })) });
	}

	private assertAlive(): void {
		if (this.disposed) {
			throw new Error(`agent ${this.id} has been disposed`);
		}
	}

	/**
	 * 状态变更的唯一入口。
	 *
	 * 转移由 `reduceTurnState` 给出，这里只做两件事：比一下有没有变、变了就对外发一次 phase。
	 * 重复或乱序的输入落点相同，于是不会多发出事件。
	 */
	private dispatchTurn(input: TurnInput): void {
		const next = reduceTurnState(this.turnState, input);
		if (sameTurnState(next, this.turnState)) {
			return;
		}
		this.turnState = next;
		this.emit({ type: "phase", phase: next.phase, maintenance: next.maintenance });
	}

	/**
	 * 一个 pi 事件可能转成多条对外事件，也可能只用于触发状态刷新。
	 *
	 * 先把轮次状态推进到位，再对外发事件：`turnFinished` 到达时 `isBusy` 已经是 false，主机据此
	 * 认出「这一轮跑完了」；反过来先发事件的话，主机读到的仍是 running，会把它刚记下的收尾
	 * 当成上一轮的残留清掉，侧栏就再也不显示未读的完成与失败。
	 */
	private handleSessionEvent(event: AgentSessionEvent): void {
		if (
			event.type === "turn_end" ||
			event.type === "agent_settled" ||
			event.type === "compaction_end" ||
			event.type === "entry_appended"
		) {
			this.flushCommittedEntries();
		}
		if (event.type === "message_start") {
			this.messageSeq += 1;
			trackStartedMessage(this.pendingEntrySeqs, event.message, this.messageSeq);
			if (event.message.role === "user") {
				let payload = this.pendingTurnContext;
				this.pendingTurnContext = undefined;
				if (payload === undefined && (this.steeringQueue.length > 0 || this.deliveringSteering.length > 0)) {
					if (this.steeringQueue.length > 0) {
						const { kept, consumed } = partitionSteeringMirror(
							this.steeringQueue,
							this.session.getSteeringMessages(),
						);
						this.steeringQueue = kept;
						if (consumed.length > 0) {
							this.deliveringSteering.push(...consumed);
						}
					}
					const claimed = this.deliveringSteering.shift();
					if (claimed !== undefined) {
						payload = buildTurnContextPayload(claimed.refs, claimed.images, claimed.mentions);
					}
				}
				if (payload !== undefined) {
					this.inFlightUserContexts.set(event.message, payload);
					this.turnContext?.bindInFlight(event.message, payload);
				}
			}
		}
		if (event.type === "message_end" && event.message.role === "user") {
			const payload = this.inFlightUserContexts.get(event.message);
			if (payload !== undefined) {
				const leafId = this.session.sessionManager.getLeafId();
				const leafEntry = leafId === null ? undefined : this.session.sessionManager.getEntry(leafId);
				if (leafEntry?.type === "message" && leafEntry.message === event.message) {
					this.session.sessionManager.appendCustomEntry?.(FACET_CONTEXT_ENTRY_TYPE, {
						targetEntryId: leafEntry.id,
						...payload,
					});
					// 清空分支缓存，使后续 `entriesAfter` / `entryPage` 能看见新增的 custom 条目
					this.branch = undefined;
					this.turnContext?.unbindInFlight?.(event.message);
				} else {
					// 真实 `pi-coding-agent` 会在通知 `message_end` 之后才调用 `appendMessage` 落盘，
					// 这里先暂存到待写队列，由微任务 `flushCommittedEntries` 对齐新写入的 user 条目后补写 `facet:context`
					const rawMsg = event.message as { timestamp?: unknown; content?: unknown };
					this.pendingContextCommits.push({
						message: event.message,
						timestamp: typeof rawMsg.timestamp === "number" ? rawMsg.timestamp : undefined,
						rawText: rawUserTextOf(rawMsg.content),
						payload,
					});
				}
			}
		}
		if (event.type === "queue_update") {
			const pendingSteer = this.pendingPromptSteer;
			this.pendingPromptSteer = undefined;
			const nextMirror = syncSteeringMirror(this.steeringQueue, event.steering);
			if (pendingSteer !== undefined && nextMirror.length > 0) {
				const lastIndex = nextMirror.length - 1;
				const last = nextMirror[lastIndex];
				if (
					last !== undefined &&
					last.images === undefined &&
					last.refs === undefined &&
					last.mentions === undefined
				) {
					nextMirror[lastIndex] = {
						text: last.text,
						...(pendingSteer.images === undefined ? {} : { images: pendingSteer.images }),
						...(pendingSteer.refs === undefined ? {} : { refs: pendingSteer.refs }),
						...(pendingSteer.mentions === undefined ? {} : { mentions: pendingSteer.mentions }),
					};
				}
			}
			this.steeringQueue = nextMirror;
		}
		const failure = this.trackFailure(event);
		this.dispatchTurn({ kind: "event", event });
		const userContext =
			(event.type === "message_start" || event.type === "message_end") && event.message.role === "user"
				? this.inFlightUserContexts.get(event.message)
				: undefined;
		for (const mapped of toSessionEvents(event)) {
			if (mapped.type === "queue") {
				this.emit({
					type: "queue",
					steering: mapped.steering,
					followUp: [...mapped.followUp, ...this.followUpQueue.map((item) => item.text)],
				});
				continue;
			}
			if ((mapped.type === "message_start" || mapped.type === "message_end") && userContext !== undefined) {
				this.emit({
					...mapped,
					message: attachTurnContextToMessage(mapped.message, userContext),
				});
				continue;
			}
			this.emit(mapped.type === "turnFinished" ? { ...mapped, failure } : mapped);
		}
		if (event.type === "message_end") {
			this.scheduleCommitFlush();
		}
		if (event.type === "agent_settled") {
			this.deliveringSteering = [];
		}
		// 正常收尾后，把 Facet 缓存的后续消息一次性合并发出（支持图片与结构化引用一并携带）
		if (
			event.type === "agent_settled" &&
			event.aborted !== true &&
			this.followUpQueue.length > 0 &&
			!this.disposed
		) {
			const pending = this.followUpQueue;
			this.followUpQueue = [];
			this.emitQueue();
			const merged = mergeQueuedTurns(pending);
			void this.prompt(merged.text, {
				...(merged.images.length > 0 ? { images: merged.images } : {}),
				...(merged.refs.length > 0 ? { refs: merged.refs } : {}),
				...(merged.mentions.length > 0 ? { mentions: merged.mentions } : {}),
			}).catch((error: unknown) => {
				this.emit({
					type: "notice",
					level: "error",
					message: error instanceof Error ? error.message : String(error),
				});
			});
		}
	}

	/**
	 * 记下最后一轮的结果，供 turnFinished 事件使用。
	 *
	 * 失败信号只在 turn_end 的助手消息上，turnFinished 本身不带，所以先攒着等终局一起给出。
	 * 新一轮开始时清空，免得这一轮没产生 turn_end 却继承了上一轮的失败。
	 */
	private trackFailure(event: AgentSessionEvent): string | undefined {
		if (event.type === "agent_start") {
			this.lastTurnFailure = undefined;
			return undefined;
		}
		if (event.type === "turn_end") {
			this.lastTurnFailure = turnFailure(toMessage(event.message));
			return undefined;
		}
		if (event.type === "agent_settled") {
			// 中止的一轮不记成失败：用户自己按的停止不该冒出失败提示
			const failure = event.aborted === true ? undefined : this.lastTurnFailure;
			this.lastTurnFailure = undefined;
			return failure;
		}
		return undefined;
	}

	/** 在 `message_end` 返回并同步写盘后的微任务里补发已落盘条目。 */
	private scheduleCommitFlush(): void {
		if (this.commitFlushScheduled) {
			return;
		}
		this.commitFlushScheduled = true;
		queueMicrotask(() => {
			this.commitFlushScheduled = false;
			this.flushCommittedEntries();
		});
	}

	/** 扫描自上次同步之后新增的活动分支条目，先补齐待落盘 `facet:context` 再逐条发出 `entry_committed`。 */
	private flushCommittedEntries(): void {
		if (this.disposed) {
			return;
		}
		const leafId = this.session.sessionManager.getLeafId();
		if (leafId === this.lastCommittedLeafId) {
			return;
		}
		const previousLeafId = this.lastCommittedLeafId;
		let branchEntries = this.session.sessionManager.getBranch();
		if (this.pendingContextCommits.length > 0) {
			let start = 0;
			if (previousLeafId !== null) {
				const prevIndex = branchEntries.findIndex((entry) => entry.id === previousLeafId);
				start = prevIndex < 0 ? branchEntries.length : prevIndex + 1;
			}
			let appendedCustom = false;
			for (const rawEntry of branchEntries.slice(start)) {
				if (rawEntry.type !== "message") {
					continue;
				}
				const rawMsg = rawEntry.message as unknown as {
					role?: unknown;
					timestamp?: unknown;
					content?: unknown;
				};
				if (rawMsg.role !== "user") {
					continue;
				}
				const msgTimestamp = typeof rawMsg.timestamp === "number" ? rawMsg.timestamp : undefined;
				const msgText = rawUserTextOf(rawMsg.content);
				const matchIndex = this.pendingContextCommits.findIndex(
					(pending) =>
						pending.message === rawEntry.message ||
						(pending.timestamp !== undefined &&
							msgTimestamp !== undefined &&
							pending.timestamp === msgTimestamp &&
							pending.rawText === msgText) ||
						((pending.timestamp === undefined || msgTimestamp === undefined) && pending.rawText === msgText),
				);
				if (matchIndex < 0) {
					continue;
				}
				const [matched] = this.pendingContextCommits.splice(matchIndex, 1);
				if (matched === undefined) {
					continue;
				}
				this.session.sessionManager.appendCustomEntry?.(FACET_CONTEXT_ENTRY_TYPE, {
					targetEntryId: rawEntry.id,
					...matched.payload,
				});
				this.turnContext?.unbindInFlight?.(matched.message);
				appendedCustom = true;
			}
			if (appendedCustom) {
				this.branch = undefined;
				branchEntries = this.session.sessionManager.getBranch();
			}
		}
		this.lastCommittedLeafId = this.session.sessionManager.getLeafId();
		const { items, unmatched } = collectCommittedEntries(
			branchEntries,
			previousLeafId,
			this.pendingEntrySeqs,
		);
		for (const miss of unmatched) {
			console.warn("[facet:pi-agent] Committed entry could not be matched to a started message", {
				sessionId: this.id,
				...miss,
			});
		}
		for (const item of items) {
			this.emit({
				type: "entry_committed",
				entry: item.entry,
				...(item.messageSeq === undefined ? {} : { messageSeq: item.messageSeq }),
			});
		}
	}

	/** 逐个通知订阅方。单个订阅方抛错只上报，不影响其余订阅方收到事件。 */
	private emit(event: SessionEvent): void {
		for (const listener of [...this.listeners]) {
			try {
				listener(event);
			} catch (error) {
				this.onError?.(error);
			}
		}
	}
}
