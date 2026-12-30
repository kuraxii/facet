/**
 * 会话客户端。
 *
 * 把传输、订阅与状态拼成界面能直接用的一个对象:打开会话时取快照、订阅两条通道、
 * 装载最近若干页历史;之后主机推来的动作直接进 store。翻页与重新同步的游标都在这里,
 * 界面不必知道协议细节。
 *
 * 传输按结构约定,不引入 transport 包,两者处于同一层。
 */
import type {
	AcpAgentProfile,
	Action,
	ActionFrame,
	AgentAvailability,
	AgentDefaults,
	AutomationDefinition,
	AutomationDraft,
	AutomationRun,
	AutomationSettings,
	AutomationSummary,
	Capability,
	Channel,
	ClientRole,
	ContextBreakdown,
	ContextRef,
	CustomProviderInfo,
	CustomProviderInput,
	DispatchAckFrame,
	Entry,
	FacetSettings,
	FileContent,
	FileEntry,
	FileWriteResult,
	GitBranchesResult,
	GitCommitDetail,
	GitCommits,
	GitDiff,
	GitDiffScope,
	GitStatus,
	ImageBlock,
	McpConfigScope,
	McpConfigState,
	McpImportResult,
	McpOAuthStatus,
	McpOverridePatch,
	McpProbeResult,
	McpServerConfig,
	ModelInfo,
	ModelRef,
	PackageListResult,
	PluginDetail,
	PluginPageDocument,
	PluginSummary,
	ProjectRecord,
	ProviderInfo,
	ProviderLoginType,
	RequestMethod,
	RequestParams,
	RequestResults,
	SessionListItem,
	SessionOutlineTurn,
	SessionSnapshot,
	SessionSummary,
	SkillInfo,
	SlashCommand,
	TerminalProfileInfo,
	TextMention,
	ThinkingLevel,
	UiResponse,
	UpstreamModel,
	WorktreeRecord,
} from "@facet/protocol";
import {
	automationsChannelFor,
	makeChannel,
	modelsChannelFor,
	parseChannel,
	sessionsChannelFor,
	workspaceChannelFor,
} from "@facet/protocol";
import { type HistoryTrimCut, RETAIN_MAX_PAGES } from "./history-trim.ts";
import { debugLog } from "./log.ts";
import type { ChatView, SessionView } from "./state.ts";
import type { ChannelGap } from "./store.ts";
import { SessionStore } from "./store.ts";

/** 发一条消息时的选项。 */
export interface SendOptions {
	/** 随消息一起发出去的图片，按用户选择的顺序 */
	images?: readonly ImageBlock[];
	/** 随消息一起发出的结构化上下文引用 */
	refs?: readonly ContextRef[];
	/** 正文中与 `refs` 通过 `refId` 绑定的 UTF-16 偏移表 */
	mentions?: readonly TextMention[];
	/** 会话正在运行时用什么方式投递：插入当前回合，或排到本轮之后 */
	streamingBehavior?: "steer" | "followUp";
}

/** 握手结果,与 hello 帧去掉判别字段后的形状一致。 */
export interface HostHandshake {
	readonly protocolVersion: number;
	readonly hostId: string;
	readonly hostName: string;
	readonly clientId: string;
	/** 这条连接能做什么：本机管理档、远程操作档或远程只读档 */
	readonly role: ClientRole;
	/** 这条连接能不能改设置与凭证 */
	readonly canManage: boolean;
	readonly capabilities: readonly Capability[];
}

/** 会话客户端需要的传输能力,与 transport 包的 Transport 形状一致。 */
export interface SessionTransport {
	request<M extends RequestMethod>(method: M, params?: RequestParams[M]): Promise<RequestResults[M]>;
	dispatch(channel: Channel, action: Action): number;
	onAction(listener: (frame: ActionFrame) => void): () => void;
	/** 订阅主机推送的派发受理回执帧。 */
	onDispatchAck?(listener: (frame: DispatchAckFrame) => void): () => void;
	/** 连接状态变化。给出时,重新连上会自动续订并重新对齐。 */
	onStateChange?(listener: (state: string) => void): () => void;
}

export interface SessionClientOptions {
	transport: SessionTransport;
	/** 打开会话时装载的页数,缺省 2 */
	initialPages?: number;
	/** 每页条数,缺省 50 */
	pageSize?: number;
	/** 关闭标签后保留会话的时间，缺省 3 分钟 */
	sessionRetentionMs?: number;
}

/** 打开一个会话后的句柄。 */
export interface OpenedSession {
	readonly sessionId: string;
	/** 会话文件路径 */
	readonly file: string | undefined;
	readonly sessionChannel: Channel;
	readonly chatChannel: Channel;
	readonly snapshot: SessionSnapshot;
}

const DEFAULT_PAGE_SIZE = 50;
const DEFAULT_INITIAL_PAGES = RETAIN_MAX_PAGES;
const DEFAULT_SESSION_RETENTION_MS = 3 * 60 * 1000;

/** 一条等待主机确认的发送。 */
interface PendingSend {
	/** 端点派发时分配的序号，确认与拒绝都按它核销 */
	clientSeq: number;
	/** 发出去的文本，界面收起草稿时按它回调 */
	text: string;
	/** 走的是起一轮还是排队 */
	kind: "turn" | "steering";
}

/** 一条已建立订阅的会话，切换标签时保留这些状态。 */
interface SessionRuntime {
	readonly opened: OpenedSession;
	/** 下一页更早历史的游标，为空表示已经到最早 */
	olderCursor: string | undefined;
	/** 下一页更新历史的游标，非空表示处于历史跳段窗口模式 */
	newerCursor: string | undefined;
	/** 串行执行历史重载，避免同一会话并发请求 */
	reloadChain: Promise<void>;
	/** 历史视图的代次，重载或释放后旧响应不再写入 */
	historyEpoch: number;
	/** 正在进行的向前翻页请求 */
	olderTask: Promise<{ loaded: number; hasMore: boolean }> | undefined;
	/** 正在进行的向后翻页请求 */
	newerTask: Promise<{ loaded: number; hasMore: boolean }> | undefined;
	/** 缺口补齐进行中的通道 */
	resyncing: { session: boolean; chat: boolean };
	/**
	 * 等待主机确认的输入，按 clientSeq 索引。
	 *
	 * 同一会话可以连着发多条，各自等各自的确认；用单槽会在第二条发出时把第一条挤掉，
	 * 那条消息的确认回来时找不到记录，草稿就永远收不起来。
	 */
	pendingSend: Map<number, PendingSend>;
	/** 命令清单缓存，每个会话只取一次；扩展重新初始化或会话释放时丢弃 */
	commands: SlashCommand[] | undefined;
	/** 关闭标签后的保留定时器 */
	retainTimer: ReturnType<typeof setTimeout> | undefined;
}

/**
 * 主机是不是不认识这个会话。
 *
 * 传输层把主机的错误码带在 error.code 上;这里按码判断,不依赖具体传输实现。
 */
function isUnknownSession(error: unknown): boolean {
	return (
		typeof error === "object" && error !== null && (error as { code?: unknown }).code === "unknown_session"
	);
}

/** 中止回合时被主机退回给发起端的待发送排队消息。 */
export interface ReclaimedQueueItem {
	/** 消息纯文本（可能为空字符串，如仅附图或仅带引用）。 */
	text: string;
	/** 附带的图片列表（含 id/name 标识）。 */
	images?: ImageBlock[];
	/** 附带的结构化上下文引用。 */
	refs?: ContextRef[];
	/** 正文中与 `refs` 绑定的 UTF-16 偏移区间。 */
	mentions?: TextMention[];
}

export class SessionClient {
	private readonly transport: SessionTransport;
	private readonly initialPages: number;
	private readonly pageSize: number;
	private readonly sessionRetentionMs: number;
	private readonly state = new SessionStore();
	/** 正在进行的续订，重复触发时共用同一次 */
	private resuming: Promise<void> | undefined;
	private readonly stops: (() => void)[] = [];
	/** 动作订阅,重连时替换 */
	private stopActions: (() => void) | undefined;
	/** 派发受理回执订阅,重连时替换 */
	private stopDispatchAcks: (() => void) | undefined;
	/** 连接状态订阅,只挂一次 */
	private stopState: (() => void) | undefined;
	private handshake: HostHandshake | undefined;
	/** 已订阅的会话，按会话 id 保留视图与分页状态 */
	private readonly runtimes = new Map<string, SessionRuntime>();
	/** 当前激活的会话 id */
	private activeId: string | undefined;
	private readonly sentListeners = new Set<(text: string) => void>();
	private readonly reclaimListeners = new Set<(items: ReclaimedQueueItem[], sessionId: string) => void>();
	/** 是否已经挂了缺口监听,避免重复注册 */
	private isGapWatched = false;
	/** 会话级操作排队执行，快速切换时按到达顺序收尾 */
	private lifecycle: Promise<unknown> = Promise.resolve();
	/**
	 * 正在关注的项目目录。
	 *
	 * 只在界面说「这个目录的变化要跟着走」时才有,重连之后按它续订;断开主机时不清,
	 * 换回来的主机还要接着看同一个目录。
	 */
	private readonly watchedCwds = new Set<string>();
	/** 运行时被释放时的订阅者，供外层同步清理关联的会话级界面状态 */
	private readonly releaseListeners = new Set<(file: string) => void>();

	constructor(options: SessionClientOptions) {
		this.transport = options.transport;
		const pages = options.initialPages ?? DEFAULT_INITIAL_PAGES;
		this.initialPages = Number.isFinite(pages) ? Math.max(1, Math.trunc(pages)) : DEFAULT_INITIAL_PAGES;
		this.pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
		this.sessionRetentionMs = options.sessionRetentionMs ?? DEFAULT_SESSION_RETENTION_MS;
	}

	/** 为一次新订阅建立运行时状态。 */
	private createRuntime(opened: OpenedSession): SessionRuntime {
		return {
			opened,
			olderCursor: undefined,
			newerCursor: undefined,
			reloadChain: Promise.resolve(),
			historyEpoch: 0,
			olderTask: undefined,
			newerTask: undefined,
			resyncing: { session: false, chat: false },
			pendingSend: new Map(),
			commands: undefined,
			retainTimer: undefined,
		};
	}

	/** 激活一个已经建立订阅的会话。 */
	private activate(runtime: SessionRuntime): void {
		if (runtime.retainTimer !== undefined) {
			clearTimeout(runtime.retainTimer);
			runtime.retainTimer = undefined;
		}
		this.activeId = runtime.opened.sessionId;
	}

	/** 按会话文件找已缓存的运行时。 */
	private runtimeForFile(file: string): SessionRuntime | undefined {
		for (const runtime of this.runtimes.values()) {
			if (runtime.opened.file === file) return runtime;
		}
		return undefined;
	}

