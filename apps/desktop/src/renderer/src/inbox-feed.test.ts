import type { SessionListItem, SessionStatus, SessionSummary } from "@facet/protocol";
import { describe, expect, it } from "vitest";
import { activeSummariesOf, feedSignatureOf } from "./inbox-feed.ts";

/** 一条清单条目，只给用例关心的字段。 */
function item(
	overrides: Partial<SessionSummary> & { pinned?: boolean; tier?: string } = {},
): SessionListItem {
	const summary: SessionSummary = {
		id: "s1",
		path: "/work/a/s1.jsonl",
		cwd: "/work/a",
		name: "压测脚本",
		parentSessionPath: undefined,
		created: 1,
		modified: 200,
		firstMessage: "看下这个项目",
		agentId: "pi",
		...overrides,
	};
	const status: SessionStatus = {
		activity: "idle",
		turnOutcome: undefined,
		pendingInput: 0,
		seenAt: 0,
	};
	return {
		summary,
		status,
		tier: { tier: (overrides.tier as SessionListItem["tier"]["tier"] | undefined) ?? "active", since: null },
		pinned: overrides.pinned ?? false,
	};
}

describe("侧栏签名", () => {
	it("置顶变化也算一次变化", () => {
		// 置顶不动任何会话事实：漏了它，侧栏的钉图标与排序会一直停在旧状态
		expect(feedSignatureOf([item({ pinned: true })])).not.toBe(feedSignatureOf([item()]));
	});

	it("只有内容增量时签名不变", () => {
		expect(feedSignatureOf([item()])).toBe(feedSignatureOf([item()]));
	});

	it("层级变化换签名", () => {
		expect(feedSignatureOf([item({ tier: "settled" })])).not.toBe(feedSignatureOf([item()]));
	});

	it("worktree 列表变化换签名", () => {
		const wt = {
			id: "w1",
			projectPath: "/work/a",
			path: "/wt/w1",
			branch: "main",
			baseRef: "main",
			baseCommit: "abc",
			managed: true,
			createdAt: 100,
			lastUsedAt: 100,
		};
		expect(feedSignatureOf([item()], [], [wt])).not.toBe(feedSignatureOf([item()], [], []));
	});
});

describe("离线快照只收活跃档", () => {
	it("收起与归档的不进快照", () => {
		const active = activeSummariesOf([
			item({ path: "/work/a/s1.jsonl" }),
			item({ path: "/work/a/s2.jsonl", tier: "settled" }),
			item({ path: "/work/a/s3.jsonl", tier: "archived" }),
		]);
		expect(active.map((summary) => summary.path)).toEqual(["/work/a/s1.jsonl"]);
	});
});
