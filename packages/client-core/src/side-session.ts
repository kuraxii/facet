/**
 * 旁路会话的客户端。
 *
 * 与 `SessionClient` 共享同一组对话/会话通道动作契约（`ChatSessionHandle`），让右侧栏复用
 * 完整的输入区、工具交互、队列、模型切换与通知链路；生命周期按「一个右栏标签一份」独立管理，
 * 不碰主栏 `activeId`、会话清单、模型日志与工作树。
 *
 * 历史加载直接走 `entriesAfter(sessionId, inheritFrom.leafId)`：只取继承点之后的新条目，
 * 不把主栏大历史重复拉进前端，同时让 `chatView()` 引用稳定并从空状态开始展示本次问答。
 */
import type {
	ActionFrame,
	Channel,
	ContextBreakdown,
	DispatchAckFrame,
	InheritedContext,
	ModelRef,
	SessionSnapshot,
	SlashCommand,
	ThinkingLevel,
	UiResponse,
} from "@facet/protocol";
import { makeChannel, parseChannel } from "@facet/protocol";
import type { OpenedSession, ReclaimedQueueItem, SendOptions, SessionTransport } from "./client.ts";
import type { ChatSessionHandle } from "./session-handle.ts";
import type { ChatView, SessionView } from "./state.ts";
import { type ChannelGap, SessionStore } from "./store.ts";

/** 主机是不是不认识这个会话（重启后内存会话会消失）。 */
function isUnknownSession(error: unknown): boolean {
	return (
		typeof error === "object" && error !== null && (error as { code?: unknown }).code === "unknown_session"
	);
}

/** 旁路客户端参数。 */
export interface SideSessionClientOptions {
	transport: SessionTransport;
	/** 返回当前连接的端标识，供 `chat/inputHandled` 与 `chat/queueReclaimed` 精确核销 */
	getClientId?: () => string | undefined;
	/** 服务端已丢失此临时会话（如主机重启）时的回调 */
	onLost?: () => void;
}

interface PendingSideSend {
	readonly clientSeq: number;
	readonly text: string;
}

/**
 * 单个旁路内存会话的客户端。
 *
 * 只订阅自身 `session:<id>` 与 `chat:<id>` 两条通道；连接重连时按 `since` 自动续订并对齐，
 * 销毁时退订并向主机发送 `releaseSession` 立即回收。
 */
export class SideSessionClient implements ChatSessionHandle {
	private readonly transport: SessionTransport;
	private readonly getClientId: (() => string | undefined) | undefined;
	private readonly onLost: (() => void) | undefined;
	private readonly state = new SessionStore();
	private opened: OpenedSession | undefined;
	/** 已经订上的通道，退订与失败回滚都按它走 */
	private readonly subscribed: Channel[] = [];
	private stopActions: (() => void) | undefined;
	private stopDispatchAcks: (() => void) | undefined;
	private stopState: (() => void) | undefined;
	private stopGap: (() => void) | undefined;
	/** 继承段边界：每次拉取只取它之后的新条目 */
	private inheritFrom: InheritedContext | undefined;
	/** 命令清单缓存，扩展重新初始化时清空 */
	private commandsCache: SlashCommand[] | undefined;
	/** 在途发送：按 clientSeq 记下文本，确认后通知界面收起草稿 */
	private readonly pending = new Map<number, PendingSideSend>();
	private readonly sentListeners = new Set<(text: string) => void>();
	private readonly reclaimListeners = new Set<(items: ReclaimedQueueItem[], sessionId: string) => void>();
	private resyncing = { session: false, chat: false };
	private resuming: Promise<void> | undefined;
	private reloadChain: Promise<void> = Promise.resolve();
	private historyEpoch = 0;
	private disposed = false;
	private releaseRemoteOnDispose = true;

	constructor(options: SideSessionClientOptions) {
		this.transport = options.transport;
		this.getClientId = options.getClientId;
		this.onLost = options.onLost;
	}

	/** 旁路问答不做静默裁剪，保持完整本次对话历史。 */
	get historyWatermark(): number {
		return Number.MAX_SAFE_INTEGER;
	}

	/** 继承段之前的历史不进入侧栏，没有向前翻页。 */
	get hasMore(): boolean {
		return false;
	}

	get store(): SessionStore {
		return this.state;
	}

