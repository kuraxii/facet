/**
 * Git worktree 与本地分支操作。
 *
 * 与 `git.ts` 分文件保持内聚：这里负责 worktree 目录分配、平铺路径防撞、创建（延迟 `--detach`）、
 * 关联项目反查、分支切换与安全移除；所有子进程统一经 `git-exec.ts` 执行，涉及仓库公共 `.git`
 * 索引的写操作一律走 `scope: "common"` 串行队列。
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, realpath, rm, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import type { GitBranchesResult, GitBranchInfo } from "@facet/protocol";
import { isGitRepository } from "./git.ts";
import { gitExec } from "./git-exec.ts";

/** Git 读超时（毫秒）。 */
const GIT_TIMEOUT_MS = 5000;

/** 枚举或建删 worktree 的超时（毫秒）。 */
const WORKTREE_TIMEOUT_MS = 30_000;

/** 一条从 `git worktree list --porcelain` 解析出来的 worktree 记录。 */
export interface GitWorktreeEntry {
	/** 工作区根目录绝对路径 */
	path: string;
	/** 当前 HEAD commit SHA */
	head: string;
	/** 检出的短分支名；游离 HEAD 或裸仓为空 */
	branch?: string;
	/** 是否处于游离 HEAD */
	detached: boolean;
	/** 是否为主裸仓条目 */
	bare: boolean;
	/** Git 标记该 worktree 磁盘目录已缺失或不可访问 */
	prunable: boolean;
}

/** Worktree 存在未提交改动或未合入分支提交，未传 `force` 时拒绝静默删除。 */
export class WorktreeDirtyError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "WorktreeDirtyError";
	}
}

/** 把分支名或仓库名归一化为安全的单层目录段（替换 `/`、`\` 等，防止嵌套目录与撞名）。 */
export function sanitizeWorktreeSlug(raw: string): string {
	const cleaned = raw
		.trim()
		.replaceAll(/[/\\:\s]+/g, "-")
		.replaceAll(/[^a-zA-Z0-9._-]+/g, "-")
		.replaceAll(/-+/g, "-")
		.replace(/^[.-]+/, "")
		.replace(/(?:\.lock|[.-])+$/, "");
	return cleaned.length > 0 ? cleaned : "wt";
}

/** 为某个主项目生成托管 worktree 一级分组目录名（可读仓库名 + 路径短哈希防撞）。 */
export function projectWorktreeGroupName(projectPath: string): string {
	const name = sanitizeWorktreeSlug(basename(projectPath) || "repo");
	const hash = createHash("sha256").update(projectPath).digest("hex").slice(0, 8);
	return `${name}-${hash}`;
}

/**
 * 为新 worktree 分配不撞名的一级子目录。
 *
 * 目录始终落在 `<worktreeDir>/<repo-hash8>/<sanitized-base>`（冲突时追加 `-2`、`-3`…），
 * 确保即使分支名含 `/` 也不会建出嵌套目录。
 */
export async function allocateWorktreePath(
	worktreeDir: string,
	projectPath: string,
	baseRef: string,
	isPathTaken?: (candidate: string) => boolean,
): Promise<string> {
	const groupDir = join(worktreeDir, projectWorktreeGroupName(projectPath));
	const baseSlug = sanitizeWorktreeSlug(baseRef);
	for (let index = 1; index < 10_000; index += 1) {
		const suffix = index === 1 ? "" : `-${String(index)}`;
		const candidate = join(groupDir, `${baseSlug}${suffix}`);
		if (!existsSync(candidate) && isPathTaken?.(candidate) !== true) {
			return candidate;
		}
	}
	throw new Error(`Unable to allocate a free worktree path under ${groupDir}`);
}

/** 解析 `git status --porcelain=v1 -z` 的条目数，避免文件名含空格或换行时计数失真。 */
export function countPorcelainV1Z(stdout: string): number {
	if (stdout.length === 0) {
		return 0;
	}
	const tokens = stdout.split("\u0000");
	let count = 0;
	for (let i = 0; i < tokens.length; i += 1) {
		const token = tokens[i];
		if (token === undefined || token.length < 3) {
			continue;
		}
		count += 1;
		// v1 -z 下重命名或复制（首字母 R/C）会额外跟一段旧路径 token，跳过它以免重复计数
		const x = token[0];
		if (x === "R" || x === "C") {
			i += 1;
		}
	}
	return count;
}