	/** 按通道找所属会话。 */
	private runtimeForChannel(channel: Channel): SessionRuntime | undefined {
		const parsed = parseChannel(channel);
		return parsed === undefined ? undefined : this.runtimes.get(parsed.id);
	}

	/** 从登记表移除运行时，不负责退订。 */
	private removeRuntime(runtime: SessionRuntime): void {
		if (runtime.retainTimer !== undefined) {
			clearTimeout(runtime.retainTimer);
			runtime.retainTimer = undefined;
		}
		this.runtimes.delete(runtime.opened.sessionId);
		runtime.pendingSend.clear();
		this.publishPendingSend(runtime);
		if (this.active === runtime) {
			this.activeId = undefined;
		}
	}

	/** 当前激活的会话。 */
	private get active(): SessionRuntime | undefined {
		return this.activeId === undefined ? undefined : this.runtimes.get(this.activeId);
	}

	private get opened(): OpenedSession | undefined {
		return this.active?.opened;
	}

	private get olderCursor(): string | undefined {
		return this.active?.olderCursor;
	}

	/**
	 * 首屏装载的条目数，也就是静默回收的保留水位。
	 *
	 * 由客户端自己的 `pageSize * initialPages` 算：页大小是构造参数，写死就会与实际装载量脱开
	 * （应用用 200 条一页，写 50 就只有四分之一）。
	 */
	get historyWatermark(): number {
		return this.pageSize * this.initialPages;
	}

	/**
	 * 静默回收的裁剪点：够两页水位时给出保留区首条，否则为空。
	 *
	 * 界面用它先看视口是否已经离开裁剪线，确认之后才调 `trimOlderHistory`。
	 */
	historyTrimCut(): HistoryTrimCut | undefined {
		const runtime = this.active;
		return runtime === undefined
			? undefined
			: this.state.historyTrimCut(runtime.opened.chatChannel, this.historyWatermark);
	}

	/**
	 * 把两页水位之前的条目裁掉，游标回退到保留区首条。
	 *
	 * 裁掉的那段重新走 `loadOlder()` 能原样取回：`olderCursor` 就是保留区首条的条目 id，
	 * 主机按它取「更早的一页」，衔接处既不重复也不缺条。
	 */
	trimOlderHistory(): { trimmed: number } {
		const runtime = this.active;
		// 历史跳段窗口期间不做裁剪，避免干扰双向游标
		if (runtime === undefined || runtime.newerCursor !== undefined) {
			return { trimmed: 0 };
		}
		const cut = this.state.historyTrimCut(runtime.opened.chatChannel, this.historyWatermark);
		if (cut === undefined) {
			return { trimmed: 0 };
		}
		this.state.trimOlderHistory(runtime.opened.chatChannel, cut);
		runtime.olderCursor = cut.olderCursor;
		return { trimmed: cut.cutIndex };
	}

	/** 状态持有者,界面从这里读视图并订阅变化。 */
	get store(): SessionStore {
		return this.state;
	}

	/** 当前打开的会话,未打开时为空。 */
	get current(): OpenedSession | undefined {
		return this.opened;
	}

	/** 指定文件是否已经有缓存会话。 */
	hasSession(file: string): boolean {
		return this.runtimeForFile(file) !== undefined;
	}

	/** 直接激活已缓存的会话；用于标签切换，避免再走一次打开队列。 */
	activateSession(file: string): OpenedSession | undefined {
		const runtime = this.runtimeForFile(file);
		if (runtime === undefined) return undefined;
		this.activate(runtime);
		return runtime.opened;
	}

	/** 订阅会话运行时从客户端缓存释放（超时回收、删除、主动释放或重连清理）。 */
	onSessionReleased(listener: (file: string) => void): () => void {
		this.releaseListeners.add(listener);
		return () => {
			this.releaseListeners.delete(listener);
		};
	}

	/** 标记标签已关闭；会话保留一段时间，期间重新打开仍然命中缓存。 */
	closeSession(file: string): void {
		const runtime = this.runtimeForFile(file);
		if (runtime === undefined) return;
		if (runtime.retainTimer !== undefined) clearTimeout(runtime.retainTimer);
		runtime.retainTimer = setTimeout(() => {
			runtime.retainTimer = undefined;
			runtime.pendingSend.clear();
			this.publishPendingSend(runtime);
			if (this.active === runtime) {
				this.closeSession(file);
				return;
			}
			void this.exclusive(() => this.releaseRuntime(runtime)).catch(() => undefined);
		}, this.sessionRetentionMs);
		const timer: unknown = runtime.retainTimer;
		if (typeof timer === "object" && timer !== null && "unref" in timer) {
			(timer as { unref: () => void }).unref();
		}
	}

	get host(): HostHandshake | undefined {
		return this.handshake;
	}

	/** 是否还有更早的历史可以加载。 */
	get hasMore(): boolean {
		return this.olderCursor !== undefined;
	}

	/** 是否处于历史跳段窗口（底部还有更新的历史未回到实时流）。 */
	get hasNewer(): boolean {
		return this.active?.newerCursor !== undefined;
	}

	sessionView(): SessionView | undefined {
		return this.opened ? this.state.sessionView(this.opened.sessionChannel) : undefined;
	}

	chatView(): ChatView | undefined {
		return this.opened ? this.state.chatView(this.opened.chatChannel) : undefined;
	}

	/**
	 * 记录握手结果并开始接收动作。重连之后再次调用即可换到新连接:
	 * 上一条动作订阅会被替换,断线重连时自动续订并重新对齐。
	 */
	attach(handshake: HostHandshake): void {
		this.handshake = handshake;
		this.stopActions?.();
		this.stopDispatchAcks?.();
		this.stopActions = this.transport.onAction((frame) => {
			if (frame.rejectionReason !== undefined) {
				this.handleRejection(frame, frame.rejectionReason);
				return;
			}
			const isNewFrame = frame.serverSeq > this.state.lastSeq(frame.channel);
			const runtime = this.runtimeForChannel(frame.channel);
			// 浏览历史跳段窗口时不把新实时消息混入当前历史视图；只推进序号避免误判缺口
			const freezeHistoricalChat =
				runtime !== undefined &&
				frame.channel === runtime.opened.chatChannel &&
				runtime.newerCursor !== undefined &&
				frame.action.type !== "chat/branchMoved";
			if (freezeHistoricalChat) {
				this.state.advanceChatSeq(frame.channel, frame.serverSeq);
			} else {
				this.state.apply(frame);
			}
			if (isNewFrame && runtime !== undefined) {
				this.observe(frame, runtime);
			}
			this.confirmSend(frame);
		});
		this.stopDispatchAcks = this.transport.onDispatchAck?.((frame) => {
			this.confirmDispatchAck(frame);
		});
		this.stopState ??= this.transport.onStateChange?.((state) => {
			if (state === "ready") {
				// 续订失败交给宿主处理:会话文件不在盘上时界面要回到没有会话的状态
				void this.resume().catch((error: unknown) => {
					debugLog("client", "Failed to renew automatically", { error: String(error) });
				});
			}
		});
		void this.followSessionList().catch((error: unknown) => {
			debugLog("client", "Failed to subscribe to the session list", { error: String(error) });
		});
		void this.followModelLog().catch((error: unknown) => {
			debugLog("client", "Failed to subscribe to the model log", { error: String(error) });
		});
		void this.followAutomationLog().catch((error: unknown) => {
			debugLog("client", "Failed to subscribe to the automation log", { error: String(error) });
		});
	}

	/**
	 * 订阅会话清单。
	 *
	 * 主机把新增、改名、删除与一轮结束的变化推给所有订阅的端，多个端因此看到同一份列表；
	 * 补不上缺口时重新取一份完整清单。
	 */
	async followSessionList(): Promise<void> {
		const hostId = this.handshake?.hostId;
		if (hostId === undefined) {
			return;
		}
		const channel = sessionsChannelFor(hostId);
		const result = await this.transport.request("subscribe", {
			channel,
			since: this.state.sessionListSeq,
		});
		this.state.markSessionListSeq(result.seq);
		if (result.resync || this.state.sessionList().length === 0) {
			await this.refreshSessionList();
		}
		if (result.resync || !this.state.hasLoadedProjects()) {
			await this.refreshProjects().catch(() => undefined);
		}
		if (result.resync || !this.state.hasLoadedWorktrees()) {
			await this.refreshWorktrees().catch(() => undefined);
		}
		if (result.resync) {
			this.state.bumpPlugins();
		}
	}

	/**
	 * 订阅模型通道。
	 *
	 * 提供方登录的进展从这里推给所有端：登录要用浏览器回调与多步问答，一次请求说不完。
	 * 补不上缺口时不做别的——登录本身跑在主机上，界面重新发起即可。
	 */
	async followModelLog(): Promise<void> {
		const hostId = this.handshake?.hostId;
		if (hostId === undefined) {
			return;
		}
		const result = await this.transport.request("subscribe", {
			channel: modelsChannelFor(hostId),
			since: this.state.providerLoginSeq,
		});
		this.state.markProviderLoginSeq(result.seq);
	}

	/**
	 * 订阅自动化通道。
	 *
	 * 任务或运行历史变化时主机只推「变了」；补不上缺口按整体变了处理，让界面重取一次快照。
	 */
	async followAutomationLog(): Promise<void> {
		const hostId = this.handshake?.hostId;
		if (hostId === undefined) {
			return;
		}
		const result = await this.transport.request("subscribe", {
			channel: automationsChannelFor(hostId),
			since: this.state.automationSeq,
		});
		this.state.markAutomationSeq(result.seq);
		if (result.resync) {
			this.state.bumpAutomations();
		}
	}

	/**
	 * 跟着一个项目目录的工作树走。
	 *
	 * 订阅即表示「替我盯着这个目录」：主机按订阅者建监听，最后一个走了就停。返回的函数用
	 * 来放弃关注，界面切走项目时调用；重连之后会自动按已记下的目录续订，不必再调一次。
	 */
	watchWorkspace(cwd: string): () => void {
		this.watchedCwds.add(cwd);
		void this.followWorkspace(cwd).catch((error: unknown) => {
			debugLog("client", "Failed to subscribe to the workspace", { cwd, error: String(error) });
		});
		return () => {
			if (!this.watchedCwds.delete(cwd)) {
				return;
			}
			// 退订失败不阻塞界面切走:连接断了的话主机侧会按无订阅者回收
			void this.transport
				.request("unsubscribe", { channel: workspaceChannelFor(cwd) })
				.catch(() => undefined);
		};
	}

