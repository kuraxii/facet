import type {
	Action,
	ActionFrame,
	Channel,
	DispatchAckFrame,
	Entry,
	Message,
	RequestMethod,
	RequestParams,
	RequestResults,
} from "@facet/protocol";
import { describe, expect, it, vi } from "vitest";
import type { SessionTransport } from "./client.ts";
import { sessionSnapshot } from "./session-fixture.test-support.ts";
import { SideSessionClient } from "./side-session.ts";

const SIDE = "sx";
const SESSION = `session:/${SIDE}` as const;
const CHAT = `chat:/${SIDE}` as const;
/** 主会话的对话通道：侧栏客户端必须把它的帧丢掉 */
const OTHER = "chat:/s1" as const;

function user(text: string): Message {
	return { role: "user", content: [{ type: "text", text }], timestamp: 1 };
}

/** 一条消息条目，只填用例关心的字段。 */
function entry(id: string, parentId: string | null, text: string): Entry {
	return { id, parentId, kind: "message", timestamp: "2026-11-08T00:00:00Z", message: user(text) };
}

class FakeTransport implements SessionTransport {
	readonly calls: { method: string; params: unknown }[] = [];
	readonly dispatched: { channel: Channel; action: Action }[] = [];
	entries: Entry[];
	clientId = "c";
	failSubscribeWithUnknown = false;
	holdSubscribe?: () => Promise<void>;
	private listener: ((frame: ActionFrame) => void) | undefined;
	private ackListener: ((frame: DispatchAckFrame) => void) | undefined;
	private stateListener:
		| ((state: "connecting" | "ready" | "reconnecting" | "disconnected") => void)
		| undefined;
	private seq = 0;

	constructor(entries: Entry[]) {
		this.entries = entries;
	}

	async request<M extends RequestMethod>(method: M, params?: RequestParams[M]): Promise<RequestResults[M]> {
		this.calls.push({ method, params });
		if (method === "subscribe" && this.holdSubscribe !== undefined) {
			await this.holdSubscribe();
		}
		const result = (() => {
			switch (method) {
				case "subscribe": {
					if (this.failSubscribeWithUnknown) {
						throw Object.assign(new Error("unknown session"), { code: "unknown_session" });
					}
					const channel = (params as { channel: Channel }).channel;
					return {
						seq: this.seq,
						resync: false,
						session: channel.startsWith("session:")
							? { ...sessionSnapshot(), id: SIDE, file: undefined }
							: undefined,
					};
				}
				case "entriesAfter": {
					const { afterEntryId } = params as { sessionId: string; afterEntryId?: string };
					let slice = this.entries;
					if (afterEntryId !== undefined) {
						const idx = this.entries.findIndex((item) => item.id === afterEntryId);
						if (idx < 0) {
							throw new Error(`unknown session entry: ${afterEntryId}`);
						}
						slice = this.entries.slice(idx + 1);
					}
					return {
						entries: slice,
						leafId: this.entries.at(-1)?.id,
					};
				}
				case "snapshot":
					return { ...sessionSnapshot(), id: SIDE, file: undefined };
				case "listCommands":
					return { commands: [] };
				case "respondUi":
					return { accepted: true };
				default:
					return {};
			}
		})();
		return result as unknown as RequestResults[M];
	}

	dispatch(channel: Channel, action: Action): number {
		this.seq += 1;
		this.dispatched.push({ channel, action });
		return this.seq;
	}

	onAction(listener: (frame: ActionFrame) => void): () => void {
		this.listener = listener;
		return () => {
			this.listener = undefined;
		};
	}

	onDispatchAck(listener: (frame: DispatchAckFrame) => void): () => void {
		this.ackListener = listener;
		return () => {
			this.ackListener = undefined;
		};
	}

	dispatchAck(
		channel: Channel,
		actionType: string,
		clientSeq: number,
		options: { clientId?: string; handled?: boolean } = {},
	): void {
		this.ackListener?.({
			type: "dispatch_ack",
			channel,
			actionType,
			origin: { clientId: options.clientId ?? this.clientId, clientSeq },
			...(options.handled === undefined ? {} : { handled: options.handled }),
		});
	}

	onStateChange(
		listener: (state: "connecting" | "ready" | "reconnecting" | "disconnected") => void,
	): () => void {
		this.stateListener = listener;
		return () => {
			this.stateListener = undefined;
		};
	}

	emitState(state: "connecting" | "ready" | "reconnecting" | "disconnected"): void {
		this.stateListener?.(state);
	}

	/** 推一条动作帧，序号自增。 */
	push(channel: Channel, action: Action, origin?: { clientId: string; clientSeq: number }): void {
		this.seq += 1;
		this.listener?.({
			type: "action",
			channel,
			action,
			serverSeq: this.seq,
			origin,
		});
	}

	/** 推一条带拒绝原因的动作帧：它不占通道序号。 */
	reject(
		channel: Channel,
		clientSeq: number,
		action: Action,
		reason: string,
		clientId = this.clientId,
	): void {
		this.listener?.({
			type: "action",
			channel,
			action,
			serverSeq: this.seq,
			origin: { clientId, clientSeq },
			rejectionReason: reason,
		});
	}

