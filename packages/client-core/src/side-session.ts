/**
 * 旁路会话的客户端。
 *
 * 与 `SessionClient` 只差两处：只管一个会话，不碰会话清单、模型通道与工作树；对话视图默认
 * 把从主栏继承来的那一段裁掉。两条都来自它服务的对象——右栏的一次性问答，既不与主栏同步，
 * 也不进标签历史（设计见 `docs/side-question.md`）。
 *
 * 生命周期按「一个标签一份」：`open` 建立订阅，`dispose` 退订并让主机立即回收。不缓存、
 * 不保留、不跨标签复用。
 */
import type {
	ActionFrame,
	Channel,
	Entry,
	InheritedContext,
	ModelRef,
	SessionSnapshot,
	SlashCommand,
	ThinkingLevel,
	UiResponse,
} from "@facet/protocol";
import type { OpenedSession, SendOptions, SessionTransport } from "./client.ts";
import type { ChatView, SessionView } from "./state.ts";
import { type ChannelGap, SessionStore } from "./store.ts";

/** 首屏装载的页数：旁路问答从来不长，一页就够，往前翻由 `loadOlder` 补。 */
const DEFAULT_INITIAL_PAGES = 1;

/** 每页条数，与主会话的缺省一致。 */
const DEFAULT_PAGE_SIZE = 50;

export interface SideSessionClientOptions {
	transport: SessionTransport;
	/** 首屏装载的页数，缺省 1 */
	initialPages?: number;
	/** 每页条数，缺省 50 */
	pageSize?: number;
}

/**
 * 把继承段从对话视图里裁掉。
 *
 * 只在显示这一侧裁：归约出来的视图、上下文用量与历史游标都保持完整，否则侧栏看到的上下文
 * 会和主栏对不上。找不到边界说明已装载的窗口整段都在继承段之后，原样返回。
 */
export function visibleChat(view: ChatView, inheritFrom: InheritedContext | undefined): ChatView {
	if (inheritFrom === undefined) {
		return view;
	}
	const index = view.items.findIndex((item) => item.entry?.id === inheritFrom.leafId);
	if (index < 0) {
		return view;
	}
	return { ...view, items: view.items.slice(index + 1) };
}

/**
 * 一个旁路会话的客户端。
 *
 * 主机把动作推给连接上的每一端，所以这里只认自己那两条通道：其余会话的帧直接丢掉，
 * 既不进归约也不建视图。
 */
export class SideSessionClient {
	private readonly transport: SessionTransport;
	private readonly initialPages: number;
	private readonly pageSize: number;
	private readonly state = new SessionStore();
	private opened: OpenedSession | undefined;
	/** 已经订上的通道，退订与失败回滚都按它走 */
	private readonly subscribed: Channel[] = [];
	private stopActions: (() => void) | undefined;
	/** 继承段：只在显示时裁掉，不动归约 */
	private inheritFrom: InheritedContext | undefined;
	/** 更早一页的游标，空表示已经到最早 */
	private olderCursor: string | undefined;
	/** 正在进行的向前翻页，避免同一次重复请求 */
	private olderTask: Promise<{ loaded: number; hasMore: boolean }> | undefined;
	/** 在途发送：按 clientSeq 记下文本，确认后通知界面收起草稿 */
	private readonly pending = new Map<number, string>();
	private readonly sentListeners = new Set<(text: string) => void>();
	private readonly rejectedListeners = new Set<(text: string, reason: string) => void>();
	private disposed = false;

	constructor(options: SideSessionClientOptions) {
		this.transport = options.transport;
		this.initialPages = Math.max(1, Math.trunc(options.initialPages ?? DEFAULT_INITIAL_PAGES));
		this.pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
	}

	/**
	 * 订上两条通道并装载首屏历史。
	 *
	 * 中途失败把已建立的订阅退掉、视图丢掉，不留半个打开状态；调用方直接重试即可。
	 */
	async open(snapshot: SessionSnapshot): Promise<OpenedSession> {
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
		try {
			const sessionSub = await this.transport.request("subscribe", { channel: channels.session });
			this.subscribed.push(channels.session);
			this.state.markSeq(channels.session, sessionSub.seq);
			if (sessionSub.session !== undefined) {
				this.state.ensureSession(channels.session, sessionSub.session);
			}
			const chatSub = await this.transport.request("subscribe", { channel: channels.chat });
			this.subscribed.push(channels.chat);
			this.state.markSeq(channels.chat, chatSub.seq);
			this.opened = opened;
			this.stopActions = this.transport.onAction((frame) => this.handleFrame(frame));
			this.state.onGap((gap) => this.handleGap(gap));
			await this.reloadRecent();
		} catch (error) {
			await this.dispose();
			throw error;
		}
		return opened;
	}

	get store(): SessionStore {
		return this.state;
	}

	/** 打开着的会话，未打开时为空。 */
	get current(): OpenedSession | undefined {
		return this.opened;
	}