	/**
	 * 订阅工作树通道。
	 *
	 * 补不上缺口时按「整体变了」处理：缓冲里缺的动作已经不在了，界面手上那份可能停在任何
	 * 一个中间状态，重取一次最省事。
	 */
	private async followWorkspace(cwd: string): Promise<void> {
		const channel = workspaceChannelFor(cwd);
		const result = await this.transport.request("subscribe", {
			channel,
			since: this.state.workspaceSeq(channel),
		});
		this.state.markWorkspaceSeq(channel, result.seq);
		if (result.resync) {
			this.state.bumpWorkspace(channel);
		}
	}

	/**
	 * 重取一份完整清单替换本地这份，重连与补齐缺口之后用。
	 *
	 * 替换用的是主机回的摘要与状态，不保留本地那份：断线期间本地可能停在运行中，
	 * 只按本地补状态会让它一直卡在那里。
	 */
	async refreshSessionList(cwd?: string): Promise<readonly SessionSummary[]> {
		const items = await this.listSessions(cwd);
		this.state.replaceSessionList(items);
		return items.map((item) => item.summary);
	}

	/** 本机全部自动化任务与各自最近一次运行。 */
	async listAutomations(): Promise<AutomationSummary[]> {
		const result = await this.transport.request("listAutomations", {});
		return result.automations;
	}

	/** 导出全部自动化任务为 JSON 文本。 */
	async exportAutomations(): Promise<string> {
		const result = await this.transport.request("exportAutomations", {});
		return result.json;
	}

	/** 导入自动化任务 JSON；整份校验通过才写入，返回新建的任务定义。 */
	async importAutomations(json: string): Promise<AutomationDefinition[]> {
		const result = await this.transport.request("importAutomations", { json });
		return result.automations;
	}

	/** 自动化调度设置（全局并发上限）。 */
	async getAutomationSettings(): Promise<AutomationSettings> {
		const result = await this.transport.request("getAutomationSettings", {});
		return result.settings;
	}

	/** 保存自动化调度设置。 */
	async saveAutomationSettings(settings: AutomationSettings): Promise<AutomationSettings> {
		const result = await this.transport.request("saveAutomationSettings", { settings });
		return result.settings;
	}

	/** 某个自动化任务的运行历史。 */
	async listAutomationRuns(automationId: string, limit?: number): Promise<AutomationRun[]> {
		const result = await this.transport.request("listAutomationRuns", {
			automationId,
			...(limit === undefined ? {} : { limit }),
		});
		return result.runs;
	}

	/** 新建或更新自动化任务。 */
	async saveAutomation(draft: AutomationDraft): Promise<AutomationDefinition> {
		const result = await this.transport.request("saveAutomation", { draft });
		return result.automation;
	}

	/** 删除自动化任务及其运行历史。 */
	async removeAutomation(id: string): Promise<void> {
		await this.transport.request("removeAutomation", { id });
	}

	/** 手动运行一次自动化任务。 */
	async runAutomationNow(id: string): Promise<AutomationRun> {
		const result = await this.transport.request("runAutomationNow", { id });
		return result.run;
	}

	/** 取消一条未终态的自动化运行。 */
	async cancelAutomationRun(runId: string): Promise<boolean> {
		const result = await this.transport.request("cancelAutomationRun", { runId });
		return result.cancelled;
	}

	/** 列出本机全部已安装宿主插件摘要。 */
	async listPlugins(): Promise<PluginSummary[]> {
		const result = await this.transport.request("listPlugins", {});
		return result.plugins;
	}

	/** 获取单个宿主插件详情（含 README 与权限声明）。 */
	async getPluginDetail(pluginId: string): Promise<PluginDetail> {
		return await this.transport.request("getPluginDetail", { pluginId });
	}

	/** 安装宿主插件（本地路径或 Git 地址）。 */
	async installPlugin(source: string): Promise<{ plugin: PluginSummary; plugins: PluginSummary[] }> {
		return await this.transport.request("installPlugin", { source });
	}

	/** 检测全部 Git 托管宿主插件是否存在远端新提交。 */
	async checkPluginUpdates(): Promise<PluginSummary[]> {
		const result = await this.transport.request("checkPluginUpdates", {});
		return result.plugins;
	}

	/** 更新指定或全部可更新插件，或热重载本地直挂插件。 */
	async updatePlugin(
		pluginId?: string,
	): Promise<{ plugin?: PluginSummary; plugins: PluginSummary[]; updatedIds: string[] }> {
		return await this.transport.request("updatePlugin", pluginId === undefined ? {} : { pluginId });
	}

	/** 卸载宿主插件并返回最新列表。 */
	async removePlugin(pluginId: string): Promise<PluginSummary[]> {
		const result = await this.transport.request("removePlugin", { pluginId });
		return result.plugins;
	}

	/** 启用或停用宿主插件。 */
	async setPluginEnabled(
		pluginId: string,
		enabled: boolean,
	): Promise<{ plugin: PluginSummary; plugins: PluginSummary[] }> {
		return await this.transport.request("setPluginEnabled", { pluginId, enabled });
	}

	/** 固定或取消固定宿主插件到侧栏。 */
	async setPluginPinned(
		pluginId: string,
		pinned: boolean,
	): Promise<{ plugin: PluginSummary; plugins: PluginSummary[] }> {
		return await this.transport.request("setPluginPinned", { pluginId, pinned });
	}

	/** 获取安全内联后的插件页面 HTML 文档。 */
	async getPluginPageHtml(pluginId: string, pageId: string): Promise<PluginPageDocument> {
		return await this.transport.request("getPluginPageHtml", { pluginId, pageId });
	}

	/** 调用已启用插件注册的后端 RPC 方法。 */
	async invokePluginRpc(pluginId: string, method: string, params?: unknown): Promise<unknown> {
		const result = await this.transport.request("invokePluginRpc", {
			pluginId,
			method,
			...(params === undefined ? {} : { params }),
		});
		return result.data;
	}

	/** 列出会话。指定 cwd / agentId 时仅取匹配子集，scope 缺省是侧栏那一份（不含归档）。 */
	async listSessions(
		cwd?: string,
		agentId?: string,
		scope?: "workspace" | "archived",
	): Promise<readonly SessionListItem[]> {
		const params: RequestParams["listSessions"] = {
			...(cwd === undefined ? {} : { cwd }),
			...(agentId === undefined ? {} : { agentId }),
			...(scope === undefined ? {} : { scope }),
		};
		const result = await this.transport.request("listSessions", params);
		return result.sessions;
	}

	/** 列出主机上已登记的项目，并同步更新本地 store。 */
	async refreshProjects(): Promise<readonly ProjectRecord[]> {
		const result = await this.transport.request("listProjects", {});
		this.state.replaceProjects(result.projects);
		return result.projects;
	}

	/** 仅查询主机持久化的项目列表。 */
	async listProjects(): Promise<readonly ProjectRecord[]> {
		const result = await this.transport.request("listProjects", {});
		return result.projects;
	}

	/** 在主机持久化登记或刷新一个项目目录，并把最新清单写进 store。 */
	async addProject(cwd: string, name?: string): Promise<ProjectRecord> {
		return await this.exclusive(async () => {
			const params: RequestParams["addProject"] = name === undefined ? { cwd } : { cwd, name };
			const result = await this.transport.request("addProject", params);
			this.state.replaceProjects(result.projects);
			return result.project;
		});
	}

	/** 修改已登记项目的自定义名称（传 undefined 清回默认末段目录名）。 */
	async renameProject(path: string, name: string | undefined): Promise<ProjectRecord> {
		return await this.exclusive(async () => {
			const params: RequestParams["renameProject"] = name === undefined ? { path } : { path, name };
			const result = await this.transport.request("renameProject", params);
			this.state.replaceProjects(result.projects);
			return result.project;
		});
	}

	/** 从主机项目清单中移除条目（不影响磁盘目录与既有会话）。 */
	async removeProject(path: string): Promise<void> {
		await this.exclusive(async () => {
			const result = await this.transport.request("removeProject", { path });
			this.state.replaceProjects(result.projects);
		});
	}

	/** 列出主机上活跃的 worktree，并在全局刷新时同步更新本地 store。 */
	async refreshWorktrees(projectPath?: string): Promise<readonly WorktreeRecord[]> {
		const params: RequestParams["listWorktrees"] = projectPath === undefined ? {} : { projectPath };
		const result = await this.transport.request("listWorktrees", params);
		if (projectPath === undefined) {
			this.state.replaceWorktrees(result.worktrees);
		}
		return result.worktrees;
	}

	/** 仅查询主机记录的活跃 worktree 列表。 */
	async listWorktrees(projectPath?: string): Promise<readonly WorktreeRecord[]> {
		const params: RequestParams["listWorktrees"] = projectPath === undefined ? {} : { projectPath };
		const result = await this.transport.request("listWorktrees", params);
		return result.worktrees;
	}

	/** 删除一个 Git worktree（并同步更新本地 worktree 列表）。 */
	async removeWorktree(
		path: string,
		options?: { force?: boolean; deleteBranch?: boolean },
	): Promise<{ removedBranch?: string }> {
		return await this.exclusive(async () => {
			const result = await this.transport.request("removeWorktree", {
				path,
				...(options?.force === true ? { force: true } : {}),
				...(options?.deleteBranch !== undefined ? { deleteBranch: options.deleteBranch } : {}),
			});
			this.state.replaceWorktrees(result.worktrees);
			return result.removedBranch === undefined ? {} : { removedBranch: result.removedBranch };
		});
	}

	/** 查询主机可用的代理后端与 ACP 注册配置。 */
	async listAgents(): Promise<{ agents: AgentAvailability[]; profiles: AcpAgentProfile[] }> {
		return await this.transport.request("listAgents", {});
	}

	/** 对指定代理后端执行可用性与握手探测。 */
	async probeAgent(agentId: string): Promise<AgentAvailability> {
		const result = await this.transport.request("probeAgent", { agentId });
		return result.agent;
	}

	async getAcpDraftConfig(
		params: RequestParams["getAcpDraftConfig"],
	): Promise<RequestResults["getAcpDraftConfig"]> {
		return await this.transport.request("getAcpDraftConfig", params);
	}

	/** 启动指定 ACP 后端的交互式登录流程。 */
	async acpLoginStart(agentId: string): Promise<{ loginId: string; authUrl?: string }> {
		return await this.transport.request("acpLoginStart", { agentId });
	}

	/** 提交授权码完成 ACP 登录并返回最新后端状态。 */
	async acpLoginSubmit(loginId: string, code: string): Promise<AgentAvailability> {
		const result = await this.transport.request("acpLoginSubmit", { loginId, code });
		return result.agent;
	}

	/** 取消正在进行的 ACP 登录流程。 */
	async acpLoginCancel(loginId: string): Promise<void> {
		await this.transport.request("acpLoginCancel", { loginId });
	}

	/** 读取主机（及可选项目目录）的 MCP 服务器配置状态。 */
	async getMcpConfig(cwd?: string): Promise<McpConfigState> {
		return await this.transport.request("getMcpConfig", cwd === undefined ? {} : { cwd });
	}

