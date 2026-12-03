import type { SessionSummary } from "@facet/protocol";
import { describe, expect, it } from "vitest";
import { PROJECT_BADGE_TONE_COUNT, projectBadgeTone, projectMonogram } from "./inbox-badges.ts";
import { buildInbox, deriveAttention, sessionKeyOf } from "./inbox-model.ts";
import { collectInboxProjects, searchInboxEntries } from "./inbox-search.ts";

const NOW = 1_700_000_000_000;

function summary(overrides: Partial<SessionSummary> & Pick<SessionSummary, "id" | "path">): SessionSummary {
	return {
		cwd: "D:\\User\\Desktop\\facet",
		name: undefined,
		parentSessionPath: undefined,
		created: NOW - 10_000,
		modified: NOW - 5_000,
		firstMessage: "做点什么",
		...overrides,
	};
}

describe("inbox-model", () => {
	it("projectMonogram 生成 2 字符缩写", () => {
		expect(projectMonogram("facet")).toBe("FA");
		expect(projectMonogram("linx-icp")).toBe("LI");
		expect(projectMonogram("")).toBe("--");
		const tone = projectBadgeTone("facet");
		expect(tone).toBeGreaterThanOrEqual(0);
		expect(tone).toBeLessThan(PROJECT_BADGE_TONE_COUNT);
		expect(projectBadgeTone("facet")).toBe(tone);
	});

	it("聚合多主机未归档与已归档会话，过滤 0 消息空会话，支持离线缓存", () => {
		const localKey = sessionKeyOf("local", "/s/a.jsonl");
		const settledKey = sessionKeyOf("local", "/s/done.jsonl");
		const offlineKey = sessionKeyOf("ssh://laptop", "/remote/b.jsonl");

		const data = buildInbox({
			now: NOW,
			feeds: [
				{
					endpoint: "local",
					hostLabel: "This computer",
					isLocal: true,
					isOnline: true,
					statuses: new Map([
						["/s/a.jsonl", { activity: "running", pendingInput: 0, seenAt: NOW, turnOutcome: undefined }],
					]),
					tiers: new Map([
						["/s/a.jsonl", { tier: "active" as const, expiresAt: null, since: null }],
						["/s/done.jsonl", { tier: "settled" as const, expiresAt: null, since: NOW - 3_000 }],
					]),
					sessions: [
						summary({ id: "a", path: "/s/a.jsonl", modified: NOW - 1_000 }),
						summary({ id: "done", path: "/s/done.jsonl", firstMessage: "旧任务", modified: NOW - 20_000 }),
						summary({ id: "empty", path: "/s/empty.jsonl", firstMessage: "" }),
					],
				},
			],
			// 收起区由主机给的层级决定：done 这条是手动收起
			offlineCache: [
				{
					key: offlineKey,
					endpoint: "ssh://laptop",
					file: "/remote/b.jsonl",
					hostLabel: "laptop",
					projectName: "clard",
					cwd: "/srv/clard",
					title: "远程断线任务",
					agentId: "pi",
					updatedAt: NOW - 500,
				},
			],
		});

		expect(data.active.map((item) => item.key)).toEqual([offlineKey, localKey]);
		expect(data.active[0]?.hostOnline).toBe(false);
		expect(data.active[0]?.projectMonogram).toBe("CL");
		expect(data.active[0]?.bucket).toBe("done");
		expect(data.active[1]?.attention).toBe("running");
		expect(data.active[1]?.bucket).toBe("running");
		expect(data.active[1]?.projectName).toBe("facet");

		expect(data.settled.map((item) => item.key)).toEqual([settledKey]);
		expect(deriveAttention({ activity: "idle", pendingInput: 1, seenAt: NOW, turnOutcome: undefined })).toBe(
			"needs_approval",
		);

		expect(collectInboxProjects(data.active, data.settled).map((p) => p.projectName)).toEqual([
			"clard",
			"facet",
		]);
		const searchAll = searchInboxEntries({
			activeCards: data.active,
			settledItems: data.settled,
			keyword: "",
			limit: 10,
		});
		expect(searchAll.map((item) => item.key)).toEqual([offlineKey, localKey, settledKey]);
		const searchByProj = searchInboxEntries({
			activeCards: data.active,
			settledItems: data.settled,
			keyword: "旧",
			projectFilter: "facet",
			limit: 10,
		});
		expect(searchByProj.map((item) => item.key)).toEqual([settledKey]);
	});

	it("worktree 会话通过 summary.projectPath 与 worktreeProjects 映射回主项目名称", () => {
		const data = buildInbox({
			now: NOW,
			feeds: [
				{
					endpoint: "local",
					hostLabel: "This computer",
					isLocal: true,
					isOnline: true,
					statuses: new Map(),
					tiers: new Map(),
					projectNames: new Map([["/repo/facet", "Facet App"]]),
					worktreeProjects: new Map([["/wt/old-wt", "/repo/facet"]]),
					sessions: [
						summary({
							id: "s1",
							path: "/s/1.jsonl",
							cwd: "/wt/deleted-wt",
							projectPath: "/repo/facet",
						}),
						summary({
							id: "s2",
							path: "/s/2.jsonl",
							cwd: "/wt/old-wt",
						}),
					],
				},
			],
		});
		expect(data.active.map((item) => item.projectName)).toEqual(["Facet App", "Facet App"]);
		expect(data.active.map((item) => item.projectMonogram)).toEqual(["FA", "FA"]);
	});
});

describe("置顶", () => {
	/** 造一份只有活跃会话的 feed。 */
	function feedOf(paths: readonly string[], pinned: readonly string[]) {
		return {
			endpoint: "local",
			hostLabel: "This computer",
			isLocal: true,
			isOnline: true,
			statuses: new Map(),
			tiers: new Map(paths.map((path) => [path, { tier: "active" as const, since: null }])),
			pinned: new Set(pinned),
			sessions: paths.map((path, index) => summary({ id: `s${index}`, path, modified: NOW - index * 1_000 })),
		} as const;
	}

	it("置顶的排在最前，即便它更旧", () => {
		const data = buildInbox({
			now: NOW,
			feeds: [feedOf(["/s/new.jsonl", "/s/mid.jsonl", "/s/old.jsonl"], ["/s/old.jsonl"])],
		});
		expect(data.active.map((item) => item.file)).toEqual(["/s/old.jsonl", "/s/new.jsonl", "/s/mid.jsonl"]);
		expect(data.active[0]?.isPinned).toBe(true);
		expect(data.active[1]?.isPinned).toBe(false);
	});

	it("没有置顶时按最近活动倒序", () => {
		const data = buildInbox({ now: NOW, feeds: [feedOf(["/s/new.jsonl", "/s/old.jsonl"], [])] });
		expect(data.active.map((item) => item.file)).toEqual(["/s/new.jsonl", "/s/old.jsonl"]);
	});
});
