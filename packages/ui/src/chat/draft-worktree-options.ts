/**
 * 引导页分支与 Git worktree 选择器的纯计算模型。
 *
 * 维护三种草稿意图（主目录本地分支 / 复用已有 worktree / 延迟新建游离 HEAD worktree），
 * 计算胶囊展示文案、已有 worktree 的会话与运行中计数，以及切换项目后的合法意图收敛。
 */
import type { GitBranchesResult, SessionListItem, WorktreeRecord } from "@facet/protocol";
import { baseName, samePath } from "./sidebar-model.ts";

/** 新建会话引导页当前选中的工作区隔离意图。 */
export type DraftWorktreeIntent =
	| { kind: "local" }
	| { kind: "new-worktree"; baseRef: string }
	| { kind: "existing-worktree"; worktreePath: string };

/** 下拉菜单里一条可选的已有 worktree 摘要。 */
export interface DraftWorktreeOption {
	/** 唯一标识 */
	id: string;
	/** Worktree 目录绝对路径 */
	path: string;
	/** 当前分支名（游离 HEAD 时为 `(detached)`） */
	branch: string;
	/** 切出时的基准 ref */
	baseRef: string;
	/** 是否由 facet 托管 */
	managed: boolean;
	/** 此刻正在该目录下运行的会话数（用于渲染并发活跃标记） */
	runningCount: number;
	/** 指向该目录的未归档会话总数 */
	sessionCount: number;
}

/** 格式化已有 worktree 在下拉行与胶囊中的展示名。 */
export function formatWorktreeShortLabel(
	worktree: Pick<WorktreeRecord, "path" | "branch" | "baseRef">,
): string {
	if (worktree.branch.length > 0 && worktree.branch !== "(detached)") {
		return worktree.branch;
	}
	const dirName = baseName(worktree.path);
	return worktree.baseRef.length > 0 && worktree.baseRef !== "HEAD"
		? `${dirName} · ${worktree.baseRef}`
		: dirName;
}

/**
 * 为某个主项目整理可复用的活跃 worktree 选项，附带每个目录下此刻的未归档与运行中会话数。
 */
export function deriveDraftWorktreeOptions(
	worktrees: readonly WorktreeRecord[],
	projectPath: string | undefined,
	sessions: readonly SessionListItem[] = [],
	runningPaths: ReadonlySet<string> = new Set(),
): DraftWorktreeOption[] {
	if (projectPath === undefined || projectPath.length === 0) {
		return [];
	}
	const sessionCounts = new Map<string, number>();
	const runningCounts = new Map<string, number>();
	for (const item of sessions) {
		if (item.tier.tier === "archived") {
			continue;
		}
		sessionCounts.set(item.summary.cwd, (sessionCounts.get(item.summary.cwd) ?? 0) + 1);
		if (item.status.activity !== "idle" || runningPaths.has(item.summary.path)) {
			runningCounts.set(item.summary.cwd, (runningCounts.get(item.summary.cwd) ?? 0) + 1);
		}
	}
	return worktrees
		.filter((wt) => samePath(wt.projectPath, projectPath))
		.map((wt) => ({
			id: wt.id,
			path: wt.path,
			branch: wt.branch,
			baseRef: wt.baseRef,
			managed: wt.managed,
			runningCount: runningCounts.get(wt.path) ?? 0,
			sessionCount: sessionCounts.get(wt.path) ?? 0,
		}));
}

/**
 * 当仓库分支或 worktree 清单刷新时，把既有草稿意图收敛到合法值。
 *
 * 选中的既有 worktree 被删除后退回 `local`；`new-worktree` 的基线分支不存在时退回当前分支或首分支。
 */
export function resolveEffectiveWorktreeIntent(
	intent: DraftWorktreeIntent,
	branches: GitBranchesResult | undefined,
	worktrees: readonly DraftWorktreeOption[],
): DraftWorktreeIntent {
	if (branches === undefined || !branches.isRepo) {
		return { kind: "local" };
	}
	if (intent.kind === "existing-worktree") {
		const found = worktrees.find((wt) => samePath(wt.path, intent.worktreePath));
		return found === undefined ? { kind: "local" } : intent;
	}
	if (intent.kind === "new-worktree") {
		const known = branches.branches.some((item) => item.name === intent.baseRef);
		if (known || branches.branches.length === 0) {
			return intent;
		}
		const fallback =
			(branches.currentBranch !== undefined && branches.currentBranch !== "(detached)"
				? branches.currentBranch
				: undefined) ?? branches.branches[0]?.name;
		return fallback === undefined ? { kind: "local" } : { kind: "new-worktree", baseRef: fallback };
	}
	return intent;
}

/**
 * 推导新会话发送时应落库的请求目标：
 * - `local` -> 直接用主项目 `projectCwd`；
 * - `existing-worktree` -> 直接用既有 `worktreePath`；
 * - `new-worktree` -> 用 `projectCwd` 并附带 `worktreeBaseRef` 让服务端延迟建目录。
 */
export function resolveSessionTargetFromIntent(
	projectCwd: string | undefined,
	intent: DraftWorktreeIntent,
): { cwd: string | undefined; worktreeBaseRef?: string } {
	if (projectCwd === undefined || projectCwd.length === 0) {
		return { cwd: undefined };
	}
	if (intent.kind === "existing-worktree") {
		return { cwd: intent.worktreePath };
	}
	if (intent.kind === "new-worktree") {
		return { cwd: projectCwd, worktreeBaseRef: intent.baseRef };
	}
	return { cwd: projectCwd };
}