	/** 新增、更新或重命名单个 MCP 服务器条目。 */
	async saveMcpServer(input: {
		name: string;
		config: McpServerConfig;
		scope?: McpConfigScope;
		cwd?: string;
		previousName?: string;
	}): Promise<McpConfigState> {
		return await this.transport.request("saveMcpServer", input);
	}

	/** 在指定项目的 `.pi/mcp.json` 中设置或清除全局服务器的轻量化覆写。 */
	async setMcpProjectOverride(
		cwd: string,
		name: string,
		patch: McpOverridePatch | null,
	): Promise<McpConfigState> {
		return await this.transport.request("setMcpProjectOverride", { cwd, name, patch });
	}

	/** 删除指定作用域的 MCP 服务器配置。 */
	async removeMcpServer(
		name: string,
		options?: { scope?: McpConfigScope; cwd?: string },
	): Promise<McpConfigState> {
		return await this.transport.request("removeMcpServer", {
			name,
			...(options?.scope === undefined ? {} : { scope: options.scope }),
			...(options?.cwd === undefined ? {} : { cwd: options.cwd }),
		});
	}

	/** 探测单个已配置 MCP 服务器的连接与工具列表。 */
	async probeMcpServer(name: string, cwd?: string): Promise<McpProbeResult> {
		return await this.transport.request("probeMcpServer", {
			name,
			...(cwd === undefined ? {} : { cwd }),
		});
	}

	/** 批量导入 `mcpServers` / `servers` JSON。 */
	async importMcpServers(input: {
		jsonText: string;
		scope?: McpConfigScope;
		cwd?: string;
		overwrite?: boolean;
	}): Promise<McpImportResult> {
		return await this.transport.request("importMcpServers", input);
	}

	/** 启动指定 HTTP MCP 服务器的 OAuth 授权流程。 */
	async mcpOAuthStart(name: string, cwd?: string): Promise<McpOAuthStatus> {
		return await this.transport.request("mcpOAuthStart", {
			name,
			...(cwd === undefined ? {} : { cwd }),
		});
	}

	/** 查询一次 MCP OAuth 授权状态。 */
	async mcpOAuthStatus(loginId: string): Promise<McpOAuthStatus> {
		return await this.transport.request("mcpOAuthStatus", { loginId });
	}

	/** 提交重定向 URL 完成远端/无法回环时的 MCP OAuth 授权。 */
	async mcpOAuthSubmitRedirect(loginId: string, redirectUrl: string): Promise<McpOAuthStatus> {
		return await this.transport.request("mcpOAuthSubmitRedirect", { loginId, redirectUrl });
	}

	/** 取消一次进行中的 MCP OAuth 授权。 */
	async mcpOAuthCancel(loginId: string): Promise<{ cancelled: boolean }> {
		return await this.transport.request("mcpOAuthCancel", { loginId });
	}

	/** 清除指定 MCP 服务器的 OAuth 凭据。 */
	async mcpOAuthLogout(name: string, cwd?: string): Promise<McpConfigState> {
		return await this.transport.request("mcpOAuthLogout", {
			name,
			...(cwd === undefined ? {} : { cwd }),
		});
	}

	/** 提供方清单，含是否已配置凭证与模型数量。 */
	async listProviders(): Promise<ProviderInfo[]> {
		const result = await this.transport.request("providers", {});
		return result.providers;
	}

	/** 保存提供方凭证，返回更新后的提供方清单。密钥只上行，不回传。 */
	async saveCredential(providerId: string, apiKey: string): Promise<ProviderInfo[]> {
		const result = await this.transport.request("saveCredential", { providerId, apiKey });
		return result.providers;
	}

	/** 删除提供方凭证，返回更新后的提供方清单。 */
	async deleteCredential(providerId: string): Promise<ProviderInfo[]> {
		const result = await this.transport.request("deleteCredential", { providerId });
		return result.providers;
	}

	/**
	 * 开始一条提供方登录，返回这次登录的标识。
	 *
	 * 流程跑在主机上，进展从模型通道推过来；同一提供方已有登录在跑时主机侧拒绝。
	 */
	async startProviderLogin(providerId: string, authType: ProviderLoginType = "api_key"): Promise<string> {
		const result = await this.transport.request("providerLoginStart", { providerId, authType });
		return result.loginId;
	}

	/** 回答登录中的一步。返回假表示这一步已经不需要回答了。 */
	async respondProviderLogin(loginId: string, promptId: string, value: string | null): Promise<boolean> {
		const result = await this.transport.request("providerLoginRespond", { loginId, promptId, value });
		return result.accepted;
	}

	/** 中止一条登录。 */
	async cancelProviderLogin(loginId: string): Promise<boolean> {
		const result = await this.transport.request("providerLoginCancel", { loginId });
		return result.cancelled;
	}

	/** 模型清单，指定提供方时只列该提供方的模型。 */
	async listModels(providerId?: string): Promise<ModelInfo[]> {
		const result = await this.transport.request("models", providerId === undefined ? {} : { providerId });
		return result.models;
	}

	/**
	 * 列出当前可用的模型。
	 *
	 * 只包含已配置凭证的提供方，模型清单也按凭证收窄过（例如按密钥可用的子集），
	 * 模型选择器用它，设置里那份完整清单仍然走 listModels。
	 */
	async listAvailableModels(): Promise<ModelInfo[]> {
		const result = await this.transport.request("availableModels", {});
		return result.models;
	}

	/** 列出项目里的一个目录，path 为空串表示项目根。 */
	async listDirectory(cwd: string, path = ""): Promise<FileEntry[]> {
		const result = await this.transport.request("listDirectory", { cwd, path });
		return result.entries;
	}

	/** 读一个文件；文本按 UTF-8 解码，二进制与超大文件只给类型与大小。 */
	async readFile(cwd: string, path: string): Promise<FileContent> {
		return await this.transport.request("readFile", { cwd, path });
	}

	/**
	 * 写回一个文本文件。
	 *
	 * 带上读或上次写拿到的 revision；磁盘上的内容已经变过时主机回 `file_conflict`。
	 */
	async writeFile(
		cwd: string,
		path: string,
		content: string,
		expectedRevision: string,
	): Promise<FileWriteResult> {
		return await this.transport.request("writeFile", { cwd, path, content, expectedRevision });
	}

	/**
	 * 列出项目工作树相对 HEAD 的改动。
	 *
	 * 口径是 git：已暂存与未暂存合在一份，未跟踪文件单独标出来；不是 git 仓库时
	 * 返回 isRepo 为假。
	 */
	async gitStatus(cwd: string, options: { force?: boolean; scope?: GitDiffScope } = {}): Promise<GitStatus> {
		return await this.transport.request("gitStatus", {
			cwd,
			...(options.force === true ? { force: true } : {}),
			...(options.scope === undefined ? {} : { scope: options.scope }),
		});
	}

	/**
	 * 列出当前分支的提交，从新到旧。
	 *
	 * 不给 `limit` 就是整段历史；给 `limit` / `skip` 时按页取，返回的 `hasMore` 说明后面
	 * 还有没有更旧的提交。
	 */
	async gitCommits(
		cwd: string,
		options: { force?: boolean; limit?: number; skip?: number } = {},
	): Promise<GitCommits> {
		return await this.transport.request("gitCommits", {
			cwd,
			...(options.force === true ? { force: true } : {}),
			...(options.limit === undefined ? {} : { limit: options.limit }),
			...(options.skip === undefined ? {} : { skip: options.skip }),
		});
	}

	/** 取一次提交相对第一父提交的改动清单。 */
	async gitCommit(cwd: string, sha: string): Promise<GitCommitDetail> {
		return await this.transport.request("gitCommit", { cwd, sha });
	}

	/** 取一次提交里某个文件的补丁；重命名文件同时带上旧路径。 */
	async gitCommitDiff(cwd: string, sha: string, path: string, oldPath?: string): Promise<GitDiff> {
		return await this.transport.request(
			"gitCommitDiff",
			oldPath === undefined ? { cwd, sha, path } : { cwd, sha, path, oldPath },
		);
	}

	/** 取单个文件相对指定基准的补丁；未跟踪文件由主机按「从空文件新增」合成。 */
	async gitDiff(cwd: string, path: string, untracked = false, scope?: GitDiffScope): Promise<GitDiff> {
		return await this.transport.request("gitDiff", {
			cwd,
			path,
			...(untracked ? { untracked: true } : {}),
			...(scope === undefined ? {} : { scope }),
		});
	}

	/** 暂存并创建一次提交。 */
	async gitCreateCommit(cwd: string, options: { message: string; includeUnstaged: boolean }): Promise<void> {
		await this.transport.request("gitCreateCommit", {
			cwd,
			message: options.message,
			includeUnstaged: options.includeUnstaged,
		});
	}

	/** 暂存当前变更并修补进最新提交。 */
	async gitAmendCommit(cwd: string): Promise<void> {
		await this.transport.request("gitAmendCommit", { cwd });
	}

	/** 推送当前分支到远端。 */
	async gitPush(cwd: string): Promise<void> {
		await this.transport.request("gitPush", { cwd });
	}

	/** 查询项目目录的本地分支列表、当前检出分支与工作树脏态。 */
	async gitBranches(cwd: string): Promise<GitBranchesResult> {
		return await this.transport.request("gitBranches", { cwd });
	}

	/** 在指定工作目录切换到另一条本地分支。 */
	async gitCheckout(cwd: string, branch: string): Promise<GitBranchesResult> {
		return await this.transport.request("gitCheckout", { cwd, branch });
	}

	/** 列出用户自己添加的提供方。 */
	async listCustomProviders(): Promise<CustomProviderInfo[]> {
		const result = await this.transport.request("listCustomProviders", {});
		return result.providers;
	}

	/** 新增或修改一个自定义提供方，返回更新后的清单。 */
	async saveCustomProvider(provider: CustomProviderInput): Promise<CustomProviderInfo[]> {
		const result = await this.transport.request("saveCustomProvider", { provider });
		return result.providers;
	}

	/** 删除一个自定义提供方，返回更新后的清单。 */
	async removeCustomProvider(providerId: string): Promise<CustomProviderInfo[]> {
		const result = await this.transport.request("removeCustomProvider", { providerId });
		return result.providers;
	}

	/** 设置提供方的接口地址，空串恢复默认，返回更新后的提供方清单。 */
	/** 用指定模型发一次最小请求，返回是否成功、耗时与失败原因。 */
	async testModel(ref: ModelRef): Promise<{ ok: boolean; latencyMs: number; message?: string }> {
		return await this.transport.request("testModel", { provider: ref.provider, id: ref.id });
	}

	/** 取一份诊断文本，由宿主决定写到哪个文件。 */
	async diagnostics(): Promise<string> {
		const result = await this.transport.request("diagnostics", {});
		return result.text;
	}