	/** 打开着的会话，未打开或已释放时为空。 */
	get current(): OpenedSession | undefined {
		return this.opened;
	}

	/**
	 * 订上两条通道并初始化空状态视图。
	 *
	 * 若在等待订阅期间外层调用了 `dispose()`，会立刻退订并通知主机回收，不泄漏服务端行。
	 */
	async open(snapshot: SessionSnapshot): Promise<OpenedSession> {
		if (this.disposed) {
			if (this.releaseRemoteOnDispose) {
				await this.tryReleaseRemote(snapshot.id);
			}
			throw new Error("Side session was disposed before opening");
		}
		const channels = SessionStore.channelsFor(snapshot.id);
		this.inheritFrom = snapshot.inheritFrom;
		this.state.ensureSession(channels.session, snapshot);
		this.state.ensureChat(channels.chat);
		const opened: OpenedSession = {
			sessionId: snapshot.id,
			file: snapshot.file,
			sessionChannel: channels.session,
			chatChannel: channels.chat,
			snapshot,
		};
		const localSubscribed: Channel[] = [];
		try {
			const sessionSub = await this.transport.request("subscribe", { channel: channels.session });
			localSubscribed.push(channels.session);
			if (this.disposed) {
				throw new Error("Side session was disposed during open");
			}
			this.subscribed.push(channels.session);
			this.state.markSeq(channels.session, sessionSub.seq);
			if (sessionSub.session !== undefined) {
				this.state.ensureSession(channels.session, sessionSub.session);
			}

			const chatSub = await this.transport.request("subscribe", { channel: channels.chat });
			localSubscribed.push(channels.chat);
			if (this.disposed) {
				throw new Error("Side session was disposed during open");
			}
			this.subscribed.push(channels.chat);
			this.state.markSeq(channels.chat, chatSub.seq);

			this.opened = opened;
			this.stopActions = this.transport.onAction((frame) => this.handleFrame(frame));
			this.stopDispatchAcks = this.transport.onDispatchAck?.((frame) => this.handleDispatchAck(frame));
			this.stopGap = this.state.onGap((gap) => this.handleGap(gap));
			this.stopState = this.transport.onStateChange?.((state) => {
				if (state === "ready") {
					void this.resume().catch(() => undefined);
				}
			});
			await this.reloadRecent();
			if (this.disposed) {
				throw new Error("Side session was disposed during open");
			}
		} catch (error) {
			if (!this.disposed) {
				this.opened ??= opened;
				await this.dispose();
			} else {
				await this.cleanupAbortedOpen(snapshot.id, localSubscribed);
			}
			throw error;
		}
		return opened;
	}

	sessionView(): SessionView | undefined {
		const opened = this.opened;
		return opened === undefined ? undefined : this.state.sessionView(opened.sessionChannel);
	}

	chatView(): ChatView | undefined {
		const opened = this.opened;
		return opened === undefined ? undefined : this.state.chatView(opened.chatChannel);
	}

	historyTrimCut(): undefined {
		return undefined;
	}

	trimOlderHistory(): { trimmed: number } {
		return { trimmed: 0 };
	}

	async loadOlder(): Promise<{ loaded: number; hasMore: boolean }> {
		return { loaded: 0, hasMore: false };
	}

	hasPendingSend(): boolean {
		return this.pending.size > 0;
	}

	onSent(listener: (text: string) => void): () => void {
		this.sentListeners.add(listener);
		return () => {
			this.sentListeners.delete(listener);
		};
	}

	onQueueReclaimed(listener: (items: ReclaimedQueueItem[], sessionId: string) => void): () => void {
		this.reclaimListeners.add(listener);
		return () => {
			this.reclaimListeners.delete(listener);
		};
	}

	send(text: string, options: SendOptions = {}): number {
		const opened = this.requireOpened();
		const clientSeq = this.transport.dispatch(opened.chatChannel, {
			type: "chat/turnStarted",
			text,
			...(options.images === undefined || options.images.length === 0 ? {} : { images: [...options.images] }),
			...(options.refs === undefined || options.refs.length === 0 ? {} : { refs: [...options.refs] }),
			...(options.mentions === undefined || options.mentions.length === 0
				? {}
				: { mentions: [...options.mentions] }),
			...(options.streamingBehavior === undefined ? {} : { streamingBehavior: options.streamingBehavior }),
		});
		this.pending.set(clientSeq, { clientSeq, text });
		this.state.setPendingSend(opened.sessionChannel, true);
		return clientSeq;
	}