/** 解析 `git worktree list --porcelain` 输出。 */
export function parseWorktreeListPorcelain(stdout: string): GitWorktreeEntry[] {
	const entries: GitWorktreeEntry[] = [];
	const blocks = stdout
		.replaceAll("\r\n", "\n")
		.trim()
		.split(/\n{2,}/);
	for (const block of blocks) {
		if (block.length === 0) {
			continue;
		}
		let path = "";
		let head = "";
		let branch: string | undefined;
		let detached = false;
		let bare = false;
		let prunable = false;
		for (const line of block.split("\n")) {
			if (line.startsWith("worktree ")) {
				path = line.slice("worktree ".length).trim();
			} else if (line.startsWith("HEAD ")) {
				head = line.slice("HEAD ".length).trim();
			} else if (line.startsWith("branch ")) {
				const ref = line.slice("branch ".length).trim();
				branch = ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : ref;
			} else if (line === "detached") {
				detached = true;
			} else if (line === "bare") {
				bare = true;
			} else if (line === "prunable" || line.startsWith("prunable ")) {
				prunable = true;
			}
		}
		if (path.length > 0) {
			entries.push({
				path,
				head,
				...(branch === undefined ? {} : { branch }),
				detached,
				bare,
				prunable,
			});
		}
	}
	return entries;
}

/** 列出当前仓库全部 worktree（第一项通常是主工作区）。 */
export async function gitListWorktrees(cwd: string, signal?: AbortSignal): Promise<GitWorktreeEntry[]> {
	if (!(await isGitRepository(cwd, signal))) {
		return [];
	}
	const result = await gitExec.runRead(cwd, ["worktree", "list", "--porcelain"], {
		timeoutMs: GIT_TIMEOUT_MS,
		signal,
	});
	if (result.code !== 0) {
		return [];
	}
	return parseWorktreeListPorcelain(result.stdout);
}

/**
 * 反查某个 worktree 或子目录所属的主工作区根目录（经 `realpath` 规范化）。
 *
 * 先读 `git worktree list --porcelain` 首条（非裸仓条目），兜底再用 `--git-common-dir` 推回
 * `.git` 的父目录，用来在打开或新建会话时把外部创建的 worktree 自动挂回所属 `project`。
 */
export async function gitMainWorktreeRoot(cwd: string, signal?: AbortSignal): Promise<string | undefined> {
	if (!(await isGitRepository(cwd, signal))) {
		return undefined;
	}
	const list = await gitListWorktrees(cwd, signal);
	const first = list[0];
	if (first !== undefined && !first.bare) {
		return (await realpath(first.path).catch(() => undefined)) ?? resolve(first.path);
	}
	const common = await gitExec.runRead(cwd, ["rev-parse", "--git-common-dir"], {
		timeoutMs: GIT_TIMEOUT_MS,
		signal,
	});
	const rawCommon = common.stdout.trim();
	if (common.code !== 0 || rawCommon.length === 0) {
		return undefined;
	}
	const resolvedCommon = resolve(cwd, rawCommon);
	if (basename(resolvedCommon) !== ".git") {
		return undefined;
	}
	const candidate = dirname(resolvedCommon);
	return (await realpath(candidate).catch(() => undefined)) ?? candidate;
}

/** 解析工作树本地分支清单、当前分支与未提交改动计数。 */
export async function gitBranches(cwd: string, signal?: AbortSignal): Promise<GitBranchesResult> {
	if (!(await isGitRepository(cwd, signal))) {
		return { isRepo: false, detached: false, isDirty: false, dirtyCount: 0, branches: [] };
	}
	const [statusResult, refsResult, headResult, worktreeList] = await Promise.all([
		gitExec.runRead(cwd, ["status", "--porcelain=v1", "-z"], { timeoutMs: GIT_TIMEOUT_MS, signal }),
		gitExec.runRead(cwd, ["for-each-ref", "--format=%(refname:short)%09%(HEAD)", "refs/heads"], {
			timeoutMs: GIT_TIMEOUT_MS,
			signal,
		}),
		gitExec.runRead(cwd, ["symbolic-ref", "--quiet", "--short", "HEAD"], {
			timeoutMs: GIT_TIMEOUT_MS,
			signal,
		}),
		gitListWorktrees(cwd, signal),
	]);
	const dirtyCount = statusResult.code === 0 ? countPorcelainV1Z(statusResult.stdout) : 0;
	const checkedOutByBranch = new Map<string, string>();
	for (const entry of worktreeList) {
		if (entry.branch !== undefined && !entry.prunable) {
			const real = (await realpath(entry.path).catch(() => undefined)) ?? entry.path;
			checkedOutByBranch.set(entry.branch, real);
		}
	}
	const detached = headResult.code !== 0 || headResult.stdout.trim().length === 0;
	const currentBranch = detached ? "(detached)" : headResult.stdout.trim();
	const branches: GitBranchInfo[] = [];
	if (refsResult.code === 0) {
		for (const line of refsResult.stdout.split(/\r?\n/)) {
			if (line.length === 0) {
				continue;
			}
			const tab = line.indexOf("\t");
			const name = (tab >= 0 ? line.slice(0, tab) : line).trim();
			const headMark = tab >= 0 ? line.slice(tab + 1).trim() : "";
			if (name.length === 0) {
				continue;
			}
			const current = headMark === "*" || (!detached && name === currentBranch);
			const checkedOutAt = checkedOutByBranch.get(name);
			branches.push({
				name,
				current,
				...(checkedOutAt === undefined ? {} : { checkedOutAt }),
			});
		}
	}
	branches.sort((left, right) => {
		if (left.current !== right.current) {
			return left.current ? -1 : 1;
		}
		return left.name.localeCompare(right.name);
	});
	return {
		isRepo: true,
		currentBranch,
		detached,
		isDirty: dirtyCount > 0,
		dirtyCount,
		branches,
	};
}