	/**
	 * pi 的默认设置（默认模型与默认思考档位）。
	 *
	 * 存在 pi 自己的设置里，新建会话时由它开局；字段为空表示由 pi 自己决定。
	 */
	async getAgentDefaults(): Promise<AgentDefaults> {
		return await this.transport.request("getAgentDefaults", {});
	}

	/** 改 pi 的默认设置，只传要改的字段；思考档位传 null 表示清掉。 */
	async setAgentDefaults(patch: {
		model?: ModelRef;
		thinkingLevel?: ThinkingLevel | null;
		autoCompaction?: boolean;
	}): Promise<AgentDefaults> {
		return await this.transport.request("setAgentDefaults", {
			...(patch.model === undefined ? {} : { model: patch.model }),
			...(patch.thinkingLevel === undefined ? {} : { thinkingLevel: patch.thinkingLevel }),
			...(patch.autoCompaction === undefined ? {} : { autoCompaction: patch.autoCompaction }),
		});
	}

	/**
	 * 从上游的 `/v1/models` 拉模型清单，用来填自定义提供方的模型表。
	 *
	 * 没给 `apiKey` 时主机用这个提供方已经存下的密钥；新建的提供方还没存，就把输入框里的值带过来。
	 */
	async fetchProviderModels(input: {
		baseUrl: string;
		providerId?: string;
		apiKey?: string;
		api?: string;
	}): Promise<{ models: UpstreamModel[]; baseUrl: string }> {
		const result = await this.transport.request("fetchProviderModels", {
			baseUrl: input.baseUrl,
			...(input.providerId === undefined ? {} : { providerId: input.providerId }),
			...(input.apiKey === undefined ? {} : { apiKey: input.apiKey }),
			...(input.api === undefined ? {} : { api: input.api }),
		});
		return result;
	}

	/** 读主机上保存的界面偏好设置。 */
	async getSettings(): Promise<FacetSettings> {
		const result = await this.transport.request("getSettings", {});
		return result.settings;
	}

	/** 整份保存界面偏好设置，返回主机实际存下的那份。 */
	async saveSettings(settings: FacetSettings): Promise<FacetSettings> {
		const result = await this.transport.request("updateSettings", { settings });
		return result.settings;
	}

	/** 读用户级 AGENTS.md 的内容与路径；文件不存在时内容为空串。 */
	async getAgentsPrompt(): Promise<{
		content: string;
		path: string;
		defaultContent?: string;
		piInstalled?: boolean;
	}> {
		return await this.transport.request("getAgentsPrompt", {});
	}

	/** 写用户级 AGENTS.md，返回实际写入的内容与路径。 */
	async setAgentsPrompt(content: string): Promise<{ content: string; path: string }> {
		return await this.transport.request("setAgentsPrompt", { content });
	}

	/** 把全局指令同步到 pi 的用户级 AGENTS.md，返回目标路径。 */
	async syncAgentsPromptToPi(content: string): Promise<{ path: string }> {
		return await this.transport.request("syncAgentsPromptToPi", { content });
	}

	/** 读用户级 APPEND_SYSTEM.md 的内容与路径；文件不存在时内容为空串。 */
	async getAppendPrompt(): Promise<{ content: string; path: string; defaultContent?: string }> {
		return await this.transport.request("getAppendPrompt", {});
	}

	/** 写用户级 APPEND_SYSTEM.md，返回实际写入的内容与路径。 */
	async setAppendPrompt(content: string): Promise<{ content: string; path: string }> {
		return await this.transport.request("setAppendPrompt", { content });
	}

	/** 读主机上可用的终端，顺序即「更可能是用户想要的」。 */
	async listTerminalProfiles(): Promise<TerminalProfileInfo[]> {
		const result = await this.transport.request("listTerminalProfiles", {});
		return result.profiles;
	}

	/** 列出当前主机上可用的技能清单。 */
	async listSkills(): Promise<SkillInfo[]> {
		const result = await this.transport.request("listSkills", {});
		return result.skills;
	}

	/** 列出当前主机已配置的扩展与技能包及解析诊断。 */
	async listPackages(): Promise<PackageListResult> {
		return await this.transport.request("listPackages", {});
	}

	/** 安装扩展/技能包并返回最新包列表。 */
	async installPackage(source: string): Promise<PackageListResult> {
		return await this.transport.request("installPackage", { source });
	}

	/** 卸载扩展/技能包并返回最新包列表。 */
	async removePackage(source: string): Promise<PackageListResult> {
		return await this.transport.request("removePackage", { source });
	}

	/** 更新指定或全部已安装的扩展/技能包并返回最新包列表。 */
	async updatePackages(source?: string): Promise<PackageListResult> {
		return await this.transport.request("updatePackages", source === undefined ? {} : { source });
	}

	/** 在主机侧文件管理器打开一个目录，会话菜单用它打开会话所在的工作目录。 */
	async revealPath(path: string): Promise<void> {
		await this.transport.request("revealPath", { path });
	}

	/**
	 * 会话改名。
	 *
	 * 排在会话级队列里执行，改名与切换不会互相插队；已打开的会话由主机改运行态，没打开的
	 * 会话离线追加一条会话信息条目。
	 */
	/** 归档：冻结并移出日常视野。运行中的会话主机侧会拒绝。 */
	async archiveSession(sessionFile: string): Promise<void> {
		await this.exclusive(async () => await this.transport.request("archiveSession", { sessionFile }));
	}

	/** 置顶：钉在活跃区最前，并且超期也不被扫描归档。 */
	async pinSession(sessionFile: string, pinned: boolean): Promise<void> {
		await this.exclusive(async () => await this.transport.request("pinSession", { sessionFile, pinned }));
	}

	/** 手动收起：阶段性收进收起区，仍可搜索、发消息即复活。 */
	async settleSession(sessionFile: string): Promise<void> {
		await this.exclusive(async () => await this.transport.request("settleSession", { sessionFile }));
	}

	/** 展开：回到活跃区。 */
	async unsettleSession(sessionFile: string): Promise<void> {
		await this.exclusive(async () => await this.transport.request("unsettleSession", { sessionFile }));
	}

	/** 解档：回到活跃区。 */
	async unarchiveSession(sessionFile: string): Promise<void> {
		await this.exclusive(async () => await this.transport.request("unarchiveSession", { sessionFile }));
	}

	async renameSession(sessionFile: string, name: string | undefined): Promise<void> {
		await this.exclusive(
			async () =>
				await this.transport.request(
					"renameSession",
					name === undefined ? { sessionFile } : { sessionFile, name },
				),
		);
	}

	/** 让主机按自动命名设置重新为会话生成名称并写回。 */
	async autoRenameSession(sessionFile: string): Promise<string> {
		const result = await this.exclusive(
			async () => await this.transport.request("autoRenameSession", { sessionFile }),
		);
		return result.name;
	}

	/**
	 * 把这些会话标记为已读。
	 *
	 * 水位记在主机上，多端看到同一份未读结果；批量发是因为切换会话时可能一次带上好几条。
	 */
	async markSessionsSeen(sessionFiles: readonly string[]): Promise<void> {
		if (sessionFiles.length === 0) {
			return;
		}
		await this.exclusive(
			async () => await this.transport.request("markSessionsSeen", { sessionFiles: [...sessionFiles] }),
		);
	}

	/**
	 * 删除会话。
	 *
	 * 删的是当前打开的会话时，连接上的订阅与本地投影一并清掉，界面回到没有会话的状态。
	 */
	async deleteSession(sessionFile: string): Promise<void> {
		await this.exclusive(async () => {
			await this.transport.request("deleteSession", { sessionFile });
			const runtime = this.runtimeForFile(sessionFile);
			if (runtime !== undefined) {
				// 已经在会话队列里，直接释放；再调 release() 会排到当前任务后面形成死锁
				await this.releaseRuntime(runtime);
			}
		});
	}

	/**
	 * 会话级操作排队执行。
	 *
	 * 快速切换时后一次进入要等前一次收尾,最后一次选择的打开结果就是留在界面上的那份;
	 * 上一次失败也不影响下一次进入。
	 */
	private async exclusive<T>(work: () => Promise<T>): Promise<T> {
		const run = this.lifecycle.then(work, work);
		this.lifecycle = run.then(
			() => undefined,
			() => undefined,
		);
		return await run;
	}

	/**
	 * 切到另一个会话。
	 *
	 * 已经在缓存的会话直接激活，不再重新打开；新会话建立订阅后替换当前视图，
	 * 旧会话保留在缓存里供标签来回切换。
	 */
	async switchSession(sessionFile: string): Promise<OpenedSession> {
		return await this.exclusive(async () => {
			const cached = this.runtimeForFile(sessionFile);
			if (cached !== undefined) {
				this.activate(cached);
				return cached.opened;
			}
			return await this.openUnlocked(sessionFile);
		});
	}

	/**
	 * 打开已有会话。
	 *
	 * 先订阅再取历史:订阅返回的序号作为基线,此后的动作按序应用,历史只补进视图。
	 * 主机报告缓冲缺口时,快照与最近一页历史会重新装载。
	 */
	async openSession(sessionFile: string): Promise<OpenedSession> {
		return await this.switchSession(sessionFile);
	}

	/**
	 * 新建会话并进入。
	 *
	 * 参数缺省时由主机取默认工作目录与模型;返回与打开会话相同的句柄。
	 */
	async createSession(params: RequestParams["createSession"] = {}): Promise<OpenedSession> {
		return await this.exclusive(async () => {
			const snapshot = await this.transport.request("createSession", params);
			return await this.beginSession(snapshot);
		});
	}

	private async openUnlocked(sessionFile: string): Promise<OpenedSession> {
		const cached = this.runtimeForFile(sessionFile);
		if (cached !== undefined) {
			this.activate(cached);
			return cached.opened;
		}
		const snapshot = await this.transport.request("openSession", { sessionFile });
		const existing = this.runtimes.get(snapshot.id);
		if (existing !== undefined) {
			this.activate(existing);
			return existing.opened;
		}
		return await this.beginSession(snapshot);
	}

	/**
	 * 订阅两条通道并从基线开始装载历史。打开与新建共用。
	 *
	 * 中途任何一步失败都把已建立的订阅退掉、视图丢掉,不留半个打开状态,调用方可以直接重试。
	 */
	private async beginSession(snapshot: SessionSnapshot): Promise<OpenedSession> {
		// 记下已经订上的通道,失败时逐个退掉,不留半个打开状态
		const subscribed: Channel[] = [];
		const previous = this.active;
		try {
			return await this.beginSubscribed(snapshot, subscribed);
		} catch (error) {
			await this.abandonSession(snapshot.id, subscribed);
			const failed = this.runtimes.get(snapshot.id);
			if (failed !== undefined) this.removeRuntime(failed);
			// 失败不牵连已经打开的会话
			if (previous !== undefined) this.activate(previous);
			throw error;
		}
	}

