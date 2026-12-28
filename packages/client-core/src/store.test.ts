import type {
	ActionFrame,
	AssistantMessage,
	Entry,
	ProviderLoginEvent,
	SessionSnapshot,
	SessionSummary,
} from "@facet/protocol";
import { describe, expect, it } from "vitest";
import { isHistoryMessageId } from "./message-id.ts";
import type { ChannelGap } from "./store.ts";
import { messageDisplayText, messageText, SessionStore } from "./store.ts";

const sessionChannel = "session:/s1" as const;
const chatChannel = "chat:/s1" as const;

function assistant(text: string): AssistantMessage {
	return {
		role: "assistant",
		content: [{ type: "text", text }],
		provider: "p",
		model: "m",
		usage: {
			input: 1,
			output: 1,
			cacheRead: 0,
			cacheWrite: 0,
			reasoning: 0,
			totalTokens: 2,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp: 1,
	};
}

function _snapshot(overrides: Partial<SessionSnapshot> = {}): SessionSnapshot {
	return {
		id: "s1",
		file: "/tmp/s1.jsonl",
		cwd: "/tmp",
		name: "测试会话",
		phase: "idle",
		maintenance: undefined,
		model: undefined,
		thinkingLevel: "medium",
		availableThinkingLevels: ["low", "medium", "high"],
		activeToolNames: ["bash"],
		queued: { steering: [], followUp: [] },
		contextUsage: undefined,
		stats: {
			sessionId: "s1",
			sessionFile: "/tmp/s1.jsonl",
			userMessages: 0,
			assistantMessages: 0,
			toolCalls: 0,
			toolResults: 0,
			totalMessages: 0,
			tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			cost: 0,
			contextUsage: undefined,
		},
		modelFallbackMessage: undefined,
		...overrides,
	};
}

function frame(
	channel: typeof sessionChannel | typeof chatChannel,
	serverSeq: number,
	action: ActionFrame["action"],
): ActionFrame {
	return { type: "action", channel, serverSeq, origin: undefined, action };
}

describe("SessionStore", () => {
	it("按通道种类分派到各自的视图", () => {
		const store = new SessionStore();
		store.apply(
			frame(sessionChannel, 1, { type: "session/phase", phase: "running", maintenance: undefined }),
		);
		store.apply(frame(chatChannel, 1, { type: "chat/notice", level: "info", message: "hi" }));
		expect(store.sessionView(sessionChannel)?.state.phase).toBe("running");
		expect(store.chatView(chatChannel)?.notices).toHaveLength(1);
		expect(store.sessionView(chatChannel)).toBeUndefined();
	});

	it("阶段与维护动作只落在会话视图上", () => {
		const store = new SessionStore();
		store.ensureSession(sessionChannel);
		store.apply(
			frame(sessionChannel, 1, {
				type: "session/phase",
				phase: "stopping",
				maintenance: {
					kind: "compaction",
					reason: "manual",
					tokensBefore: undefined,
					estimatedTokensAfter: undefined,
				},
			}),
		);
		expect(store.sessionView(sessionChannel)?.state.phase).toBe("stopping");
		expect(store.sessionView(sessionChannel)?.state.maintenance?.kind).toBe("compaction");
		expect(store.chatView(sessionChannel)).toBeUndefined();
	});

	it("重复序号的帧被丢弃", () => {
		const store = new SessionStore();
		store.apply(frame(chatChannel, 1, { type: "chat/notice", level: "info", message: "第一次" }));
		store.apply(frame(chatChannel, 1, { type: "chat/notice", level: "info", message: "重复" }));
		expect(store.chatView(chatChannel)?.notices).toEqual([{ level: "info", message: "第一次" }]);
	});

	it("拒绝帧不进入归约", () => {
		const store = new SessionStore();
		store.ensureChat(chatChannel);
		store.apply({
			type: "action",
			channel: chatChannel,
			serverSeq: 0,
			origin: { clientId: "c", clientSeq: 1 },
			action: { type: "chat/notice", level: "error", message: "不该出现的提示" },
			rejectionReason: "session is running",
		});
		expect(store.chatView(chatChannel)?.notices).toEqual([]);
	});

	it("序号跳跃时报出缺口并照常应用", () => {
		const store = new SessionStore();
		const gaps: ChannelGap[] = [];
		store.onGap((gap) => gaps.push(gap));
		store.apply(frame(chatChannel, 1, { type: "chat/turnStarted", text: "hi" }));
		store.apply(frame(chatChannel, 5, { type: "chat/notice", level: "warning", message: "跳号" }));
		expect(gaps).toEqual([{ channel: chatChannel, expected: 2, received: 5 }]);
		expect(store.chatView(chatChannel)?.notices).toHaveLength(1);
	});

	it("订阅返回的序号成为基线", () => {
		const store = new SessionStore();
		const gaps: ChannelGap[] = [];
		store.onGap((gap) => gaps.push(gap));
		store.markSeq(chatChannel, 4);
		store.apply(frame(chatChannel, 5, { type: "chat/turnStarted", text: "hi" }));
		expect(gaps).toEqual([]);
	});

	it("历史条目投影成消息并带前缀标识", () => {
		const store = new SessionStore();
		const entries: Entry[] = [
			{
				id: "e1",
				parentId: null,
				kind: "message",
				timestamp: "2026-11-08T00:00:00Z",
				message: assistant("旧的"),
			},
			{ id: "e2", parentId: "e1", kind: "model_change", timestamp: "2026-11-08T00:00:01Z" },
		];
		const view = store.replaceChat(chatChannel, entries);
		// 全部类型的条目都进视图，只有 message 条目带消息
		expect(view.items.map((item) => item.id)).toEqual(["e:e1", "e:e2"]);
		expect(view.items.map((item) => item.entry?.kind)).toEqual(["message", "model_change"]);
		expect(view.items[0]?.entry?.id).toBe("e1");
		expect(view.items[1]?.message).toBeUndefined();
		expect(isHistoryMessageId(view.items[0]?.id ?? "")).toBe(true);
	});

	it("分支指针移动清空历史时递增分支代次，替换内容保留代次", () => {
		const store = new SessionStore();
		const first = store.replaceChat(chatChannel, []);
		expect(first.branchEpoch).toBe(0);
		store.resetChat(chatChannel);
		const reset = store.chatView(chatChannel);
		expect(reset?.branchEpoch).toBe(1);
		const replaced = store.replaceChat(chatChannel, []);
		expect(replaced.branchEpoch).toBe(1);
	});

	it("条目写盘后原地补齐 entry 且保持原视图标识不变", () => {
		const store = new SessionStore();
		store.ensureChat(chatChannel);
		store.apply(
			frame(chatChannel, 1, {
				type: "chat/messageAppended",
				messageId: "m1",
				message: { ...assistant(""), stopReason: "pending" },
			}),
		);
		store.apply(
			frame(chatChannel, 2, {
				type: "chat/delta",
				messageId: "m1",
				partIndex: 0,
				kind: "text",
				delta: "部分内容",
			}),
		);
		const committed: Entry = {
			id: "e9",
			parentId: null,
			kind: "message",
			timestamp: "2026-11-08T00:00:00Z",
			message: assistant("完整内容"),
		};
		store.apply(frame(chatChannel, 3, { type: "chat/entryCommitted", messageId: "m1", entry: committed }));
		const view = store.chatView(chatChannel);
		expect(view?.items.map((item) => item.id)).toEqual(["m1"]);
		expect(view?.items[0]).toMatchObject({
			id: "m1",
			entry: committed,
			message: committed.message,
			streaming: {},
			isStreaming: false,
		});
	});

	it("非流式持久化条目按 e:<id> 追加，并保留前后正在流式输出的消息", () => {
		const store = new SessionStore();
		store.ensureChat(chatChannel);
		store.apply(
			frame(chatChannel, 1, {
				type: "chat/messageAppended",
				messageId: "m1",
				message: assistant("压缩前答复"),
			}),
		);
		store.apply(
			frame(chatChannel, 2, {
				type: "chat/entryCommitted",
				messageId: "m1",
				entry: {
					id: "a1",
					parentId: null,
					kind: "message",
					timestamp: "2026-11-08T00:00:00Z",
					message: assistant("压缩前答复"),
				},
			}),
		);
		store.apply(
			frame(chatChannel, 3, {
				type: "chat/entryCommitted",
				entry: {
					id: "c1",
					parentId: "a1",
					kind: "compaction",
					timestamp: "2026-11-08T00:00:01Z",
					summary: "上下文内容",
				},
			}),
		);
		store.apply(
			frame(chatChannel, 4, {
				type: "chat/messageAppended",
				messageId: "m2",
				message: { ...assistant(""), stopReason: "pending" },
			}),
		);
		store.apply(
			frame(chatChannel, 5, {
				type: "chat/delta",
				messageId: "m2",
				partIndex: 0,
				kind: "text",
				delta: "继续输出",
			}),
		);
		const view = store.chatView(chatChannel);
		expect(view?.items.map((item) => item.id)).toEqual(["m1", "e:c1", "m2"]);
		expect(view?.items[0]?.entry?.id).toBe("a1");
		expect(view?.items[2]).toMatchObject({ isStreaming: true, streaming: { 0: { text: "继续输出" } } });
	});

	it("向上补齐更早历史时按 entry.id 去重，不重复插入已落盘的实时消息", () => {
		const store = new SessionStore();
		store.ensureChat(chatChannel);
		const entry: Entry = {
			id: "e5",
			parentId: "e4",
			kind: "message",
			timestamp: "2026-11-08T00:00:05Z",
			message: assistant("已有消息"),
		};
		store.apply(
			frame(chatChannel, 1, {
				type: "chat/messageAppended",
				messageId: "m1",
				message: assistant("已有消息"),
			}),
		);
		store.apply(frame(chatChannel, 2, { type: "chat/entryCommitted", messageId: "m1", entry }));

		const view = store.prependHistory(chatChannel, [
			{
				id: "e4",
				parentId: null,
				kind: "message",
				timestamp: "2026-11-08T00:00:04Z",
				message: assistant("更早消息"),
			},
			entry,
		]);
		expect(view.items.map((item) => item.entry?.id)).toEqual(["e4", "e5"]);
	});

	it("视图变化时通知订阅者并递增版本", () => {
		const store = new SessionStore();
		const versions: number[] = [];
		const stop = store.subscribe((version) => versions.push(version));
		store.apply(
			frame(chatChannel, 1, { type: "chat/messageAppended", messageId: "m1", message: assistant("一") }),
		);
		store.apply(
			frame(chatChannel, 2, { type: "chat/messageAppended", messageId: "m2", message: assistant("二") }),
		);
		expect(versions.length).toBe(2);
		expect(store.getVersion()).toBe(2);
		stop();
		store.apply(
			frame(chatChannel, 3, { type: "chat/messageAppended", messageId: "m3", message: assistant("三") }),
		);
		expect(versions.length).toBe(2);
	});

	it("不改变视图的帧不推进版本号", () => {
		const store = new SessionStore();
		const versions: number[] = [];
		store.subscribe((version) => versions.push(version));
		store.apply(
			frame(chatChannel, 1, { type: "chat/messageAppended", messageId: "m1", message: assistant("一") }),
		);
		expect(store.getVersion()).toBe(1);
		// 轮次起止与重复的收尾都不改视图
		store.apply(frame(chatChannel, 3, { type: "chat/turnStarted", text: "hi" }));
		store.apply(frame(chatChannel, 4, { type: "chat/turnFinished", aborted: false }));
		store.apply(frame(chatChannel, 5, { type: "chat/turnCancelled" }));
		expect(store.getVersion()).toBe(1);
		expect(versions).toEqual([1]);
	});

	it("会话通道里值没变的帧不推进版本号", () => {
		const store = new SessionStore();
		store.ensureSession(sessionChannel, _snapshot());
		store.flush();
		const before = store.getVersion();
		store.apply(
			frame(sessionChannel, 1, { type: "session/phase", phase: "running", maintenance: undefined }),
		);
		expect(store.getVersion()).toBe(before + 1);
		// 同一份阶段再来一次：值没变，视图还是同一个对象
		const view = store.sessionView(sessionChannel);
		store.apply(
			frame(sessionChannel, 2, { type: "session/phase", phase: "running", maintenance: undefined }),
		);
		expect(store.getVersion()).toBe(before + 1);
		expect(store.sessionView(sessionChannel)).toBe(view);
		// 档位本来就不是 off，这一帧仍然是变化
		store.apply(frame(sessionChannel, 3, { type: "session/thinkingLevelChanged", level: "off" }));
		expect(store.getVersion()).toBe(before + 2);
	});

	it("同一帧内的多条动作只通知一次", () => {
		const scheduled: Array<() => void> = [];
		const store = new SessionStore({ schedule: (flush) => scheduled.push(flush) });
		const versions: number[] = [];
		store.subscribe((version) => versions.push(version));
		store.apply(frame(chatChannel, 1, { type: "chat/turnStarted", text: "hi" }));
		store.apply(
			frame(chatChannel, 2, { type: "chat/delta", messageId: "m1", partIndex: 0, kind: "text", delta: "答" }),
		);
		store.apply(
			frame(chatChannel, 3, { type: "chat/messageAppended", messageId: "m1", message: assistant("答") }),
		);
		// 视图在归约时就改好了,通知还没到
		expect(store.chatView(chatChannel)?.items.map((item) => item.id)).toEqual(["m1"]);
		expect(versions).toEqual([]);
		expect(store.getVersion()).toBe(0);
		expect(scheduled).toHaveLength(1);
		scheduled[0]?.();
		expect(versions).toEqual([1]);
		expect(store.getVersion()).toBe(1);
	});

	it("通知过后再次变化会重新排一次", () => {
		const scheduled: Array<() => void> = [];
		const store = new SessionStore({ schedule: (flush) => scheduled.push(flush) });
		const versions: number[] = [];
		store.subscribe((version) => versions.push(version));
		store.apply(
			frame(chatChannel, 1, { type: "chat/messageAppended", messageId: "m1", message: assistant("一") }),
		);
		scheduled[0]?.();
		store.apply(
			frame(chatChannel, 2, { type: "chat/messageAppended", messageId: "m2", message: assistant("二") }),
		);
		expect(scheduled).toHaveLength(2);
		scheduled[1]?.();
		expect(versions).toEqual([1, 2]);
	});

	it("flush 立刻通知尚未广播的变化", () => {
		const scheduled: Array<() => void> = [];
		const store = new SessionStore({ schedule: (flush) => scheduled.push(flush) });
		const versions: number[] = [];
		store.subscribe((version) => versions.push(version));
		store.apply(
			frame(chatChannel, 1, { type: "chat/messageAppended", messageId: "m1", message: assistant("一") }),
		);
		store.flush();
		expect(versions).toEqual([1]);
		// 调度回调随后到达,没有待广播的变化时不重复通知
		scheduled[0]?.();
		expect(versions).toEqual([1]);
	});

	it("drop 清掉通道状态", () => {
		const store = new SessionStore();
		store.apply(frame(chatChannel, 1, { type: "chat/turnStarted", text: "hi" }));
		store.drop(chatChannel);
		expect(store.chatView(chatChannel)).toBeUndefined();
	});

	it("成对给出会话与对话通道", () => {
		expect(SessionStore.channelsFor("s1")).toEqual({ session: "session:/s1", chat: "chat:/s1" });
	});
});

describe("会话清单", () => {
	const listChannel = "sessions:/h" as const;

	function summary(path: string, modified: number): SessionSummary {
		return {
			id: path,
			path,
			cwd: "/tmp",
			name: undefined,
			parentSessionPath: undefined,
			created: 1,
			modified,
			firstMessage: "你好",
		};
	}

	it("收到变化后进清单，按修改时间从新到旧", () => {
		const store = new SessionStore();
		store.apply({
			type: "action",
			channel: listChannel,
			serverSeq: 1,
			origin: undefined,
			action: {
				type: "sessions/changed",
				summary: summary("/a/s1.jsonl", 2),
				status: { activity: "idle", turnOutcome: undefined, pendingInput: 0, seenAt: 0 },
				tier: { tier: "active", since: null },
				pinned: false,
			},
		});
		store.apply({
			type: "action",
			channel: listChannel,
			serverSeq: 2,
			origin: undefined,
			action: {
				type: "sessions/changed",
				summary: summary("/a/s2.jsonl", 5),
				status: { activity: "running", turnOutcome: undefined, pendingInput: 0, seenAt: 0 },
				tier: { tier: "active", since: null },
				pinned: false,
			},
		});
		expect(store.sessionList().map((entry) => entry.summary.path)).toEqual(["/a/s2.jsonl", "/a/s1.jsonl"]);
		expect(store.sessionStatus("/a/s2.jsonl").activity).toBe("running");
	});

	it("主机没带层级时按活跃算，不因缺字段崩掉", () => {
		const store = new SessionStore();
		// 老版本主机的清单条目里没有 tier：端只要照常渲染，不能抛
		store.apply({
			type: "action",
			channel: listChannel,
			serverSeq: 1,
			origin: undefined,
			action: {
				type: "sessions/changed",
				summary: summary("/a/s1.jsonl", 2),
				status: { activity: "idle", turnOutcome: undefined, pendingInput: 0, seenAt: 0 },
			} as never,
		});
		expect(store.sessionList()[0]?.tier).toEqual({ tier: "active", since: null });
		// 随后的状态帧同样不带层级，比较时不抛错
		store.apply({
			type: "action",
			channel: listChannel,
			serverSeq: 2,
			origin: undefined,
			action: {
				type: "sessions/status",
				path: "/a/s1.jsonl",
				status: { activity: "running", turnOutcome: undefined, pendingInput: 0, seenAt: 0 },
			} as never,
		});
		expect(store.sessionStatus("/a/s1.jsonl").activity).toBe("running");
		expect(store.sessionList()[0]?.tier).toEqual({ tier: "active", since: null });
	});

	it("同路径的新摘要覆盖旧的", () => {
		const store = new SessionStore();
		store.apply({
			type: "action",
			channel: listChannel,
			serverSeq: 1,
			origin: undefined,
			action: {
				type: "sessions/changed",
				summary: summary("/a/s1.jsonl", 1),
				status: { activity: "idle", turnOutcome: undefined, pendingInput: 0, seenAt: 0 },
				tier: { tier: "active", since: null },
				pinned: false,
			},
		});
		store.apply({
			type: "action",
			channel: listChannel,
			serverSeq: 2,
			origin: undefined,
			action: {
				type: "sessions/changed",
				summary: { ...summary("/a/s1.jsonl", 9), name: "改过" },
				status: { activity: "idle", turnOutcome: undefined, pendingInput: 0, seenAt: 0 },
				tier: { tier: "active", since: null },
				pinned: false,
			},
		});
		expect(store.sessionList()).toHaveLength(1);
		expect(store.sessionList()[0]?.summary.name).toBe("改过");
	});

	it("删除后就从清单里消失", () => {
		const store = new SessionStore();
		store.apply({
			type: "action",
			channel: listChannel,
			serverSeq: 1,
			origin: undefined,
			action: {
				type: "sessions/changed",
				summary: summary("/a/s1.jsonl", 1),
				status: { activity: "idle", turnOutcome: undefined, pendingInput: 0, seenAt: 0 },
				tier: { tier: "active", since: null },
				pinned: false,
			},
		});
		store.apply({
			type: "action",
			channel: listChannel,
			serverSeq: 2,
			origin: undefined,
			action: { type: "sessions/removed", path: "/a/s1.jsonl" },
		});
		expect(store.sessionList()).toEqual([]);
	});

	it("序号不大于已应用的帧丢掉", () => {
		const store = new SessionStore();
		store.markSessionListSeq(5);
		store.apply({
			type: "action",
			channel: listChannel,
			serverSeq: 5,
			origin: undefined,
			action: { type: "sessions/removed", path: "/a/s1.jsonl" },
		});
		expect(store.sessionListSeq).toBe(5);
	});

	it("完整清单替换掉本地这份", () => {
		const store = new SessionStore();
		store.replaceSessionList([
			{
				summary: summary("/a/s1.jsonl", 1),
				status: { activity: "idle", turnOutcome: undefined, pendingInput: 0, seenAt: 0 },
				tier: { tier: "active", since: null },
				pinned: false,
			},
		]);
		expect(store.sessionList()).toHaveLength(1);
		store.replaceSessionList([]);
		expect(store.sessionList()).toEqual([]);
	});

	it("sessions/projectsChanged 实时更新项目清单并在切主机时清零", () => {
		const store = new SessionStore();
		expect(store.hasLoadedProjects()).toBe(false);
		expect(store.projectList()).toEqual([]);

		store.apply({
			type: "action",
			channel: listChannel,
			serverSeq: 1,
			origin: undefined,
			action: {
				type: "sessions/projectsChanged",
				projects: [{ path: "/work/a", name: "Alpha", createdAt: 1, lastUsedAt: 2 }],
			},
		});
		expect(store.hasLoadedProjects()).toBe(true);
		expect(store.projectList()).toEqual([{ path: "/work/a", name: "Alpha", createdAt: 1, lastUsedAt: 2 }]);

		store.resetHost();
		expect(store.hasLoadedProjects()).toBe(false);
		expect(store.projectList()).toEqual([]);
	});
});

describe("文本提取", () => {
	it("按角色取纯文本", () => {
		expect(messageText(assistant("回复"))).toBe("回复");
		expect(messageText({ role: "user", content: [{ type: "text", text: "问题" }], timestamp: 1 })).toBe(
			"问题",
		);
		expect(messageText({ role: "system", content: "提示词", timestamp: 1 })).toBe("提示词");
		expect(
			messageText({
				role: "bashExecution",
				command: "ls",
				output: "a.txt",
				exitCode: 0,
				cancelled: false,
				truncated: false,
				timestamp: 1,
			}),
		).toBe("a.txt");
	});

	it("流式期间优先用增量", () => {
		const view = {
			id: "m1",
			entry: undefined,
			message: assistant(""),
			streaming: { 0: { kind: "text" as const, text: "写到一半" } },
			isStreaming: true,
		};
		expect(messageDisplayText(view)).toBe("写到一半");
		expect(messageDisplayText({ ...view, streaming: {} })).toBe("");
	});
});

describe("模型通道的登录进展", () => {
	const modelsChannel = "models:/h" as const;

	/** 造一条登录进展帧。 */
	function loginFrame(loginId: string, serverSeq: number, event: ProviderLoginEvent) {
		return {
			type: "action" as const,
			channel: modelsChannel,
			serverSeq,
			origin: undefined,
			action: { type: "models/loginEvent" as const, loginId, providerId: "gateway", event },
		};
	}

	it("按步骤累积成一份状态：授权地址、设备码、待答的一步", () => {
		const store = new SessionStore();
		store.apply(
			loginFrame("l1", 1, { type: "authUrl", url: "https://example.com/a", instructions: "去浏览器" }),
		);
		store.apply(
			loginFrame("l1", 2, {
				type: "deviceCode",
				userCode: "ABCD-1234",
				verificationUri: "https://example.com/d",
				intervalSeconds: 5,
			}),
		);
		store.apply(
			loginFrame("l1", 3, {
				type: "prompt",
				prompt: { promptId: "p1", kind: "secret", message: "密钥" },
			}),
		);
		const state = store.providerLogin("gateway");
		expect(state?.status).toBe("running");
		expect(state?.authUrl?.url).toBe("https://example.com/a");
		expect(state?.deviceCode?.userCode).toBe("ABCD-1234");
		expect(state?.prompt?.promptId).toBe("p1");
		expect(store.providerLoginSeq).toBe(3);
	});

	it("promptResolved 只收掉那一步", () => {
		const store = new SessionStore();
		store.apply(
			loginFrame("l1", 1, { type: "prompt", prompt: { promptId: "p1", kind: "text", message: "账号" } }),
		);
		store.apply(loginFrame("l1", 2, { type: "promptResolved", promptId: "别的" }));
		expect(store.providerLogin("gateway")?.prompt?.promptId).toBe("p1");
		store.apply(loginFrame("l1", 3, { type: "promptResolved", promptId: "p1" }));
		expect(store.providerLogin("gateway")?.prompt).toBeUndefined();
	});

	it("终局之后再来的进展丢掉", () => {
		const store = new SessionStore();
		store.apply(loginFrame("l1", 1, { type: "done" }));
		store.apply(loginFrame("l1", 2, { type: "progress", message: "迟到的进度" }));
		const state = store.providerLogin("gateway");
		expect(state?.status).toBe("done");
		expect(state?.message).toBeUndefined();
	});

	it("失败把主机原话留在状态里", () => {
		const store = new SessionStore();
		store.apply(loginFrame("l1", 1, { type: "failed", message: "Port 1455 is in use" }));
		expect(store.providerLogin("gateway")?.status).toBe("failed");
		expect(store.providerLogin("gateway")?.message).toBe("Port 1455 is in use");
	});

	it("同一提供方再开一条登录时顶掉上一条", () => {
		const store = new SessionStore();
		store.apply(loginFrame("l1", 1, { type: "failed", message: "Port 1455 is in use" }));
		store.apply(loginFrame("l2", 2, { type: "progress", message: "换 token" }));
		expect(store.providerLogin("gateway")?.loginId).toBe("l2");
		expect(store.providerLogin("gateway")?.status).toBe("running");
	});

	it("序号不大于已应用的帧丢掉", () => {
		const store = new SessionStore();
		store.apply(loginFrame("l1", 5, { type: "progress", message: "第五步" }));
		store.apply(loginFrame("l1", 5, { type: "progress", message: "重复" }));
		expect(store.providerLogin("gateway")?.message).toBe("第五步");
	});
});

describe("工作树通道", () => {
	const workspaceChannel = "workspace:/work/a" as const;

	/** 造一条工作树变化帧。 */
	function changeFrame(serverSeq: number, history: boolean) {
		return {
			type: "action" as const,
			channel: workspaceChannel,
			serverSeq,
			origin: undefined,
			action: { type: "workspace/changed" as const, history },
		};
	}

	it("每来一条变化推一次版本，历史单独记", () => {
		const store = new SessionStore();
		store.apply(changeFrame(1, false));
		store.apply(changeFrame(2, true));
		expect(store.workspaceRevision(workspaceChannel)).toBe(2);
		expect(store.workspaceHistoryRevision(workspaceChannel)).toBe(1);
	});

	it("序号不大于已应用的帧丢掉", () => {
		const store = new SessionStore();
		store.apply(changeFrame(3, false));
		store.apply(changeFrame(3, false));
		expect(store.workspaceRevision(workspaceChannel)).toBe(1);
	});

	it("补不上缺口时按整体变了推一次", () => {
		const store = new SessionStore();
		store.bumpWorkspace(workspaceChannel);
		expect(store.workspaceRevision(workspaceChannel)).toBe(1);
	});

	it("换主机之后水位与计数都不留", () => {
		const store = new SessionStore();
		store.apply(changeFrame(4, true));
		store.markWorkspaceSeq(workspaceChannel, 4);
		store.resetHost();
		expect(store.workspaceRevision(workspaceChannel)).toBe(0);
		expect(store.workspaceSeq(workspaceChannel)).toBe(0);
	});

	it("收到 workspace/missing 时标记目录丢失并可由 resetHost 清空", () => {
		const store = new SessionStore();
		expect(store.workspaceMissing(workspaceChannel)).toBe(false);
		store.apply({
			type: "action",
			channel: workspaceChannel,
			serverSeq: 1,
			origin: undefined,
			action: { type: "workspace/missing" },
		});
		expect(store.workspaceMissing(workspaceChannel)).toBe(true);
		store.resetHost();
		expect(store.workspaceMissing(workspaceChannel)).toBe(false);
	});

	it("sessions/worktreesChanged 更新 worktree 清单且 resetHost 清空加载态", () => {
		const store = new SessionStore();
		expect(store.hasLoadedWorktrees()).toBe(false);
		store.apply({
			type: "action",
			channel: "sessions:/h",
			serverSeq: 1,
			origin: undefined,
			action: {
				type: "sessions/worktreesChanged",
				worktrees: [
					{
						id: "wt-1",
						projectPath: "/repo",
						path: "/worktrees/wt-1",
						branch: "(detached)",
						baseRef: "main",
						baseCommit: "abc123",
						managed: true,
						createdAt: 10,
						lastUsedAt: 20,
					},
				],
			},
		});
		expect(store.hasLoadedWorktrees()).toBe(true);
		expect(store.worktreeList()).toHaveLength(1);
		store.resetHost();
		expect(store.hasLoadedWorktrees()).toBe(false);
		expect(store.worktreeList()).toEqual([]);
	});

	it("会话快照缺失 cwdExists 时默认存在，传入 false 时保留", () => {
		const store = new SessionStore();
		const missing = store.ensureSession("session:/missing", _snapshot({ cwdExists: false }));
		expect(missing.state.cwdExists).toBe(false);
		const present = store.ensureSession("session:/present", _snapshot());
		expect(present.state.cwdExists).toBe(true);
	});

	it("未知 action.type 只推进 serverSeq，不抛错也不触发 ChannelGap", () => {
		const store = new SessionStore();
		const gaps: unknown[] = [];
		store.onGap((gap) => gaps.push(gap));
		store.ensureSession(sessionChannel, _snapshot());
		store.ensureChat(chatChannel);

		store.apply({
			type: "action",
			channel: sessionChannel,
			serverSeq: 1,
			origin: undefined,
			action: { type: "session/futureFeature", payload: 123 } as never,
		});
		store.apply(
			frame(sessionChannel, 2, { type: "session/phase", phase: "running", maintenance: undefined }),
		);

		store.apply({
			type: "action",
			channel: chatChannel,
			serverSeq: 1,
			origin: undefined,
			action: { type: "chat/futureFeature", text: "x" } as never,
		});
		store.apply(
			frame(chatChannel, 2, { type: "chat/messageAppended", messageId: "m1", message: assistant("好") }),
		);

		expect(store.lastSeq(sessionChannel)).toBe(2);
		expect(store.lastSeq(chatChannel)).toBe(2);
		expect(store.sessionView(sessionChannel)?.state.phase).toBe("running");
		expect(store.chatView(chatChannel)?.items).toHaveLength(1);
		expect(gaps).toEqual([]);
	});

	it("sessions 通道上的 plugins/changed 推进 pluginRevisionCount", () => {
		const store = new SessionStore();
		const before = store.pluginRevisionCount;
		store.apply({
			type: "action",
			channel: "sessions:/host-1",
			serverSeq: 1,
			origin: undefined,
			action: { type: "plugins/changed" },
		});
		expect(store.pluginRevisionCount).toBe(before + 1);
	});

	it("ChatView.mutation 显式区分 append/prepend/reset，流式增量保持引用不变", () => {
		const store = new SessionStore();
		const initial = store.ensureChat(chatChannel);
		expect(initial.mutation).toEqual({ seq: 0, kind: "reset" });

		store.apply(
			frame(chatChannel, 1, {
				type: "chat/messageAppended",
				messageId: "m1",
				message: { ...assistant(""), stopReason: "pending" },
			}),
		);
		const afterAppend = store.chatView(chatChannel);
		expect(afterAppend?.mutation).toEqual({ seq: 1, kind: "append" });

		// 流式 delta 与原地更新不推进 mutation
		store.apply(
			frame(chatChannel, 2, {
				type: "chat/delta",
				messageId: "m1",
				partIndex: 0,
				kind: "text",
				delta: "hello",
			}),
		);
		const afterDelta = store.chatView(chatChannel);
		expect(afterDelta?.mutation).toBe(afterAppend?.mutation);

		store.prependHistory(chatChannel, [
			{
				id: "e0",
				kind: "message",
				parentId: null,
				timestamp: "2026-01-01T00:00:00.000Z",
				message: { role: "user", content: [{ type: "text", text: "q" }], timestamp: 0 },
			},
		]);
		expect(store.chatView(chatChannel)?.mutation).toEqual({ seq: 2, kind: "prepend" });

		store.appendHistory(chatChannel, [
			{
				id: "e2",
				kind: "message",
				parentId: null,
				timestamp: "2026-01-01T00:00:02.000Z",
				message: assistant("a"),
			},
		]);
		expect(store.chatView(chatChannel)?.mutation).toEqual({ seq: 3, kind: "append" });

		store.resetChat(chatChannel);
		expect(store.chatView(chatChannel)?.mutation).toEqual({ seq: 4, kind: "reset" });
	});
});