/** 切换主项目目录到指定本地分支（已检出在其他 worktree 或会覆盖未提交改动时按 Git 报错拒绝）。 */
export async function gitCheckoutBranch(cwd: string, branch: string): Promise<GitBranchesResult> {
	const trimmed = branch.trim();
	if (trimmed.length === 0) {
		throw new Error("Branch name cannot be empty");
	}
	if (!(await isGitRepository(cwd))) {
		throw new Error("Not a Git repository");
	}
	const verify = await gitExec.runRead(cwd, ["show-ref", "--verify", "--quiet", `refs/heads/${trimmed}`], {
		timeoutMs: GIT_TIMEOUT_MS,
	});
	if (verify.code !== 0) {
		throw new Error(`Branch not found: ${trimmed}`);
	}
	const result = await gitExec.runWrite(cwd, ["checkout", trimmed], {
		timeoutMs: WORKTREE_TIMEOUT_MS,
		scope: "common",
	});
	if (result.code !== 0) {
		const message = result.stderr.trim() || result.stdout.trim();
		throw new Error(message || `git checkout ${trimmed} failed with exit code ${String(result.code)}`);
	}
	return await gitBranches(cwd);
}

/** 创建游离 HEAD worktree 的结果。 */
export interface CreatedWorktree {
	/** 经 `realpath` 规范化后的 worktree 目录绝对路径 */
	path: string;
	/** 初始分支标注（`--detach` 为 `(detached)`） */
	branch: string;
	/** 切出时的基准 ref */
	baseRef: string;
	/** 切出时的基准 commit SHA */
	baseCommit: string;
}

/**
 * 基于 `baseRef` 延迟新建一条游离 HEAD worktree（`git worktree add --detach`）。
 *
 * 采用 `--detach` 不会额外产生临时分支垃圾，也允许主目录正检出 `main` 时从 `main` 起隔离区；
 * 同时把 `baseRef` 与 `baseCommit` 返回给调用方落盘保存。
 */
export async function gitCreateWorktree(options: {
	projectPath: string;
	worktreeDir: string;
	baseRef?: string;
	isPathTaken?: (candidate: string) => boolean;
}): Promise<CreatedWorktree> {
	const { projectPath, worktreeDir } = options;
	if (!(await isGitRepository(projectPath))) {
		throw new Error("Project is not a Git repository");
	}
	let baseRef = options.baseRef?.trim() ?? "";
	if (baseRef.length === 0) {
		const headSym = await gitExec.runRead(projectPath, ["symbolic-ref", "--quiet", "--short", "HEAD"], {
			timeoutMs: GIT_TIMEOUT_MS,
		});
		baseRef = headSym.code === 0 && headSym.stdout.trim().length > 0 ? headSym.stdout.trim() : "HEAD";
	}
	const commitResult = await gitExec.runRead(projectPath, ["rev-parse", "--verify", `${baseRef}^{commit}`], {
		timeoutMs: GIT_TIMEOUT_MS,
	});
	const baseCommit = commitResult.stdout.trim();
	if (commitResult.code !== 0 || baseCommit.length === 0) {
		const message = commitResult.stderr.trim();
		throw new Error(message || `Cannot resolve commit for ${baseRef}`);
	}
	const targetPath = await allocateWorktreePath(worktreeDir, projectPath, baseRef, options.isPathTaken);
	await mkdir(dirname(targetPath), { recursive: true });
	const addResult = await gitExec.runWrite(
		projectPath,
		["worktree", "add", "--detach", targetPath, baseRef],
		{
			timeoutMs: WORKTREE_TIMEOUT_MS,
			scope: "common",
		},
	);
	if (addResult.code !== 0) {
		await rm(targetPath, { recursive: true, force: true }).catch(() => undefined);
		const message = addResult.stderr.trim() || addResult.stdout.trim();
		throw new Error(message || `git worktree add failed with exit code ${String(addResult.code)}`);
	}
	const canonicalPath = (await realpath(targetPath).catch(() => undefined)) ?? targetPath;
	return {
		path: canonicalPath,
		branch: "(detached)",
		baseRef,
		baseCommit,
	};
}

