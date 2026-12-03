/**
 * Git worktree 与分支操作的集成测试（真实 git 子进程）。
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	allocateWorktreePath,
	gitBranches,
	gitCheckoutBranch,
	gitCreateWorktree,
	gitMainWorktreeRoot,
	gitRemoveWorktree,
	sanitizeWorktreeSlug,
	WorktreeDirtyError,
} from "./git-worktree.ts";

const roots: string[] = [];

async function tempDir(prefix: string): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), prefix));
	roots.push(dir);
	return await realpath(dir);
}

function runGit(cwd: string, args: string[]): string {
	return execFileSync("git", args, {
		cwd,
		encoding: "utf8",
		env: {
			...process.env,
			GIT_AUTHOR_NAME: "Facet Test",
			GIT_AUTHOR_EMAIL: "test@example.com",
			GIT_COMMITTER_NAME: "Facet Test",
			GIT_COMMITTER_EMAIL: "test@example.com",
		},
	}).trim();
}

async function initRepo(root: string): Promise<{ repo: string; head: string }> {
	const repo = join(root, "repo");
	await mkdir(repo, { recursive: true });
	runGit(repo, ["init", "-b", "main"]);
	await writeFile(join(repo, "file.txt"), "v1\n");
	runGit(repo, ["add", "."]);
	runGit(repo, ["commit", "-m", "initial"]);
	return { repo, head: runGit(repo, ["rev-parse", "HEAD"]) };
}

afterEach(async () => {
	await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("worktree 目录命名与分配", () => {
	it("把斜杠等路径分隔符转义为单层短横线，避免建出嵌套目录", () => {
		expect(sanitizeWorktreeSlug("feat/acp-multi-backend")).toBe("feat-acp-multi-backend");
		expect(sanitizeWorktreeSlug("fix\\win:branch.lock")).toBe("fix-win-branch");
		expect(sanitizeWorktreeSlug("///...")).toBe("wt");
	});

	it("撞名时自动顺延编号，始终维持两层扁平布局", async () => {
		const root = await tempDir("facet-wt-alloc-");
		const worktreeDir = join(root, "worktrees");
		const projectPath = join(root, "facet");
		const first = await allocateWorktreePath(worktreeDir, projectPath, "feat/ui");
		expect(basename(first)).toBe("feat-ui");
		await mkdir(first, { recursive: true });
		const second = await allocateWorktreePath(worktreeDir, projectPath, "feat/ui");
		expect(basename(second)).toBe("feat-ui-2");
	});
});

describe("git worktree 与分支命令", () => {
	it("列出本地分支、当前分支与 dirty 计数，并支持切换本地分支", async () => {
		const root = await tempDir("facet-wt-branches-");
		const { repo } = await initRepo(root);
		runGit(repo, ["branch", "feat/demo"]);
		await writeFile(join(repo, "untracked.txt"), "dirty\n");

		const status = await gitBranches(repo);
		expect(status.isRepo).toBe(true);
		expect(status.currentBranch).toBe("main");
		expect(status.detached).toBe(false);
		expect(status.isDirty).toBe(true);
		expect(status.dirtyCount).toBe(1);
		expect(status.branches.map((b) => b.name)).toEqual(["main", "feat/demo"]);

		const switched = await gitCheckoutBranch(repo, "feat/demo");
		expect(switched.currentBranch).toBe("feat/demo");
		expect(switched.branches[0]?.name).toBe("feat/demo");
		expect(switched.branches[0]?.current).toBe(true);
	});

	it("从已检出的 main 创建游离 HEAD worktree 并记录 baseRef / baseCommit", async () => {
		const root = await tempDir("facet-wt-create-");
		const { repo, head } = await initRepo(root);
		const worktreeDir = join(root, "worktrees");

		const created = await gitCreateWorktree({ projectPath: repo, worktreeDir, baseRef: "main" });
		expect(created.branch).toBe("(detached)");
		expect(created.baseRef).toBe("main");
		expect(created.baseCommit).toBe(head);
		expect(existsSync(created.path)).toBe(true);
		expect(await gitMainWorktreeRoot(created.path)).toBe(repo);
	});

	it("有未提交改动时未传 force 抛 WorktreeDirtyError，传 force 后强制移除", async () => {
		const root = await tempDir("facet-wt-remove-");
		const { repo } = await initRepo(root);
		const worktreeDir = join(root, "worktrees");
		const created = await gitCreateWorktree({ projectPath: repo, worktreeDir, baseRef: "main" });

		await writeFile(join(created.path, "dirty.txt"), "wip\n");
		await expect(gitRemoveWorktree({ path: created.path, projectPath: repo })).rejects.toBeInstanceOf(
			WorktreeDirtyError,
		);
		expect(existsSync(created.path)).toBe(true);

		await gitRemoveWorktree({ path: created.path, projectPath: repo, force: true });
		expect(existsSync(created.path)).toBe(false);
	});
});