	cancel(): number {
		return this.transport.dispatch(this.requireOpened().chatChannel, { type: "chat/turnCancelled" });
	}

	compact(): number {
		return this.transport.dispatch(this.requireOpened().sessionChannel, { type: "session/compact" });
	}

	setModel(model: ModelRef, persist = false): number {
		return this.transport.dispatch(this.requireOpened().sessionChannel, {
			type: "session/configChanged",
			model,
			persist,
		});
	}

	setThinkingLevel(level: ThinkingLevel, persist = false): number {
		return this.transport.dispatch(this.requireOpened().sessionChannel, {
			type: "session/configChanged",
			thinkingLevel: level,
			persist,
		});
	}

	setAcpMode(modeId: string): number {
		return this.transport.dispatch(this.requireOpened().sessionChannel, {
			type: "session/acpModeSet",
			modeId,
		});
	}

	setAcpConfigOption(configId: string, value: string): number {
		return this.transport.dispatch(this.requireOpened().sessionChannel, {
			type: "session/acpConfigOptionSet",
			configId,
			value,
		});
	}

	demoteSteering(): number {
		return this.transport.dispatch(this.requireOpened().sessionChannel, {
			type: "session/steeringDemoted",
		});
	}

	promoteFollowUp(index: number): number {
		return this.transport.dispatch(this.requireOpened().sessionChannel, {
			type: "session/followUpPromoted",
			index,
		});
	}

	removeFollowUp(index: number): number {
		return this.transport.dispatch(this.requireOpened().sessionChannel, {
			type: "session/followUpRemoved",
			index,
		});
	}

	revert(entryId: string): number {
		return this.transport.dispatch(this.requireOpened().chatChannel, {
			type: "chat/revertTo",
			entryId,
		});
	}

	async listCommands(): Promise<SlashCommand[]> {
		const opened = this.requireOpened();
		if (this.commandsCache !== undefined) {
			return this.commandsCache;
		}
		const result = await this.transport.request("listCommands", { sessionId: opened.sessionId });
		if (!this.disposed && this.opened === opened) {
			this.commandsCache = result.commands;
		}
		return result.commands;
	}

	async contextDetails(): Promise<ContextBreakdown> {
		const opened = this.requireOpened();
		return await this.transport.request("contextDetails", { sessionId: opened.sessionId });
	}

	async respondUi(
		requestId: string,
		response: UiResponse,
		sessionId = this.requireOpened().sessionId,
	): Promise<boolean> {
		const opened = this.requireOpened();
		if (opened.sessionId !== sessionId) {
			return false;
		}
		const { accepted } = await this.transport.request("respondUi", {
			sessionId: opened.sessionId,
			requestId,
			response,
		});
		if (!accepted && this.opened === opened) {
			await this.refreshSession();
		}
		return accepted;
	}

	/** 断线重连后按最后序号续订两条通道；服务端重启导致临时会话丢失时清理并通知外层。 */
	async resume(): Promise<void> {
		if (this.disposed || this.opened === undefined) {
			return;
		}
		this.resuming ??= this.resumeOnce().finally(() => {
			this.resuming = undefined;
		});
		return await this.resuming;
	}

	private async resumeOnce(): Promise<void> {
		const opened = this.opened;
		if (this.disposed || opened === undefined) {
			return;
		}
		this.pending.clear();
		this.state.setPendingSend(opened.sessionChannel, false);
		try {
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
			if (this.disposed || this.opened !== opened) {
				return;
			}
			if (sessionSub.resync || chatSub.resync) {
				await this.refreshSession();
				await this.reloadRecent();
				return;
			}
			if (sessionSub.session !== undefined) {
				this.state.ensureSession(opened.sessionChannel, sessionSub.session);
			}
		} catch (error) {
			if (isUnknownSession(error)) {
				await this.disposeLocalOnly();
				this.onLost?.();
				return;
			}
			throw error;
		}
	}

	/** 仅退订并丢掉本地视图，不通知服务端销毁旁路会话（断连、切页或其它端仍在使用时走它）。 */
	async detach(): Promise<void> {
		if (this.disposed) {
			return;
		}
		this.releaseRemoteOnDispose = false;
		this.disposed = true;
		await this.disposeLocalOnly();
	}