	/** 某个方法调用了几次。 */
	count(method: RequestMethod): number {
		return this.calls.filter((call) => call.method === method).length;
	}
}

describe("订阅与历史", () => {
	it("只订自己那两条通道，并用 entriesAfter 从继承点之后装载", async () => {
		const transport = new FakeTransport([entry("e1", null, "主会话旧消息"), entry("e2", "e1", "继承末条")]);
		const client = new SideSessionClient({ transport, getClientId: () => transport.clientId });
		await client.open({
			...sessionSnapshot(),
			id: SIDE,
			file: undefined,
			inheritFrom: { sessionId: "s1", leafId: "e2" },
		});

		const subscribed = transport.calls
			.filter((c) => c.method === "subscribe")
			.map((c) => (c.params as { channel: string }).channel);
		expect(subscribed).toEqual([SESSION, CHAT]);
		expect(transport.count("entries")).toBe(0);
		expect(transport.count("entriesAfter")).toBe(1);

		const chat = client.chatView();
		expect(chat?.items).toEqual([]);
		// chatView 引用稳定，满足 React useSyncExternalStore 语义
		expect(client.chatView()).toBe(chat);
	});

	it("主机推来的其它会话的帧直接丢掉", async () => {
		const transport = new FakeTransport([]);
		const client = new SideSessionClient({ transport });
		await client.open({ ...sessionSnapshot(), id: SIDE, file: undefined });

		transport.push(OTHER, { type: "chat/messageAppended", messageId: "m1", message: user("主会话的") });
		expect(client.chatView()?.items).toHaveLength(0);
	});

	it("branchMoved 时重新按 entriesAfter 对齐历史", async () => {
		const e0 = entry("e0", null, "继承末条");
		const transport = new FakeTransport([e0, entry("e1", "e0", "老旁路")]);
		const client = new SideSessionClient({ transport });
		await client.open({
			...sessionSnapshot(),
			id: SIDE,
			file: undefined,
			inheritFrom: { sessionId: "s1", leafId: "e0" },
		});
		expect(client.chatView()?.items.map((item) => item.id)).toEqual(["e:e1"]);

		transport.entries = [e0, entry("e2", "e0", "切回分支")];
		transport.push(CHAT, { type: "chat/branchMoved", leafId: "e2" });
		await Promise.resolve();
		await Promise.resolve();
		expect(client.chatView()?.items.map((item) => item.id)).toEqual(["e:e2"]);
	});
});

describe("发送与端确认", () => {
	it("派发起一轮，只认自己 clientId 的确认并回调文本", async () => {
		const transport = new FakeTransport([]);
		const client = new SideSessionClient({ transport, getClientId: () => transport.clientId });
		await client.open({ ...sessionSnapshot(), id: SIDE, file: undefined });

		const sent: string[] = [];
		client.onSent((text) => sent.push(text));
		const seq = client.send("顺便问一句");

		expect(client.hasPendingSend()).toBe(true);
		expect(client.sessionView()?.state.hasPendingSend).toBe(true);
		expect(transport.dispatched).toEqual([
			{ channel: CHAT, action: { type: "chat/turnStarted", text: "顺便问一句" } },
		]);

		// 其它端的回执不能提前解锁本端
		transport.push(
			CHAT,
			{ type: "chat/inputHandled" },
			{
				clientId: "other-client",
				clientSeq: 99,
			},
		);
		expect(client.sessionView()?.state.hasPendingSend).toBe(true);
		expect(sent).toEqual([]);

		transport.push(
			CHAT,
			{ type: "chat/inputHandled" },
			{
				clientId: "c",
				clientSeq: seq,
			},
		);
		expect(client.sessionView()?.state.hasPendingSend).toBe(false);
		expect(sent).toEqual(["顺便问一句"]);
	});

	it("顶层 dispatch_ack(handled: true) 精确核销旁路在途发送", async () => {
		const transport = new FakeTransport([]);
		const client = new SideSessionClient({ transport, getClientId: () => transport.clientId });
		await client.open({ ...sessionSnapshot(), id: SIDE, file: undefined });

		const sent: string[] = [];
		client.onSent((text) => sent.push(text));
		const seq = client.send("顶层回执");
		expect(client.hasPendingSend()).toBe(true);

		transport.dispatchAck(CHAT, "chat/turnStarted", seq, { clientId: "other" });
		expect(client.hasPendingSend()).toBe(true);

		transport.dispatchAck(CHAT, "chat/turnStarted", seq, { handled: true });
		expect(client.hasPendingSend()).toBe(false);
		expect(sent).toEqual(["顶层回执"]);
	});

	it("被拒时清理在途并按动作类型挂提示", async () => {
		const transport = new FakeTransport([]);
		const client = new SideSessionClient({ transport, getClientId: () => transport.clientId });
		await client.open({ ...sessionSnapshot(), id: SIDE, file: undefined });

		const seq = client.send("再发一次");
		transport.reject(CHAT, seq, { type: "chat/turnStarted", text: "再发一次" }, "Agent is busy");
		expect(client.hasPendingSend()).toBe(false);
		expect(client.sessionView()?.state.hasPendingSend).toBe(false);
		expect(client.chatView()?.notices.at(-1)?.message).toBe("Send failed:Agent is busy");

		const cancelSeq = transport.dispatch(CHAT, { type: "chat/turnCancelled" });
		transport.reject(CHAT, cancelSeq, { type: "chat/turnCancelled" }, "Not running");
		expect(client.chatView()?.notices.at(-1)?.message).toBe("Action rejected:Not running");
	});

	it("queueReclaimed 只在 clientId 匹配时通知输入区取回草稿", async () => {
		const transport = new FakeTransport([]);
		const client = new SideSessionClient({ transport, getClientId: () => transport.clientId });
		await client.open({ ...sessionSnapshot(), id: SIDE, file: undefined });

		const reclaimed: { items: unknown[]; sessionId: string }[] = [];
		client.onQueueReclaimed((items, sessionId) => {
			reclaimed.push({ items, sessionId });
		});

		transport.push(
			CHAT,
			{
				type: "chat/queueReclaimed",
				targetClientId: "other",
				items: [{ text: "来自别端" }],
			},
			{ clientId: "other", clientSeq: 1 },
		);
		expect(reclaimed).toEqual([]);

		transport.push(
			CHAT,
			{
				type: "chat/queueReclaimed",
				targetClientId: "c",
				items: [{ text: "本端取回" }],
			},
			{ clientId: "c", clientSeq: 2 },
		);
		expect(reclaimed).toEqual([{ items: [{ text: "本端取回" }], sessionId: SIDE }]);
	});
});

