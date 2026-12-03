import type { GitStatus } from "@facet/protocol";
import { describe, expect, it } from "vitest";
import {
	resolveCommitDialogStats,
	resolveEffectiveScope,
	resolveGitToolbarState,
} from "./changes-git-controls.ts";

const BASE_STATUS: GitStatus = {
	isRepo: true,
	scope: "uncommitted",
	branch: "feat/review",
	upstream: { name: "origin/feat/review", ahead: 1, behind: 0 },
	originBase: { branch: "main", ref: "origin/main" },
	hasHead: true,
	hasUncommitted: true,
	uncommittedSummary: { files: 2, stagedFiles: 1, added: 37, removed: 0 },
	files: [
		{ path: "a.ts", status: "modified", staged: true, added: 30, removed: 0, binary: false },
		{ path: "b.ts", status: "untracked", staged: false, added: 7, removed: 0, binary: false },
	],
};

describe("resolveGitToolbarState", () => {
	it("有未提交改动且领先上游时同时开放 Commit / Amend / Push", () => {
		const state = resolveGitToolbarState(BASE_STATUS, { canWrite: true, busyAction: null });
		expect(state.canSwitchToBranch).toBe(true);
		expect(state.canCommit).toBe(true);
		expect(state.canAmend).toBe(true);
		expect(state.canPush).toBe(true);
		expect(state.commitSummary).toEqual({
			branch: "feat/review",
			files: 2,
			stagedFiles: 1,
			added: 37,
			removed: 0,
		});
	});

	it("切换到 branch 对比视图且工作区干净时：只允许 Push，禁用 Commit 与 Amend", () => {
		const state = resolveGitToolbarState(
			{
				...BASE_STATUS,
				scope: "branch",
				hasUncommitted: false,
				uncommittedSummary: { files: 0, stagedFiles: 0, added: 0, removed: 0 },
				files: [{ path: "committed.ts", status: "added", added: 10, removed: 0, binary: false }],
			},
			{ canWrite: true, busyAction: null },
		);
		expect(state.canPush).toBe(true);
		expect(state.canCommit).toBe(false);
		expect(state.canAmend).toBe(false);
		expect(state.canOpenMenu).toBe(true);
	});

	it("首次提交前（hasHead=false）不允许 Amend 与 Push，允许 Commit", () => {
		const state = resolveGitToolbarState(
			{
				...BASE_STATUS,
				upstream: undefined,
				originBase: undefined,
				hasHead: false,
			},
			{ canWrite: true, busyAction: null },
		);
		expect(state.canSwitchToBranch).toBe(false);
		expect(state.canCommit).toBe(true);
		expect(state.canAmend).toBe(false);
		expect(state.canPush).toBe(false);
	});

	it("无上游但已有 HEAD 的新分支允许 Push（首次推送）", () => {
		const state = resolveGitToolbarState(
			{
				...BASE_STATUS,
				upstream: undefined,
				hasUncommitted: false,
				uncommittedSummary: { files: 0, stagedFiles: 0, added: 0, removed: 0 },
				files: [],
			},
			{ canWrite: true, busyAction: null },
		);
		expect(state.canPush).toBe(true);
	});

	it("只读连接或动作执行中一律锁定所有写操作", () => {
		const viewer = resolveGitToolbarState(BASE_STATUS, { canWrite: false, busyAction: null });
		expect(viewer.canCommit).toBe(false);
		expect(viewer.canAmend).toBe(false);
		expect(viewer.canPush).toBe(false);
		expect(viewer.canOpenMenu).toBe(false);

		const busy = resolveGitToolbarState(BASE_STATUS, { canWrite: true, busyAction: "push" });
		expect(busy.canCommit).toBe(false);
		expect(busy.canPush).toBe(false);
		expect(busy.canOpenMenu).toBe(false);
	});
});

describe("resolveCommitDialogStats 与 resolveEffectiveScope", () => {
	it("取消勾选包含未暂存变更时按已暂存文件数判定可提交性", () => {
		const summary = { branch: "main", files: 2, stagedFiles: 0, added: 10, removed: 2 };
		expect(resolveCommitDialogStats(summary, true)).toEqual({ fileCount: 2, canSubmit: true });
		expect(resolveCommitDialogStats(summary, false)).toEqual({ fileCount: 0, canSubmit: false });
	});

	it("仓库不存在 origin 基准时，branch 视角自动退回 uncommitted", () => {
		expect(resolveEffectiveScope("branch", { ...BASE_STATUS, originBase: undefined })).toBe("uncommitted");
		expect(resolveEffectiveScope("branch", BASE_STATUS)).toBe("branch");
	});
});