	/** 退掉已建立的订阅并丢掉这个会话的视图。 */
	private async abandonSession(sessionId: string, subscribed: readonly Channel[]): Promise<void> {
		const channels = SessionStore.channelsFor(sessionId);
		for (const channel of subscribed) {
			try {
				await this.transport.request("unsubscribe", { channel });
			} catch {
				// 退订失败不阻塞清理:连接已经断了,主机侧会按无订阅者回收
			}
		}
		this.state.drop(channels.session);
		this.state.drop(channels.chat);
	}

	private async beginSubscribed(snapshot: SessionSnapshot, subscribed: Channel[]): Promise<OpenedSession> {
		const channels = SessionStore.channelsFor(snapshot.id);
		this.state.ensureSession(channels.session, snapshot);
		this.state.ensureChat(channels.chat);

		const sessionSub = await this.transport.request("subscribe", { channel: channels.session });
		subscribed.push(channels.session);
		this.state.markSeq(channels.session, sessionSub.seq);
		if (sessionSub.session) {
			this.state.ensureSession(channels.session, sessionSub.session);
		}
		const chatSub = await this.transport.request("subscribe", { channel: channels.chat });
		subscribed.push(channels.chat);
		this.state.markSeq(channels.chat, chatSub.seq);

		const opened: OpenedSession = {
			sessionId: snapshot.id,
			file: snapshot.file,
			sessionChannel: channels.session,
			chatChannel: channels.chat,
			snapshot,
		};
		const runtime = this.createRuntime(opened);
		this.runtimes.set(snapshot.id, runtime);

		if (chatSub.resync) {
			await this.reloadRecent(runtime);
		} else {
			const page = await this.fetchPages(snapshot.id, this.initialPages);
			this.applyHistory(runtime, page);
		}

		// 等首屏历史装载进 store 后再切激活会话，避免界面先闪一帧空消息页
		this.activate(runtime);

		if (!this.isGapWatched) {
			this.isGapWatched = true;
			this.stops.push(this.state.onGap((gap) => this.handleGap(gap)));
		}
		return opened;
	}

	/** 往更早的方向再加载一页。 */
	async loadOlder(): Promise<{ loaded: number; hasMore: boolean }> {
		const runtime = this.active;
		if (runtime === undefined) {
			return { loaded: 0, hasMore: false };
		}
		if (runtime.olderTask !== undefined) {
			return await runtime.olderTask;
		}
		const cursor = runtime.olderCursor;
		if (cursor === undefined) {
			return { loaded: 0, hasMore: false };
		}
		const epoch = runtime.historyEpoch;
		const task = this.loadOlderPage(runtime, cursor, epoch);
		runtime.olderTask = task;
		try {
			return await task;
		} finally {
			if (runtime.olderTask === task) {
				runtime.olderTask = undefined;
			}
		}
	}

	private async loadOlderPage(
		runtime: SessionRuntime,
		cursor: string,
		epoch: number,
	): Promise<{ loaded: number; hasMore: boolean }> {
		const opened = runtime.opened;
		const page = await this.transport.request("entries", {
			sessionId: opened.sessionId,
			cursor,
			limit: this.pageSize,
		});
		if (
			this.runtimes.get(opened.sessionId) !== runtime ||
			runtime.historyEpoch !== epoch ||
			runtime.olderCursor !== cursor
		) {
			return { loaded: 0, hasMore: runtime.olderCursor !== undefined };
		}
		this.state.prependHistory(opened.chatChannel, page.entries);
		runtime.olderCursor = page.nextCursor;
		return { loaded: page.entries.length, hasMore: runtime.olderCursor !== undefined };
	}

	/** 往更新的方向再加载一页；到最新叶子时自动恢复实时流。 */
	async loadNewer(): Promise<{ loaded: number; hasMore: boolean }> {
		const runtime = this.active;
		if (runtime === undefined) {
			return { loaded: 0, hasMore: false };
		}
		if (runtime.newerTask !== undefined) {
			return await runtime.newerTask;
		}
		const cursor = runtime.newerCursor;
		if (cursor === undefined) {
			return { loaded: 0, hasMore: false };
		}
		const epoch = runtime.historyEpoch;
		const task = this.loadNewerPage(runtime, cursor, epoch);
		runtime.newerTask = task;
		try {
			return await task;
		} finally {
			if (runtime.newerTask === task) {
				runtime.newerTask = undefined;
			}
		}
	}

	private async loadNewerPage(
		runtime: SessionRuntime,
		cursor: string,
		epoch: number,
	): Promise<{ loaded: number; hasMore: boolean }> {
		const opened = runtime.opened;
		const page = await this.transport.request("entries", {
			sessionId: opened.sessionId,
			cursor,
			limit: this.pageSize,
			direction: "newer",
		});
		if (
			this.runtimes.get(opened.sessionId) !== runtime ||
			runtime.historyEpoch !== epoch ||
			runtime.newerCursor !== cursor
		) {
			return { loaded: 0, hasMore: runtime.newerCursor !== undefined };
		}
		this.state.appendHistory(opened.chatChannel, page.entries);
		runtime.newerCursor = page.nextCursor;
		return { loaded: page.entries.length, hasMore: runtime.newerCursor !== undefined };
	}

	/** 跳到指定条目所在的双向历史窗口；若已在当前视图里则直接返回 `true`。 */
	async jumpToEntry(entryId: string): Promise<boolean> {
		const runtime = this.active;
		if (runtime === undefined) {
			return false;
		}
		const currentItems = this.state.chatView(runtime.opened.chatChannel)?.items ?? [];
		if (currentItems.some((item) => item.entry?.id === entryId || item.id === entryId)) {
			return true;
		}
		const opened = runtime.opened;
		const epoch = ++runtime.historyEpoch;
		const half = Math.max(1, Math.floor(this.pageSize / 2));
		const result = await this.transport.request("entriesWindow", {
			sessionId: opened.sessionId,
			anchorEntryId: entryId,
			before: half,
			after: half,
		});
		if (this.runtimes.get(opened.sessionId) !== runtime || runtime.historyEpoch !== epoch) {
			return false;
		}
		this.state.replaceChat(opened.chatChannel, result.entries);
		runtime.olderCursor = result.olderCursor;
		runtime.newerCursor = result.newerCursor;
		return result.entries.some((entry) => entry.id === entryId);
	}

	/** 退出历史跳段窗口，回到最新实时流。 */
	async returnToLive(): Promise<void> {
		const runtime = this.active;
		if (runtime === undefined || runtime.newerCursor === undefined) {
			return;
		}
		await this.reloadRecent(runtime, true);
	}

	/** 读取当前激活会话的轻量大纲索引。 */
	async loadOutline(): Promise<readonly SessionOutlineTurn[]> {
		const runtime = this.active;
		if (runtime === undefined) {
			return [];
		}
		try {
			const result = await this.transport.request("sessionOutline", {
				sessionId: runtime.opened.sessionId,
			});
			return result.turns;
		} catch {
			return [];
		}
	}

	/** 重取会话状态与最近的历史。 */
	async refresh(): Promise<void> {
		const runtime = this.requireRuntime();
		await this.refreshRuntime(runtime);
		await this.reloadRecent(runtime);
	}

	/** 只重取会话状态,不动已装载的历史。状态通道漏帧后用它对齐。 */
	async refreshSession(): Promise<void> {
		await this.refreshRuntime(this.requireRuntime());
	}

	private async refreshRuntime(runtime: SessionRuntime): Promise<void> {
		const snapshot = await this.transport.request("snapshot", { sessionId: runtime.opened.sessionId });
		if (this.runtimes.get(runtime.opened.sessionId) === runtime) {
			this.state.ensureSession(runtime.opened.sessionChannel, snapshot);
		}
	}

	/**
	 * 断线重连之后续订，迟到的重复调用共用同一次。
	 *
	 * 新连接是新的一端,主机那边没有任何订阅记录。按已收到的最后序号续订,
	 * 缓冲能补齐就只补发,补不上就整体重新对齐。
	 */
	async resume(): Promise<void> {
		// 连接就绪会同时惊动连接链路与传输状态监听，两边都来续订一次；重复的请求没有意义
		this.resuming ??= this.resumeOnce().finally(() => {
			this.resuming = undefined;
		});
		return this.resuming;
	}

	/** 续订的实际流程，同一时刻只跑一份。 */
	private async resumeOnce(): Promise<void> {
		// 清单通道与打开的会话无关，重连后总要续订一次
		await this.followSessionList().catch((error: unknown) => {
			debugLog("client", "Failed to subscribe to the session list after reconnect", { error: String(error) });
		});
		await this.followModelLog().catch((error: unknown) => {
			debugLog("client", "Failed to subscribe to the model log after reconnect", { error: String(error) });
		});
		await this.followAutomationLog().catch((error: unknown) => {
			debugLog("client", "Failed to subscribe to the automation log after reconnect", {
				error: String(error),
			});
		});
		for (const cwd of this.watchedCwds) {
			await this.followWorkspace(cwd).catch((error: unknown) => {
				debugLog("client", "Failed to subscribe to the workspace after reconnect", {
					cwd,
					error: String(error),
				});
			});
		}
		const runtime = this.active;
		if (runtime === undefined) {
			return;
		}
		// 新连接的主机给了新的 clientId，旧连接的确认回执不会再回来：悬挂的发送就此作废，
		// 否则草稿永远收不起来，界面一直停在「发送中」
		runtime.pendingSend.clear();
		this.publishPendingSend(runtime);
		// 新连接没有旧订阅，非当前会话的缓存无法继续接收动作；切回时重新打开
		for (const inactive of [...this.runtimes.values()]) {
			if (inactive !== runtime) await this.releaseRuntime(inactive);
		}
		try {
			await this.resumeChannels(runtime);
		} catch (error) {
			// 主机重启过时它已经不记得这个会话,按文件重新打开一次即可接着用
			if (runtime.opened.file !== undefined && isUnknownSession(error)) {
				const file = runtime.opened.file;
				await this.releaseRuntime(runtime);
				await this.switchSession(file);
				return;
			}
			throw error;
		}
	}

	/** 按最后收到的序号续订两个通道,缓冲补不上时整体重新对齐。 */
	private async resumeChannels(runtime: SessionRuntime): Promise<void> {
		const opened = runtime.opened;
		const sessionSub = await this.transport.request("subscribe", {
			channel: opened.sessionChannel,
			since: this.state.lastSeq(opened.sessionChannel),
		});
		this.state.markSeq(opened.sessionChannel, sessionSub.seq);
		const chatSub = await this.transport.request("subscribe", {
			channel: opened.chatChannel,
			since: this.state.lastSeq(opened.chatChannel),
		});
		this.state.markSeq(opened.chatChannel, chatSub.seq);
		if (sessionSub.resync || chatSub.resync) {
			await this.refreshRuntime(runtime);
			await this.reloadRecent(runtime);
			return;
		}
		if (sessionSub.session) {
			this.state.ensureSession(opened.sessionChannel, sessionSub.session);
		}
	}