describe("重连与生命周期", () => {
	it("连接恢复 ready 后按 since 续订，若服务端已丢失则触发 onLost", async () => {
		const transport = new FakeTransport([]);
		const onLost = vi.fn();
		const client = new SideSessionClient({ transport, onLost });
		await client.open({ ...sessionSnapshot(), id: SIDE, file: undefined });

		transport.emitState("ready");
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(onLost).not.toHaveBeenCalled();

		transport.failSubscribeWithUnknown = true;
		transport.emitState("ready");
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(onLost).toHaveBeenCalledTimes(1);
	});

	it("在 open 等待 subscribe 期间 dispose 会清理订阅并立即 releaseSession", async () => {
		const transport = new FakeTransport([]);
		let releaseSub!: () => void;
		transport.holdSubscribe = () =>
			new Promise<void>((resolve) => {
				releaseSub = resolve;
			});
		const client = new SideSessionClient({ transport });
		const openPromise = client.open({ ...sessionSnapshot(), id: SIDE, file: undefined });
		await Promise.resolve();

		const disposePromise = client.dispose();
		releaseSub();

		await expect(openPromise).rejects.toThrow(/disposed/i);
		await disposePromise;

		const released = transport.calls.filter((c) => c.method === "releaseSession");
		expect(released).toHaveLength(1);
		expect(released[0]?.params).toEqual({ sessionId: SIDE });
	});

	it("释放时退订两条通道并让主机立即回收", async () => {
		const transport = new FakeTransport([]);
		const client = new SideSessionClient({ transport });
		await client.open({ ...sessionSnapshot(), id: SIDE, file: undefined });

		await client.dispose();
		const unsubscribed = transport.calls
			.filter((c) => c.method === "unsubscribe")
			.map((c) => (c.params as { channel: string }).channel);
		expect(unsubscribed).toEqual([SESSION, CHAT]);
		expect(transport.calls.find((c) => c.method === "releaseSession")?.params).toEqual({ sessionId: SIDE });
		expect(client.sessionView()).toBeUndefined();
	});

	it("detach 只退订与清理本地视图，不发 releaseSession（含 open 在途并发）", async () => {
		const transport = new FakeTransport([]);
		const client = new SideSessionClient({ transport });
		await client.open({ ...sessionSnapshot(), id: SIDE, file: undefined });

		await client.detach();
		expect(transport.calls.filter((c) => c.method === "unsubscribe")).toHaveLength(2);
		expect(transport.calls.filter((c) => c.method === "releaseSession")).toHaveLength(0);
		expect(client.sessionView()).toBeUndefined();

		const transport2 = new FakeTransport([]);
		let releaseSub!: () => void;
		transport2.holdSubscribe = () =>
			new Promise<void>((resolve) => {
				releaseSub = resolve;
			});
		const client2 = new SideSessionClient({ transport: transport2 });
		const openPromise = client2.open({ ...sessionSnapshot(), id: SIDE, file: undefined });
		await Promise.resolve();

		const detachPromise = client2.detach();
		releaseSub();
		await expect(openPromise).rejects.toThrow(/disposed/i);
		await detachPromise;
		expect(transport2.calls.filter((c) => c.method === "releaseSession")).toHaveLength(0);
	});
});
