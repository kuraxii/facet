import type {
	Action,
	ActionFrame,
	Channel,
	Entry,
	Message,
	RequestMethod,
	RequestParams,
	RequestResults,
} from "@facet/protocol";
import { describe, expect, it } from "vitest";
import type { SessionTransport } from "./client.ts";
import { sessionSnapshot } from "./session-fixture.test-support.ts";
import { SideSessionClient, visibleChat } from "./side-session.ts";
import type { ChatView } from "./state.ts";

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
	readonly entries: Entry[];
	private listener: ((frame: ActionFrame) => void) | undefined;
	private seq = 0;

	constructor(entries: Entry[]) {
		this.entries = entries;
	}

	async request<M extends RequestMethod>(method: M, params?: RequestParams[M]): Promise<RequestResults[M]> {
		this.calls.push({ method, params });
		const result = (() => {
			switch (method) {
				case "subscribe": {
					const channel = (params as { channel: Channel }).channel;
					return {
						seq: 0,
						resync: false,
						session: channel.startsWith("session:")
							? { ...sessionSnapshot(), id: SIDE, file: undefined }
							: undefined,
					};
				}
				case "entries": {
					const { cursor, limit } = params as { cursor?: string; limit?: number };
					const size = limit ?? 50;
					let end = this.entries.length;
					if (cursor !== undefined) {
						const index = this.entries.findIndex((item) => item.id === cursor);
						if (index < 0) {
							throw new Error(`unknown session entry: ${cursor}`);
						}
						end = index;
					}
					const start = Math.max(0, end - size);
					const window = this.entries.slice(start, end);
					return { entries: window, nextCursor: start > 0 ? window[0]?.id : undefined };
				}
				case "listCommands":
					return { commands: [] };
				case "respondUi":
					return { accepted: true };
				default:
					return {};
			}
		})();
		return result as RequestResults[M];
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
	reject(channel: Channel, clientSeq: number, action: Action, reason: string): void {
		this.listener?.({
			type: "action",
			channel,
			action,
			serverSeq: this.seq,
			origin: { clientId: "c", clientSeq },
			rejectionReason: reason,
		});
	}

	/** 某个方法调用了几次。 */
	count(method: RequestMethod): number {
		return this.calls.filter((call) => call.method === method).length;
	}
}

/** 一条从 e3 之后开始的旁路会话：e1..e3 是主栏继承来的。 */
async function openedSide(): Promise<{ transport: FakeTransport; client: SideSessionClient }> {
	const transport = new FakeTransport([
		entry("e1", null, "主栏第一问"),
		entry("e2", "e1", "主栏第一答"),
		entry("e3", "e2", "主栏第二问"),
		entry("e4", "e3", "旁路第一问"),
	]);
	const client = new SideSessionClient({ transport });
	await client.open({
		...sessionSnapshot(),
		id: SIDE,
		file: undefined,
		inheritFrom: { sessionId: "s1", leafId: "e3" },
	});
	return { transport, client };
}

describe("visibleChat", () => {
	it("切到继承段之后就只剩本次问答", async () => {
		const { client } = await openedSide();
		const items = client.chatView()?.items ?? [];
		expect(items.map((item) => item.entry?.id)).toEqual(["e4"]);
		// 归约本身没被裁：上下文与翻页游标都按完整历史算
		expect(client.store.chatView(CHAT)?.items.map((item) => item.entry?.id)).toEqual([
			"e1",
			"e2",
			"e3",
			"e4",
		]);
	});

	it("边界不在已装载的窗口里时原样返回", () => {
		const view: ChatView = { channel: CHAT, items: [], toolCalls: {}, notices: [] };
		expect(visibleChat(view, { sessionId: "s1", leafId: "更早的条目" })).toBe(view);
		expect(visibleChat(view, undefined)).toBe(view);
	});
});

describe("订阅与历史", () => {
	it("只订自己那两条通道，并装载首屏历史", async () => {
		const { transport } = await openedSide();
		const subscribed = transport.calls
			.filter((call) => call.method === "subscribe")
			.map((call) => (call.params as { channel: Channel }).channel);
		expect(subscribed).toEqual([SESSION, CHAT]);
		expect(transport.count("entries")).toBe(1);
	});

	it("主机推来的其它会话的帧直接丢掉", async () => {
		const { transport, client } = await openedSide();
		transport.push(OTHER, { type: "chat/messageAppended", message: user("主栏的一条"), messageId: "m1" });
		expect(client.chatView()?.items.map((item) => item.entry?.id)).toEqual(["e4"]);
	});
});

describe("发送", () => {
	it("派发起一轮，确认到达后解锁并回调文本", async () => {
		const { transport, client } = await openedSide();
		const sent: string[] = [];
		client.onSent((text) => sent.push(text));

		const clientSeq = client.send("旁路再问一句");
		expect(transport.dispatched[0]).toMatchObject({ channel: CHAT, action: { type: "chat/turnStarted" } });
		expect(client.hasPendingSend()).toBe(true);

		transport.push(CHAT, { type: "chat/inputHandled" }, { clientId: "c", clientSeq });
		expect(client.hasPendingSend()).toBe(false);
		expect(sent).toEqual(["旁路再问一句"]);
	});

	it("被拒时把文本交回界面，并挂一条错误提示", async () => {
		const { transport, client } = await openedSide();
		const rejected: [string, string][] = [];
		client.onRejected((text, reason) => rejected.push([text, reason]));

		const clientSeq = client.send("发不出去的一句");
		transport.reject(CHAT, clientSeq, { type: "chat/turnStarted", text: "发不出去的一句" }, "会话已归档");

		expect(client.hasPendingSend()).toBe(false);
		expect(rejected).toEqual([["发不出去的一句", "会话已归档"]]);
		expect(client.chatView()?.notices.map((notice) => notice.message)).toContain("Send failed:会话已归档");
	});
});

describe("释放", () => {
	it("退订两条通道并让主机立即回收", async () => {
		const { transport, client } = await openedSide();
		await client.dispose();

		const unsubscribed = transport.calls
			.filter((call) => call.method === "unsubscribe")
			.map((call) => (call.params as { channel: Channel }).channel);
		expect(unsubscribed).toEqual([SESSION, CHAT]);
		expect(transport.calls.some((call) => call.method === "releaseSession")).toBe(true);
		expect(client.chatView()).toBeUndefined();
	});
});