	/**
	 * 本端有没有一条已经发出去、还没被主机确认的一轮消息。
	 *
	 * 界面在派发之前**同步**读它：`store` 里的同名状态是按帧调度通知的，同一帧里连点两下时
	 * 尚未重绘，只看那段状态拦不住第二下。排队那条不算：它只进队列，不启动新的回合。
	 * `file` 给了就看那个会话（已经切走、缓存还活着的会话也查得到），不给看当前激活的。
	 */
	hasPendingSend(file?: string): boolean {
		const runtime = file === undefined ? this.active : this.runtimeForFile(file);
		if (runtime === undefined) {
			return false;
		}
		for (const pending of runtime.pendingSend.values()) {
			if (pending.kind === "turn") {
				return true;
			}
		}
		return false;
	}

	/**
	 * 发一条消息。
	 *
	 * 界面在主机把这条用户消息放进对话之后才算发出:那之前草稿留在输入框,被拒时用户可以
	 * 直接改或重发。图片随消息一起发，主机侧会把它交给会话。
	 */
	send(text: string, options: SendOptions = {}): number {
		const runtime = this.requireRuntime();
		// 历史跳段窗口里发消息时立即切回实时流，确保新消息可见
		if (runtime.newerCursor !== undefined) {
			runtime.newerCursor = undefined;
			void this.reloadRecent(runtime, true).catch(() => undefined);
		}
		const clientSeq = this.transport.dispatch(runtime.opened.chatChannel, {
			type: "chat/turnStarted",
			text,
			...(options.images === undefined || options.images.length === 0 ? {} : { images: [...options.images] }),
			...(options.refs === undefined || options.refs.length === 0 ? {} : { refs: [...options.refs] }),
			...(options.mentions === undefined || options.mentions.length === 0
				? {}
				: { mentions: [...options.mentions] }),
			...(options.streamingBehavior === undefined ? {} : { streamingBehavior: options.streamingBehavior }),
		});
		runtime.pendingSend.set(clientSeq, { clientSeq, text, kind: "turn" });
		this.publishPendingSend(runtime);
		return clientSeq;
	}

	/**
	 * 排队一条消息。
	 *
	 * 走 pi 的 steering:这一轮还在跑时插进去,当前助手回合的工具调用执行完后、下一次请求
	 * 模型之前生效,不用等整轮结束。主机把这条文字记进队列后回 session/queueChanged。
	 */
	enqueue(text: string): number {
		const runtime = this.requireRuntime();
		const clientSeq = this.transport.dispatch(runtime.opened.sessionChannel, {
			type: "session/pendingMessageSet",
			kind: "steering",
			text,
		});
		runtime.pendingSend.set(clientSeq, { clientSeq, text, kind: "steering" });
		this.publishPendingSend(runtime);
		return clientSeq;
	}

	/** 清空排队,界面把内容还原到输入框。 */
	clearQueue(): number {
		return this.transport.dispatch(this.requireOpened().sessionChannel, { type: "session/queueCleared" });
	}

	/** 将指定索引的后续排队消息转为插话立即发送。 */
	promoteFollowUp(index: number): number {
		return this.transport.dispatch(this.requireOpened().sessionChannel, {
			type: "session/followUpPromoted",
			index,
		});
	}

	/** 从后续排队消息中移除指定条目。 */
	removeFollowUp(index: number): number {
		return this.transport.dispatch(this.requireOpened().sessionChannel, {
			type: "session/followUpRemoved",
			index,
		});
	}

	/** 将全部待插话消息退回到后续排队队列头部。 */
	demoteSteering(): number {
		return this.transport.dispatch(this.requireOpened().sessionChannel, {
			type: "session/steeringDemoted",
		});
	}

	/** 切换当前 ACP 会话的工作模式。 */
	setAcpMode(modeId: string): number {
		return this.transport.dispatch(this.requireOpened().sessionChannel, {
			type: "session/acpModeSet",
			modeId,
		});
	}

	/** 修改当前 ACP 会话的动态配置项。 */
	setAcpConfigOption(configId: string, value: string): number {
		return this.transport.dispatch(this.requireOpened().sessionChannel, {
			type: "session/acpConfigOptionSet",
			configId,
			value,
		});
	}

	/** 主机确认收到这条消息后回调,带上当时的文本。 */
	onSent(listener: (text: string) => void): () => void {
		this.sentListeners.add(listener);
		return () => {
			this.sentListeners.delete(listener);
		};
	}

	/** 中止后主机把未消费的排队消息退回给触发端时回调,由界面还原到输入框。 */
	onQueueReclaimed(listener: (items: ReclaimedQueueItem[], sessionId: string) => void): () => void {
		this.reclaimListeners.add(listener);
		return () => {
			this.reclaimListeners.delete(listener);
		};
	}

	/** 把「有发送在途」同步进会话视图，界面靠它把发送入口锁住。 */
	private publishPendingSend(runtime: SessionRuntime): void {
		let hasPending = false;
		for (const pending of runtime.pendingSend.values()) {
			if (pending.kind === "turn") {
				hasPending = true;
				break;
			}
		}
		this.state.setPendingSend(runtime.opened.sessionChannel, hasPending);
	}

	/** 核销一条在途发送并通知界面收起草稿。 */
	private settlePendingSend(runtime: SessionRuntime, clientSeq: number): void {
		const pending = runtime.pendingSend.get(clientSeq);
		if (pending === undefined) {
			return;
		}
		runtime.pendingSend.delete(clientSeq);
		this.publishPendingSend(runtime);
		this.notifySent(pending.text);
	}

	/** 收到顶层 `dispatch_ack` 时核销对应的在途输入。 */
	private confirmDispatchAck(frame: DispatchAckFrame): void {
		if (!frame.handled || frame.origin.clientId !== this.handshake?.clientId) {
			return;
		}
		const runtime = this.runtimeForChannel(frame.channel);
		if (runtime === undefined || runtime.pendingSend.size === 0) {
			return;
		}
		this.settlePendingSend(runtime, frame.origin.clientSeq);
	}

	/**
	 * 主机确认消息已进入对话或已进队列,通知界面收起草稿。
	 *
	 * 认哪一条由帧自己说了算：带 `origin.clientSeq` 的回执精确核销那一条，其余的同会话
	 * 待确认记录一条不动；没有序号的确认（用户消息落库、排队内容变化）按先发先销，
	 * 只销同类里最早的一条。
	 */
	private confirmSend(frame: ActionFrame): void {
		const runtime = this.runtimeForChannel(frame.channel);
		if (runtime === undefined || runtime.pendingSend.size === 0) {
			return;
		}
		const opened = runtime.opened;
		const fallbackSeq =
			frame.channel === opened.chatChannel && frame.action.type === "chat/messageAppended"
				? frame.action.message.role === "user"
					? this.oldestPending(runtime, "turn")
					: undefined
				: frame.channel === opened.sessionChannel && frame.action.type === "session/queueChanged"
					? this.oldestPending(runtime, undefined, [...frame.action.steering, ...frame.action.followUp])
					: undefined;
		if (fallbackSeq === undefined) {
			return;
		}
		this.settlePendingSend(runtime, fallbackSeq);
	}

	/**
	 * 待确认记录里最早的一条。
	 *
	 * `kind` 给了就只要那一类；不给时两类都算——运行中发出的消息走的是 `send`，客户端按
	 * 「起一轮」记账，主机却把它排进了队列，只按类别认会认不出来。
	 */
	private oldestPending(
		runtime: SessionRuntime,
		kind: PendingSend["kind"] | undefined,
		texts?: readonly string[],
	): number | undefined {
		for (const pending of runtime.pendingSend.values()) {
			if (kind !== undefined && pending.kind !== kind) {
				continue;
			}
			if (texts !== undefined && !texts.includes(pending.text)) {
				continue;
			}
			return pending.clientSeq;
		}
		return undefined;
	}

	/** 通知界面收起草稿。 */
	private notifySent(text: string): void {
		for (const listener of [...this.sentListeners]) {
			listener(text);
		}
	}

	/**
	 * 处理主机拒绝的动作。
	 *
	 * 拒绝帧不进序号流,也不参与归约:这里把原因转成对话视图上的一条错误提示,并让对应的
	 * 发送不再等确认,草稿留在输入框。
	 */
	private handleRejection(frame: ActionFrame, reason: string): void {
		const clientSeq = frame.origin?.clientSeq;
		const runtime = this.runtimeForChannel(frame.channel);
		if (clientSeq !== undefined && runtime !== undefined) {
			runtime.pendingSend.delete(clientSeq);
			this.publishPendingSend(runtime);
		}
		const label =
			frame.action.type === "chat/turnStarted" || frame.action.type === "session/pendingMessageSet"
				? "Send failed"
				: "Action rejected";
		// 提示统一挂在同一会话的对话通道上,会话通道的动作被拒也在这里显示
		const parsed = parseChannel(frame.channel);
		const target = parsed === undefined ? undefined : makeChannel("chat", parsed.id);
		if (target !== undefined) {
			this.state.addNotice(target, { level: "error", message: `${label}:${reason}` });
		}
	}

	/**
	 * 分叉出新会话,并切过去。
	 *
	 * beforeEntryId 是下一轮开始处的条目:分叉点取它之前的那一条,这样这一轮结束后追加的
	 * usage、session_info、compaction 也一并带到新会话。缺省表示复制整条活动分支。
	 * 分叉会在主机侧建出一个新会话文件,原会话保持不动；新会话紧接着被打开订阅,否则它会
	 * 因为没有持有者而在空闲回收的宽限期后关闭。
	 *
	 * 会话正在运行时主机会拒绝分叉:这一轮还没写盘,分叉点对不上。
	 */
	async fork(beforeEntryId?: string): Promise<OpenedSession> {
		const opened = this.requireOpened();
		if (opened.file === undefined) {
			throw new Error("The current session has no file and cannot be forked");
		}
		const forked = await this.transport.request("forkSession", {
			sessionFile: opened.file,
			...(beforeEntryId === undefined ? {} : { beforeEntryId }),
		});
		if (forked.file === undefined) {
			throw new Error("The forked session has no file");
		}
		return await this.switchSession(forked.file);
	}

	/**
	 * 中止当前运行。
	 *
	 * 主机受理后把阶段置为 stopping 并广播 session/phase,界面据此显示停止中。
	 */
	cancel(): number {
		return this.transport.dispatch(this.requireOpened().chatChannel, { type: "chat/turnCancelled" });
	}