	sessionView(): SessionView | undefined {
		const opened = this.opened;
		return opened === undefined ? undefined : this.state.sessionView(opened.sessionChannel);
	}

	/**
	 * 对话视图，继承段已裁掉。
	 *
	 * 界面只渲染这一份：侧栏从空状态开始展示本次问答，主栏的历史不进 DOM。
	 */
	chatView(): ChatView | undefined {
		const opened = this.opened;
		if (opened === undefined) {
			return undefined;
		}
		const view = this.state.chatView(opened.chatChannel);
		return view === undefined ? undefined : visibleChat(view, this.inheritFrom);
	}

	/** 还有没有更早的历史。 */
	get hasMore(): boolean {
		return this.olderCursor !== undefined;
	}

	/** 有没有一条已经派发、还没被主机确认的一轮消息。界面据此锁住发送入口。 */
	hasPendingSend(): boolean {
		return this.pending.size > 0;
	}

	/** 主机确认收到这条消息后回调，带上当时的文本。 */
	onSent(listener: (text: string) => void): () => void {
		this.sentListeners.add(listener);
		return () => {
			this.sentListeners.delete(listener);
		};
	}

	/** 发送被主机拒绝时回调，界面据此把文本放回输入框。 */
	onRejected(listener: (text: string, reason: string) => void): () => void {
		this.rejectedListeners.add(listener);
		return () => {
			this.rejectedListeners.delete(listener);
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
		this.pending.set(clientSeq, text);
		this.state.setPendingSend(opened.sessionChannel, true);
		return clientSeq;
	}

	/** 中止当前运行。 */
	cancel(): number {
		return this.transport.dispatch(this.requireOpened().chatChannel, { type: "chat/turnCancelled" });
	}

	/** 切换模型，结果通过 `session/modelChanged` 回到视图。 */
	setModel(model: ModelRef): number {
		return this.transport.dispatch(this.requireOpened().sessionChannel, {
			type: "session/configChanged",
			model,
		});
	}

	/** 切换思考档位，结果通过 `session/thinkingLevelChanged` 回到视图。 */
	setThinkingLevel(level: ThinkingLevel): number {
		return this.transport.dispatch(this.requireOpened().sessionChannel, {
			type: "session/configChanged",
			thinkingLevel: level,
		});
	}

	compact(): number {
		return this.transport.dispatch(this.requireOpened().sessionChannel, { type: "session/compact" });
	}

	/** 应答扩展交互；侧栏开着完整工具集，`ask_user_question` 这类卡片也要能答。 */
	async respondUi(requestId: string, response: UiResponse): Promise<boolean> {
		const opened = this.requireOpened();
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

	async listCommands(): Promise<SlashCommand[]> {
		const opened = this.requireOpened();
		const result = await this.transport.request("listCommands", { sessionId: opened.sessionId });
		return result.commands;
	}

	/** 往更早的方向再加载一页。 */
	async loadOlder(): Promise<{ loaded: number; hasMore: boolean }> {
		if (this.opened === undefined || this.olderCursor === undefined) {
			return { loaded: 0, hasMore: false };
		}
		if (this.olderTask !== undefined) {
			return await this.olderTask;
		}
		const cursor = this.olderCursor;
		const task = this.loadOlderPage(cursor);
		this.olderTask = task;
		try {
			return await task;
		} finally {
			if (this.olderTask === task) {
				this.olderTask = undefined;
			}
		}
	}

	/**
	 * 退订、让主机回收、丢掉视图。
	 *
	 * 主机侧先把行释放掉，内存会话因此立即消失；退订放在前面，手里还有一条能用的连接。
	 */
	async dispose(): Promise<void> {
		if (this.disposed) {
			return;
		}
		this.disposed = true;
		this.stopActions?.();
		this.stopActions = undefined;
		const opened = this.opened;
		this.opened = undefined;
		if (opened === undefined) {
			return;
		}
		this.pending.clear();
		for (const channel of this.subscribed.splice(0)) {
			try {
				await this.transport.request("unsubscribe", { channel });
			} catch {
				// 连接已经断开时退订会失败，视图照样丢掉
			}
		}
		this.state.drop(opened.sessionChannel);
		this.state.drop(opened.chatChannel);
		try {
			await this.transport.request("releaseSession", { sessionId: opened.sessionId });
		} catch {
			// 主机已经不在了：这个会话本来也没有落盘的东西需要收尾
		}
	}

	private requireOpened(): OpenedSession {
		if (this.opened === undefined) {
			throw new Error("No side session is open");
		}
		return this.opened;
	}

	/** 只认自己那两条通道：主机把动作推给连接上的每一端，其余会话的帧在这里丢掉。 */
	private handleFrame(frame: ActionFrame): void {
		const opened = this.opened;
		if (opened === undefined) {
			return;
		}
		if (frame.channel !== opened.sessionChannel && frame.channel !== opened.chatChannel) {
			return;
		}
		if (frame.rejectionReason !== undefined) {
			// 拒绝帧不进序号流，也不参与归约
			this.handleRejection(frame, frame.rejectionReason);
			return;
		}
		const isNewFrame = frame.serverSeq > this.state.lastSeq(frame.channel);
		this.state.apply(frame);
		if (isNewFrame) {
			this.confirmSend(frame);
		}
	}

	/** 主机确认消息已进入对话：核销在途记录并通知界面收起草稿。 */
	private confirmSend(frame: ActionFrame): void {
		if (this.pending.size === 0) {
			return;
		}
		const opened = this.opened;
		if (opened === undefined) {
			return;
		}
		if (frame.action.type === "chat/inputHandled") {
			const origin = frame.origin;
			if (origin === undefined) {
				return;
			}
			this.settle(origin.clientSeq);
			return;
		}
		// 没有序号的确认（用户消息落库）按先发先销，只销最早的一条
		if (frame.channel === opened.chatChannel && frame.action.type === "chat/messageAppended") {
			if (frame.action.message.role === "user") {
				const first = this.pending.keys().next();
				if (!first.done) {
					this.settle(first.value);
				}
			}
		}
	}

	private settle(clientSeq: number): void {
		const text = this.pending.get(clientSeq);
		if (text === undefined) {
			return;
		}
		this.pending.delete(clientSeq);
		const opened = this.opened;
		if (opened !== undefined) {
			this.state.setPendingSend(opened.sessionChannel, this.pending.size > 0);
		}
		for (const listener of [...this.sentListeners]) {
			listener(text);
		}
	}

	/**
	 * 发送被拒：核销在途记录、把原因挂成对话上的错误提示，并让界面把文本放回输入框。
	 *
	 * 提示统一挂在对话通道上——会话通道的动作被拒也在这里显示，与主会话一致。
	 */
	private handleRejection(frame: ActionFrame, reason: string): void {
		const clientSeq = frame.origin?.clientSeq;
		const text = clientSeq === undefined ? undefined : this.pending.get(clientSeq);
		if (clientSeq !== undefined) {
			this.pending.delete(clientSeq);
		}
		const opened = this.opened;
		if (opened !== undefined) {
			this.state.setPendingSend(opened.sessionChannel, this.pending.size > 0);
			this.state.addNotice(opened.chatChannel, { level: "error", message: `Send failed:${reason}` });
		}
		if (text === undefined) {
			return;
		}
		for (const listener of [...this.rejectedListeners]) {
			listener(text, reason);
		}
	}

	/** 缺口说明缓冲里少了动作：重新对齐快照与最近历史，在途发送就此作废。 */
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
		void (async () => {
			await this.refreshSession();
			await this.reloadRecent();
		})().catch(() => undefined);
	}

	private async refreshSession(): Promise<void> {
		const opened = this.opened;
		if (opened === undefined) {
			return;
		}
		const snapshot = await this.transport.request("snapshot", { sessionId: opened.sessionId });
		if (this.opened === opened) {
			this.state.ensureSession(opened.sessionChannel, snapshot);
		}
	}

	private async loadOlderPage(cursor: string): Promise<{ loaded: number; hasMore: boolean }> {
		const opened = this.requireOpened();
		const page = await this.transport.request("entries", {
			sessionId: opened.sessionId,
			cursor,
			limit: this.pageSize,
		});
		if (this.opened !== opened || this.olderCursor !== cursor) {
			return { loaded: 0, hasMore: this.olderCursor !== undefined };
		}
		this.state.prependHistory(opened.chatChannel, page.entries);
		this.olderCursor = page.nextCursor;
		return { loaded: page.entries.length, hasMore: this.olderCursor !== undefined };
	}

	/** 重新装载最近若干页。成功后才替换视图，失败时旧视图与旧游标都不动。 */
	private async reloadRecent(): Promise<void> {
		const opened = this.requireOpened();
		const page = await this.fetchPages(opened.sessionId);
		if (this.opened !== opened) {
			return;
		}
		this.state.replaceChat(opened.chatChannel, page.entries);
		this.olderCursor = page.nextCursor;
	}

	/** 从最新一页开始往前读取若干页，返回按时间升序排列的条目。 */
	private async fetchPages(sessionId: string): Promise<{ entries: Entry[]; nextCursor: string | undefined }> {
		let cursor: string | undefined;
		let entries: Entry[] = [];
		for (let index = 0; index < this.initialPages; index += 1) {
			const page = await this.transport.request("entries", {
				sessionId,
				limit: this.pageSize,
				...(cursor === undefined ? {} : { cursor }),
			});
			entries = [...page.entries, ...entries];
			cursor = page.nextCursor;
			if (cursor === undefined) {
				break;
			}
		}
		return { entries, nextCursor: cursor };
	}
}
