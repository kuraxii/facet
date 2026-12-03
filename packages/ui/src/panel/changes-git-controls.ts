/**
 * 右侧栏变更视图的工具栏与 Git 操作纯逻辑。
 *
 * 将「是否允许 Commit / Amend / Push / 切换分支对比」以及 Commit 弹窗内的文件数、行统计从组件
 * 渲染里拆出来，便于单测验证各类仓库状态（空库首次提交、无上游分支、只读连接、分支对比态）。
 */
import type { GitDiffScope, GitStatus } from "@facet/protocol";

/** 工具栏与弹窗支持的 Git 写操作种类。 */
export type GitWriteAction = "commit" | "amend" | "push";

/** 待提交变更的汇总尺度。 */
export interface CommitSummary {
	/** 当前所在分支名 */
	readonly branch: string;
	/** 未提交文件总数 */
	readonly files: number;
	/** 已暂存文件数 */
	readonly stagedFiles: number;
	/** 新增行数 */
	readonly added: number;
	/** 删除行数 */
	readonly removed: number;
}

/** 右侧栏顶栏控件的可操作状态。 */
export interface GitToolbarState {
	/** 是否处于有效的 Git 仓库中 */
	readonly isRepo: boolean;
	/** 是否允许切到「自 origin 主分支以来」的对比视图 */
	readonly canSwitchToBranch: boolean;
	/** 工作区当前是否存在未提交变更 */
	readonly hasUncommitted: boolean;
	/** 是否允许打开 Commit 弹窗 */
	readonly canCommit: boolean;
	/** 是否允许执行 Amend */
	readonly canAmend: boolean;
	/** 是否允许执行 Push */
	readonly canPush: boolean;
	/** 更多菜单（Commit / Amend）本身是否可展开 */
	readonly canOpenMenu: boolean;
	/** 待提交变更汇总 */
	readonly commitSummary: CommitSummary;
}

/** 结合仓库状态、权限和进行态计算工具栏动作开关。 */
export function resolveGitToolbarState(
	status: GitStatus | undefined,
	options: {
		/** 当前连接是否有写权限（viewer 为 false） */
		readonly canWrite: boolean;
		/** 正在执行的写入动作 */
		readonly busyAction: GitWriteAction | null;
	},
): GitToolbarState {
	const isRepo = status?.isRepo === true;
	const branch = status?.branch ?? "";
	const canSwitchToBranch = isRepo && status?.originBase !== undefined;
	const uncommittedFiles = status?.uncommittedSummary?.files;
	const hasUncommitted =
		status?.hasUncommitted ??
		(uncommittedFiles !== undefined
			? uncommittedFiles > 0
			: status?.scope !== "branch" && (status?.files.length ?? 0) > 0);

	const fallbackAdded =
		status?.scope === "branch" ? 0 : (status?.files.reduce((sum, f) => sum + f.added, 0) ?? 0);
	const fallbackRemoved =
		status?.scope === "branch" ? 0 : (status?.files.reduce((sum, f) => sum + f.removed, 0) ?? 0);
	const fallbackStaged =
		status?.scope === "branch" ? 0 : (status?.files.filter((f) => f.staged === true).length ?? 0);

	const commitSummary: CommitSummary = {
		branch,
		files: uncommittedFiles ?? (status?.scope === "branch" ? 0 : (status?.files.length ?? 0)),
		stagedFiles: status?.uncommittedSummary?.stagedFiles ?? fallbackStaged,
		added: status?.uncommittedSummary?.added ?? fallbackAdded,
		removed: status?.uncommittedSummary?.removed ?? fallbackRemoved,
	};

	const writableIdle = options.canWrite && options.busyAction === null && isRepo;
	const canCommit = writableIdle && hasUncommitted;
	const canAmend = writableIdle && hasUncommitted && status?.hasHead !== false;
	const hasRemoteTarget =
		status?.upstream !== undefined ? status.upstream.ahead > 0 : status?.hasHead !== false;
	const canPush = writableIdle && branch.length > 0 && branch !== "(detached)" && hasRemoteTarget;

	return {
		isRepo,
		canSwitchToBranch,
		hasUncommitted,
		canCommit,
		canAmend,
		canPush,
		canOpenMenu: writableIdle,
		commitSummary,
	};
}

/** 根据「包含未暂存变更」勾选态计算本次 Commit 实际覆盖的文件数与可提交性。 */
export function resolveCommitDialogStats(
	summary: CommitSummary,
	includeUnstaged: boolean,
): { readonly fileCount: number; readonly canSubmit: boolean } {
	const fileCount = includeUnstaged ? summary.files : summary.stagedFiles;
	return {
		fileCount,
		canSubmit: fileCount > 0,
	};
}

/** 当前差异视角受 origin 基准失效影响时的兜底归一。 */
export function resolveEffectiveScope(scope: GitDiffScope, status: GitStatus | undefined): GitDiffScope {
	if (scope === "branch" && status?.isRepo === true && status.originBase === undefined) {
		return "uncommitted";
	}
	return scope;
}
