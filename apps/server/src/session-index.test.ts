/**
 * 会话清单推送的测试。
 *
 * 覆盖摘要查找、删除、合并时间片与推送失败不影响其他会话。
 */
import type { Channel, SessionSummary } from "@facet/protocol";
import { describe, expect, it } from "vitest";
import { SessionIndex, type SessionIndexSource } from "./session-index.ts";
import { SessionsChannel } from "./sessions-channel.ts";

const URI = "sessions:/h" as Channel;

function summary(overrides: Partial<SessionSummary> = {}): SessionSummary {
	return {
		id: "s1",
		path: "/work/a/s1.jsonl",
		cwd: "/work/a",
		name: "会话一",
		parentSessionPath: undefined,
		created: 1,
		modified: 2,
		firstMessage: "你好",
		...overrides,
	};
}

function source(overrides: Partial<SessionIndexSource> = {}): SessionIndexSource {
	return {
		summaryOf: async () => summary(),
		statusOf: () => ({ activity: "idle", turnOutcome: undefined, pendingInput: 0, seenAt: 0 }),
		...overrides,
	};
}

/** 收下推送的动作，测试直接断言。 */
function collector() {
	const frames: { channel: string; action: unknown }[] = [];
	const channel = new SessionsChannel(16);
	channel.subscribe(URI, undefined, {
		id: "c1",
		send: (frame) => frames.push({ channel: frame.channel, action: frame.action }),
	});
	return { channel, frames };
}

/** 推送时一起带上的层级，用例里恒为活跃。 */
const TIER = () => ({ tier: "active" as const, since: null });

describe("SessionIndex", () => {
	it("会话变化后推一条摘要", async () => {
		const { channel, frames } = collector();
		const index = new SessionIndex({
			channel,
			uri: URI,
			source: source(),
			debounceMs: 0,
			tierOf: TIER,
			pinnedOf: () => false,
		});
		index.note("/work/a/s1.jsonl");
		await index.flush();
		expect(frames).toEqual([
			{
				channel: URI,
				action: {
					type: "sessions/changed",
					summary: summary(),
					status: { activity: "idle", turnOutcome: undefined, pendingInput: 0, seenAt: 0 },
					tier: { tier: "active", since: null },
					pinned: false,
				},
			},
		]);
	});

	it("隐藏的会话不进清单，按删除处理且不推状态", async () => {
		const { channel, frames } = collector();
		const index = new SessionIndex({
			channel,
			uri: URI,
			source: source(),
			debounceMs: 0,
			tierOf: TIER,
			pinnedOf: () => false,
			hiddenOf: (file) => file === "/work/a/s1.jsonl",
		});
		index.note("/work/a/s1.jsonl");
		await index.flush();
		index.noteStatus("/work/a/s1.jsonl", {
			activity: "running",
			turnOutcome: undefined,
			pendingInput: 0,
			seenAt: 0,
		});
		expect(frames).toEqual([
			{ channel: URI, action: { type: "sessions/removed", path: "/work/a/s1.jsonl" } },
		]);
	});

	it("归档的会话不推进清单，按删除处理", async () => {
		const { channel, frames } = collector();
		const index = new SessionIndex({
			channel,
			uri: URI,
			source: source(),
			debounceMs: 0,
			tierOf: () => ({ tier: "archived", since: 1 }),
			pinnedOf: () => false,
		});
		index.note("/work/a/s1.jsonl");
		await index.flush();
		expect(frames).toEqual([
			{ channel: URI, action: { type: "sessions/removed", path: "/work/a/s1.jsonl" } },
		]);
	});

	it("归档的会话也不推状态", () => {
		const { channel, frames } = collector();
		const index = new SessionIndex({
			channel,
			uri: URI,
			source: source(),
			debounceMs: 0,
			tierOf: () => ({ tier: "archived", since: 1 }),
			pinnedOf: () => false,
		});
		index.noteStatus("/work/a/s1.jsonl", {
			activity: "idle",
			turnOutcome: undefined,
			pendingInput: 0,
			seenAt: 0,
		});
		expect(frames).toEqual([]);
	});

	it("主机上正在跑时带上运行状态", async () => {
		const { channel, frames } = collector();
		const index = new SessionIndex({
			channel,
			uri: URI,
			tierOf: TIER,
			pinnedOf: () => false,
			source: source({
				statusOf: () => ({ activity: "running", turnOutcome: undefined, pendingInput: 0, seenAt: 0 }),
			}),
			debounceMs: 0,
		});
		index.note("/work/a/s1.jsonl");
		await index.flush();
		expect(frames[0]?.action).toMatchObject({
			type: "sessions/changed",
			status: { activity: "running", turnOutcome: undefined, pendingInput: 0, seenAt: 0 },
		});
	});

	it("文件已经不在了就推删除", async () => {
		const { channel, frames } = collector();
		const index = new SessionIndex({
			channel,
			uri: URI,
			source: source(),
			debounceMs: 0,
			tierOf: TIER,
			pinnedOf: () => false,
		});
		index.note("/work/a/s1.jsonl", "removed");
		await index.flush();
		expect(frames).toEqual([
			{ channel: URI, action: { type: "sessions/removed", path: "/work/a/s1.jsonl" } },
		]);
	});

	it("读不到目录里的摘要时也按删除处理", async () => {
		const { channel, frames } = collector();
		const index = new SessionIndex({
			channel,
			uri: URI,
			tierOf: TIER,
			pinnedOf: () => false,
			source: source({ summaryOf: async () => undefined }),
			debounceMs: 0,
		});
		index.note("/work/a/s1.jsonl");
		await index.flush();
		expect(frames[0]?.action).toEqual({ type: "sessions/removed", path: "/work/a/s1.jsonl" });
	});

	it("会话文件读不到时按删除处理", async () => {
		const { channel, frames } = collector();
		const index = new SessionIndex({
			channel,
			uri: URI,
			tierOf: TIER,
			pinnedOf: () => false,
			source: source({
				summaryOf: async () => {
					throw new Error("不存在");
				},
			}),
			debounceMs: 0,
		});
		index.note("/work/a/s1.jsonl");
		await index.flush();
		expect(frames[0]?.action).toEqual({ type: "sessions/removed", path: "/work/a/s1.jsonl" });
	});

	it("同一会话在一个时间片里只推一次", async () => {
		const { channel, frames } = collector();
		const index = new SessionIndex({
			channel,
			uri: URI,
			source: source(),
			debounceMs: 5,
			tierOf: TIER,
			pinnedOf: () => false,
		});
		index.note("/work/a/s1.jsonl");
		index.note("/work/a/s1.jsonl");
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(frames).toHaveLength(1);
	});

	it("stop 之后不再推", async () => {
		const { channel, frames } = collector();
		const index = new SessionIndex({
			channel,
			uri: URI,
			source: source(),
			debounceMs: 5,
			tierOf: TIER,
			pinnedOf: () => false,
		});
		index.note("/work/a/s1.jsonl");
		index.stop();
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(frames).toHaveLength(0);
	});
});