	/** 退订、让主机回收、丢掉视图。可重复调用。 */
	async dispose(): Promise<void> {
		if (this.disposed) {
			return;
		}
		this.releaseRemoteOnDispose = true;
		this.disposed = true;
		const opened = await this.disposeLocalOnly();
		if (opened !== undefined) {
			await this.tryReleaseRemote(opened.sessionId);
		}
	}

	private async disposeLocalOnly(): Promise<OpenedSession | undefined> {
		this.stopActions?.();
		this.stopActions = undefined;
		this.stopDispatchAcks?.();
		this.stopDispatchAcks = undefined;
		this.stopState?.();
		this.stopState = undefined;
		this.stopGap?.();
		this.stopGap = undefined;
		const opened = this.opened;
		this.opened = undefined;
		this.commandsCache = undefined;
		this.pending.clear();
		const channels = this.subscribed.splice(0);
		for (const channel of channels) {
			try {
				await this.transport.request("unsubscribe", { channel });
			} catch {
				// 连接已经断开时退订会失败，视图照样丢掉
			}
		}
		if (opened !== undefined) {
			this.state.drop(opened.sessionChannel);
			this.state.drop(opened.chatChannel);
		}
		return opened;
	}

	private async cleanupAbortedOpen(sessionId: string, channels: readonly Channel[]): Promise<void> {
		this.stopActions?.();
		this.stopActions = undefined;
		this.stopDispatchAcks?.();
		this.stopDispatchAcks = undefined;
		this.stopState?.();
		this.stopState = undefined;
		this.stopGap?.();
		this.stopGap = undefined;
		this.opened = undefined;
		const unique = new Set([...this.subscribed.splice(0), ...channels]);
		for (const channel of unique) {
			try {
				await this.transport.request("unsubscribe", { channel });
			} catch {
				// 忽略断开时的退订异常
			}
			this.state.drop(channel);
		}
		if (this.releaseRemoteOnDispose) {
			await this.tryReleaseRemote(sessionId);
		}
	}

	private async tryReleaseRemote(sessionId: string): Promise<void> {
		try {
			await this.transport.request("releaseSession", { sessionId });
		} catch {
			// 主机已不在或会话已被销毁时静默忽略
		}
	}

	private requireOpened(): OpenedSession {
		if (this.opened === undefined) {
			throw new Error("No side session is open");
		}
		return this.opened;
	}

	private handleDispatchAck(frame: DispatchAckFrame): void {
		const opened = this.opened;
		if (opened === undefined || !frame.handled) {
			return;
		}
		if (frame.channel !== opened.sessionChannel && frame.channel !== opened.chatChannel) {
			return;
		}
		const localClientId = this.getClientId?.();
		if (localClientId !== undefined && frame.origin.clientId !== localClientId) {
			return;
		}
		this.settle(frame.origin.clientSeq);
	}

	private handleFrame(frame: ActionFrame): void {
		const opened = this.opened;
		if (opened === undefined) {
			return;
		}
		if (frame.channel !== opened.sessionChannel && frame.channel !== opened.chatChannel) {
			return;
		}
		if (frame.rejectionReason !== undefined) {
			this.handleRejection(frame, frame.rejectionReason);
			return;
		}
		const isNewFrame = frame.serverSeq > this.state.lastSeq(frame.channel);
		this.state.apply(frame);
		if (isNewFrame) {
			this.observe(frame, opened);
		}
		this.confirmSend(frame, opened);
	}

	private observe(frame: ActionFrame, opened: OpenedSession): void {
		if (frame.channel === opened.sessionChannel && frame.action.type === "session/initialized") {
			this.commandsCache = undefined;
			return;
		}
		if (frame.channel === opened.chatChannel && frame.action.type === "chat/branchMoved") {
			void this.reloadRecent(true).catch(() => undefined);
			return;
		}
		if (frame.channel === opened.chatChannel && frame.action.type === "chat/queueReclaimed") {
			const { targetClientId, items } = frame.action;
			const localClientId = this.getClientId?.();
			if (
				items.length > 0 &&
				(targetClientId === undefined || localClientId === undefined || targetClientId === localClientId)
			) {
				for (const listener of [...this.reclaimListeners]) {
					listener(items, opened.sessionId);
				}
			}
		}
	}

