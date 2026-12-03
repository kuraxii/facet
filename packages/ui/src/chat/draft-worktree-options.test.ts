import type { GitBranchesResult, SessionListItem, WorktreeRecord } from "@facet/protocol";
import { describe, expect, it } from "vitest";
import {
	deriveDraftWorktreeOptions,
	formatWorktreeShortLabel,
	resolveEffectiveWorktreeIntent,
	resolveSessionTargetFromIntent,
} from "./draft-worktree-options.ts";

function sessionItem(overrides: Partial<SessionListItem> & { cwd: string; path: string }): SessionListItem {
	return {
		summary: {
			id: overrides.path,
			path: overrides.path,
			cwd: overrides.cwd,
			name: undefined,
			parentSessionPath: undefined,
			created: 100,
			modified: 200,
			firstMessage: "task",
			...(overrides.summary ?? {}),
		},
		status: overrides.status ?? {
			activity: "idle",
			turnOutcome: undefined,
			pendingInput: 0,
			seenAt: 0,
		},
		tier: overrides.tier ?? { tier: "active", since: null },
		pinned: overrides.pinned ?? false,
	};
}

describe("draft-worktree-options", () => {
	it("汇总所属项目的已有 worktree，并附带运行中与非归档会话数", () => {
		const worktrees: WorktreeRecord[] = [
			{
				id: "wt1",
				projectPath: "/repo/a",
				path: "/wt/a-main",
				branch: "(detached)",
				baseRef: "main",
				baseCommit: "111",
				managed: true,
				createdAt: 1,
				lastUsedAt: 2,
			},
			{
				id: "wt2",
				projectPath: "/repo/b",
				path: "/wt/b-main",
				branch: "feat/x",
				baseRef: "main",
				baseCommit: "222",
				managed: false,
				createdAt: 1,
				lastUsedAt: 2,
			},
		];
		const sessions: SessionListItem[] = [
			sessionItem({
				path: "/s/1.jsonl",
				cwd: "/wt/a-main",
				status: { activity: "running", turnOutcome: undefined, pendingInput: 0, seenAt: 0 },
			}),
			sessionItem({ path: "/s/2.jsonl", cwd: "/wt/a-main" }),
			sessionItem({
				path: "/s/3.jsonl",
				cwd: "/wt/a-main",
				tier: { tier: "archived", since: 10 },
			}),
		];

		const options = deriveDraftWorktreeOptions(worktrees, "/repo/a", sessions);
		expect(options).toEqual([
			{
				id: "wt1",
				path: "/wt/a-main",
				branch: "(detached)",
				baseRef: "main",
				managed: true,
				runningCount: 1,
				sessionCount: 2,
			},
		]);
		expect(formatWorktreeShortLabel(worktrees[0] as WorktreeRecord)).toBe("a-main · main");
		expect(formatWorktreeShortLabel(worktrees[1] as WorktreeRecord)).toBe("feat/x");
	});

	it("当既有 worktree 移除后回退到 local，new-worktree 基准失踪时回退当前分支", () => {
		const branches: GitBranchesResult = {
			isRepo: true,
			currentBranch: "main",
			detached: false,
			isDirty: false,
			dirtyCount: 0,
			branches: [
				{ name: "main", current: true },
				{ name: "feat/a", current: false },
			],
		};
		expect(
			resolveEffectiveWorktreeIntent({ kind: "existing-worktree", worktreePath: "/wt/gone" }, branches, []),
		).toEqual({ kind: "local" });
		expect(
			resolveEffectiveWorktreeIntent({ kind: "new-worktree", baseRef: "deleted-branch" }, branches, []),
		).toEqual({ kind: "new-worktree", baseRef: "main" });
	});

	it("按意图算出最终建会话参数", () => {
		expect(resolveSessionTargetFromIntent("/repo/a", { kind: "local" })).toEqual({ cwd: "/repo/a" });
		expect(resolveSessionTargetFromIntent("/repo/a", { kind: "new-worktree", baseRef: "main" })).toEqual({
			cwd: "/repo/a",
			worktreeBaseRef: "main",
		});
		expect(
			resolveSessionTargetFromIntent("/repo/a", { kind: "existing-worktree", worktreePath: "/wt/1" }),
		).toEqual({ cwd: "/wt/1" });
	});
});