/**
 * 安全移除一条 Git worktree，并在存在 `deleteBranch` 时联动删掉自动建出来的分支。
 *
 * 未传 `force` 且目录有未提交改动、或分支有未合入提交时抛出 `WorktreeDirtyError`，由上层引导确认。
 */
export async function gitRemoveWorktree(options: {
	path: string;
	projectPath?: string;
	force?: boolean;
	deleteBranch?: string;
}): Promise<{ removedBranch?: string }> {
	const force = options.force === true;
	const dirInfo = await stat(options.path).catch(() => undefined);
	const repoCwd =
		options.projectPath ??
		(dirInfo?.isDirectory() === true ? await gitMainWorktreeRoot(options.path) : undefined);

	if (dirInfo?.isDirectory() === true) {
		if (!force && (await isGitRepository(options.path))) {
			const statusResult = await gitExec.runRead(options.path, ["status", "--porcelain=v1", "-z"], {
				timeoutMs: GIT_TIMEOUT_MS,
			});
			const dirtyCount = statusResult.code === 0 ? countPorcelainV1Z(statusResult.stdout) : 0;
			if (dirtyCount > 0) {
				throw new WorktreeDirtyError(`Worktree has ${String(dirtyCount)} uncommitted change(s)`);
			}
		}
		if (repoCwd !== undefined && (await isGitRepository(repoCwd))) {
			const args = force
				? ["worktree", "remove", "--force", options.path]
				: ["worktree", "remove", options.path];
			const removeResult = await gitExec.runWrite(repoCwd, args, {
				timeoutMs: WORKTREE_TIMEOUT_MS,
				scope: "common",
			});
			if (removeResult.code !== 0) {
				const message = removeResult.stderr.trim() || removeResult.stdout.trim();
				if (!force && /modified or untracked files/i.test(message)) {
					throw new WorktreeDirtyError(message);
				}
				throw new Error(message || `git worktree remove failed with exit code ${String(removeResult.code)}`);
			}
			await gitExec
				.runWrite(repoCwd, ["worktree", "prune"], { timeoutMs: GIT_TIMEOUT_MS, scope: "common" })
				.catch(() => undefined);
		}
	} else if (repoCwd !== undefined && (await isGitRepository(repoCwd))) {
		await gitExec
			.runWrite(repoCwd, ["worktree", "prune"], { timeoutMs: GIT_TIMEOUT_MS, scope: "common" })
			.catch(() => undefined);
	}

	let removedBranch: string | undefined;
	const branchToDelete = options.deleteBranch?.trim();
	if (
		branchToDelete !== undefined &&
		branchToDelete.length > 0 &&
		branchToDelete !== "(detached)" &&
		repoCwd !== undefined &&
		(await isGitRepository(repoCwd))
	) {
		const verify = await gitExec.runRead(
			repoCwd,
			["show-ref", "--verify", "--quiet", `refs/heads/${branchToDelete}`],
			{ timeoutMs: GIT_TIMEOUT_MS },
		);
		if (verify.code === 0) {
			const branchResult = await gitExec.runWrite(repoCwd, ["branch", force ? "-D" : "-d", branchToDelete], {
				timeoutMs: GIT_TIMEOUT_MS,
				scope: "common",
			});
			if (branchResult.code !== 0) {
				const message = branchResult.stderr.trim() || branchResult.stdout.trim();
				if (!force && /not fully merged/i.test(message)) {
					throw new WorktreeDirtyError(message);
				}
				throw new Error(message || `git branch delete failed: ${branchToDelete}`);
			}
			removedBranch = branchToDelete;
		}
	}
	return removedBranch === undefined ? {} : { removedBranch };
}