	private confirmSend(frame: ActionFrame, opened: OpenedSession): void {
		if (this.pending.size === 0) {
			return;
		}
		if (frame.action.type === "chat/inputHandled") {
			const origin = frame.origin;
			const localClientId = this.getClientId?.();
			if (origin === undefined || (localClientId !== undefined && origin.clientId !== localClientId)) {
				return;
			}
			this.settle(origin.clientSeq);
			return;
		}
		if (frame.channel === opened.chatChannel && frame.action.type === "chat/messageAppended") {
			if (frame.action.message.role === "user") {
				const first = this.pending.keys().next();
				if (!first.done) {
					this.settle(first.value);
				}
			}
			return;
		}
		if (frame.channel === opened.sessionChannel && frame.action.type === "session/queueChanged") {
			const texts = [...frame.action.steering, ...frame.action.followUp];
			for (const pending of this.pending.values()) {
				if (texts.includes(pending.text)) {
					this.settle(pending.clientSeq);
					return;
				}
			}
		}
	}

	private settle(clientSeq: number): void {
		const entry = this.pending.get(clientSeq);
		if (entry === undefined) {
			return;
		}
		this.pending.delete(clientSeq);
		const opened = this.opened;
		if (opened !== undefined) {
			this.state.setPendingSend(opened.sessionChannel, this.pending.size > 0);
		}
		for (const listener of [...this.sentListeners]) {
			listener(entry.text);
		}
	}

	private handleRejection(frame: ActionFrame, reason: string): void {
		const clientSeq = frame.origin?.clientSeq;
		if (clientSeq !== undefined) {
			this.pending.delete(clientSeq);
		}
		const opened = this.opened;
		if (opened !== undefined) {
			this.state.setPendingSend(opened.sessionChannel, this.pending.size > 0);
		}
		const label =
			frame.action.type === "chat/turnStarted" || frame.action.type === "session/pendingMessageSet"
				? "Send failed"
				: "Action rejected";
		const parsed = parseChannel(frame.channel);
		const target = parsed === undefined ? undefined : makeChannel("chat", parsed.id);
		if (target !== undefined) {
			this.state.addNotice(target, { level: "error", message: `${label}:${reason}` });
		}
	}

	private handleGap(gap: ChannelGap): void {
		const opened = this.opened;
		if (opened === undefined) {
			return;
		}
		if (gap.channel !== opened.sessionChannel && gap.channel !== opened.chatChannel) {
			return;
		}
		this.pending.clear();
		this.state.setPendingSend(opened.sessionChannel, false);
		if (gap.channel === opened.sessionChannel) {
			if (this.resyncing.session) {
				return;
			}
			this.resyncing.session = true;
			void this.refreshSession()
				.catch(() => undefined)
				.finally(() => {
					this.resyncing.session = false;
				});
			return;
		}
		if (this.resyncing.chat) {
			return;
		}
		this.resyncing.chat = true;
		void this.reloadRecent()
			.catch(() => undefined)
			.finally(() => {
				this.resyncing.chat = false;
			});
	}

	private async refreshSession(): Promise<void> {
		const opened = this.opened;
		if (opened === undefined) {
			return;
		}
		const snapshot = await this.transport.request("snapshot", { sessionId: opened.sessionId });
		if (!this.disposed && this.opened === opened) {
			this.state.ensureSession(opened.sessionChannel, snapshot);
		}
	}

	/**
	 * 只取继承边界之后的新条目，避免把主栏继承历史重复拉进前端，
	 * 并保持 `chatView()` 引用稳定。
	 */
	private reloadRecent(reset = false): Promise<void> {
		const opened = this.opened;
		if (opened === undefined) {
			return Promise.resolve();
		}
		const epoch = ++this.historyEpoch;
		const run = this.reloadChain.then(async () => {
			if (this.disposed || this.opened !== opened || this.historyEpoch !== epoch) {
				return;
			}
			const result = await this.transport.request("entriesAfter", {
				sessionId: opened.sessionId,
				...(this.inheritFrom === undefined ? {} : { afterEntryId: this.inheritFrom.leafId }),
			});
			if (this.disposed || this.opened !== opened || this.historyEpoch !== epoch) {
				return;
			}
			if (reset) {
				this.state.resetChat(opened.chatChannel);
			}
			this.state.replaceChat(opened.chatChannel, result.entries);
		});
		this.reloadChain = run.then(
			() => undefined,
			() => undefined,
		);
		return run;
	}
}