	/** 应答绑定发起时的会话；过期应答重取快照，使弹窗及时关闭。 */
	async respondUi(
		requestId: string,
		response: UiResponse,
		sessionId = this.requireOpened().sessionId,
	): Promise<boolean> {
		const opened = this.requireOpened();
		if (opened.sessionId !== sessionId) return false;
		const { accepted } = await this.transport.request("respondUi", { sessionId, requestId, response });
		if (!accepted && this.opened === opened) await this.refreshSession();
		return accepted;
	}

	/**
	 * 会话里能用的命令：界面自带的几条，加上扩展命令、提示词模板与技能。
	 *
	 * 每个会话只请求一次，切换标签不再重取；扩展重新初始化或会话释放后缓存作废。
	 */
	async listCommands(): Promise<SlashCommand[]> {
		const runtime = this.requireRuntime();
		if (runtime.commands !== undefined) {
			return runtime.commands;
		}
		const result = await this.transport.request("listCommands", { sessionId: runtime.opened.snapshot.id });
		if (this.runtimes.get(runtime.opened.sessionId) === runtime) {
			runtime.commands = result.commands;
		}
		return result.commands;
	}

	/** 按需查询当前活动分支的上下文窗口分项拆解。 */
	async contextDetails(): Promise<ContextBreakdown> {
		const runtime = this.requireRuntime();
		return await this.transport.request("contextDetails", { sessionId: runtime.opened.snapshot.id });
	}

	/**
	 * 手动压缩上下文。
	 *
	 * 结果通过会话通道回来的 session/usageChanged 与对话通道的压缩条目反映；这一轮还没结束
	 * 时主机会拒绝并给出原因。
	 */
	compact(): number {
		return this.transport.dispatch(this.requireOpened().sessionChannel, { type: "session/compact" });
	}

	/** 切换模型,结果通过 session/modelChanged 回到视图。 */
	setModel(model: ModelRef, persist = false): number {
		return this.transport.dispatch(this.requireOpened().sessionChannel, {
			type: "session/configChanged",
			model,
			persist,
		});
	}

	/** 切换思考档位,结果通过 session/thinkingLevelChanged 回到视图。 */
	setThinkingLevel(level: ThinkingLevel, persist = false): number {
		return this.transport.dispatch(this.requireOpened().sessionChannel, {
			type: "session/configChanged",
			thinkingLevel: level,
			persist,
		});
	}

	/** 调整当前会话声明给模型的工具集合，结果通过 session/toolsChanged 回到视图。 */
	setActiveTools(activeToolNames: string[]): number {
		return this.transport.dispatch(this.requireOpened().sessionChannel, {
			type: "session/configChanged",
			activeToolNames: [...activeToolNames],
		});
	}

	/** 重载会话扩展、技能与 MCP 配置，刷新命令缓存并按最新快照对齐视图。 */
	async reloadSession(): Promise<void> {
		const runtime = this.requireRuntime();
		const snapshot = await this.transport.request("reloadSession", { sessionId: runtime.opened.sessionId });
		if (this.runtimes.get(runtime.opened.sessionId) === runtime) {
			runtime.commands = undefined;
			this.state.ensureSession(runtime.opened.sessionChannel, snapshot);
		}
	}

	/**
	 * 回退到某条用户消息之前。
	 *
	 * 主机只挪分支指针,会话文件不动;历史在收到 chat/branchMoved 之后重新装载,调用方不必
	 * 处理返回值。
	 */
	revert(entryId: string): number {
		return this.transport.dispatch(this.requireOpened().chatChannel, {
			type: "chat/revertTo",
			entryId,
		});
	}

	/** 退出全部会话:取消订阅并丢掉视图。 */
	async release(): Promise<void> {
		await this.exclusive(() => this.releaseAllUnlocked());
	}

	/**
	 * 放开与这台主机的全部关系。
	 *
	 * 与 `release()` 不同：那个只放掉当前开着的会话，清单与登录状态还留着，同一台主机上
	 * 关掉再重开会话时用得到；换主机或断开主机之后这些东西都属于上一台，必须一并清掉。
	 * 退订先做，手里还握着一条能用的连接时主机才会注销对应的订阅。
	 */
	async disposeHost(): Promise<void> {
		await this.exclusive(async () => {
			await this.releaseAllUnlocked();
			this.stopActions?.();
			this.stopActions = undefined;
			this.stopDispatchAcks?.();
			this.stopDispatchAcks = undefined;
			this.stopState?.();
			this.stopState = undefined;
			this.handshake = undefined;
			this.state.resetHost();
		});
	}

	/** 退掉这两个通道的订阅并丢掉它们的视图。 */
	private async releaseChannels(opened: OpenedSession): Promise<void> {
		for (const channel of [opened.sessionChannel, opened.chatChannel]) {
			try {
				await this.transport.request("unsubscribe", { channel });
			} catch {
				// 连接已经断开时退订会失败,视图照样丢掉
			}
		}
		this.state.drop(opened.sessionChannel);
		this.state.drop(opened.chatChannel);
	}

	/** 释放一个会话运行时，先从登记表拿掉，避免重入。 */
	private async releaseRuntime(runtime: SessionRuntime): Promise<void> {
		const file = runtime.opened.file;
		this.removeRuntime(runtime);
		await this.releaseChannels(runtime.opened);
		if (file !== undefined) {
			for (const listener of [...this.releaseListeners]) {
				listener(file);
			}
		}
	}

	private async releaseAllUnlocked(): Promise<void> {
		for (const runtime of [...this.runtimes.values()]) {
			await this.releaseRuntime(runtime);
		}
	}

	/** 停掉全部监听。 */
	dispose(): void {
		for (const runtime of this.runtimes.values()) {
			if (runtime.retainTimer !== undefined) clearTimeout(runtime.retainTimer);
		}
		for (const stop of this.stops.splice(0)) {
			stop();
		}
	}

	private requireOpened(): OpenedSession {
		if (!this.opened) {
			throw new Error("No session is open");
		}
		return this.opened;
	}

	private requireRuntime(): SessionRuntime {
		const runtime = this.active;
		if (runtime === undefined) {
			throw new Error("No session is open");
		}
		return runtime;
	}

	/**
	 * 序号缺口。对话通道补最近一页历史,状态通道重取快照;
	 * 同一通道正在补齐时不再叠加请求。
	 */
	private handleGap(gap: ChannelGap): void {
		const runtime = this.runtimeForChannel(gap.channel);
		if (runtime === undefined) {
			return;
		}
		// 缺口里可能就有这条发送的确认回执，重新对齐之前先作废，免得永远等下去
		runtime.pendingSend.clear();
		this.publishPendingSend(runtime);
		const opened = runtime.opened;
		if (gap.channel === opened.sessionChannel) {
			if (runtime.resyncing.session) {
				return;
			}
			runtime.resyncing.session = true;
			void this.refreshRuntime(runtime)
				.catch(() => undefined)
				.finally(() => {
					runtime.resyncing.session = false;
				});
			return;
		}
		if (gap.channel === opened.chatChannel) {
			if (runtime.resyncing.chat) {
				return;
			}
			runtime.resyncing.chat = true;
			void this.reloadRecent(runtime)
				.catch(() => undefined)
				.finally(() => {
					runtime.resyncing.chat = false;
				});
		}
	}

	/** 从最新一页开始往前读取若干页，返回按时间升序排列的条目。 */
	private async fetchPages(
		sessionId: string,
		pages: number,
	): Promise<{ entries: Entry[]; nextCursor: string | undefined }> {
		let cursor: string | undefined;
		let entries: Entry[] = [];
		for (let index = 0; index < pages; index += 1) {
			const page: { entries: Entry[]; nextCursor: string | undefined } = await this.transport.request(
				"entries",
				{
					sessionId,
					limit: this.pageSize,
					...(cursor === undefined ? {} : { cursor }),
				},
			);
			entries = [...page.entries, ...entries];
			cursor = page.nextCursor;
			if (cursor === undefined) {
				break;
			}
		}
		return { entries, nextCursor: cursor };
	}

	/** 把读到的一整段历史替换进视图，并更新翻页游标。 */
	private applyHistory(
		runtime: SessionRuntime,
		page: { entries: readonly Entry[]; nextCursor: string | undefined },
	): void {
		this.state.replaceChat(runtime.opened.chatChannel, page.entries);
		runtime.olderCursor = page.nextCursor;
		runtime.newerCursor = undefined;
	}

	/**
	 * 观察已应用的动作。
	 *
	 * 扩展重新初始化时失效命令缓存；分支指针移动后整段重载活动分支历史。
	 */
	private observe(frame: ActionFrame, runtime: SessionRuntime): void {
		const opened = runtime.opened;
		// 扩展重新初始化或会话重载都会改变可用命令，下次取命令列表时重新请求
		if (
			frame.channel === opened.sessionChannel &&
			(frame.action.type === "session/initialized" || frame.action.type === "session/reloaded")
		) {
			runtime.commands = undefined;
			return;
		}
		// 分支指针挪过之后，活动分支换成另一条，已装载的历史整段作废
		if (frame.channel === opened.chatChannel && frame.action.type === "chat/branchMoved") {
			void this.reloadRecent(runtime, true).catch(() => undefined);
			return;
		}
		// 中止回收只发给触发端（未指明目标端时由所有在线端兜底，且仅限实时新帧）
		if (frame.channel === opened.chatChannel && frame.action.type === "chat/queueReclaimed") {
			const { targetClientId, items } = frame.action;
			if (items.length > 0 && (targetClientId === undefined || targetClientId === this.handshake?.clientId)) {
				for (const listener of [...this.reclaimListeners]) {
					listener(items, opened.sessionId);
				}
			}
		}
	}

	/**
	 * 重新装载最近若干页历史。
	 *
	 * 自动恢复只覆盖最近一屏，更早的内容仍由 loadOlder 向前翻。先读到临时页集合，成功后再
	 * 替换视图，失败时旧视图与旧游标都不动。queued 重载按代次丢弃过期结果。
	 */
	private reloadRecent(runtime: SessionRuntime, reset = false): Promise<void> {
		const epoch = ++runtime.historyEpoch;
		const run = runtime.reloadChain.then(async () => {
			if (this.runtimes.get(runtime.opened.sessionId) !== runtime || runtime.historyEpoch !== epoch) {
				return;
			}
			const page = await this.fetchPages(runtime.opened.sessionId, this.initialPages);
			if (this.runtimes.get(runtime.opened.sessionId) !== runtime || runtime.historyEpoch !== epoch) {
				return;
			}
			if (reset) {
				this.state.resetChat(runtime.opened.chatChannel);
			}
			this.applyHistory(runtime, page);
		});
		runtime.reloadChain = run.then(
			() => undefined,
			() => undefined,
		);
		return run;
	}
}
