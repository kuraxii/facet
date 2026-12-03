/**
 * 工作树的改动状态与最近提交。
 *
 * 变更侧栏只看 git：工作树相对 HEAD 的差异，已暂存与未暂存合并成一份。这里的结构是主机
 * 算出来之后直接给界面用的，字段尽量与界面展示一一对应，界面不再自己推断状态。
 */

/** 一个文件相对基准的改动状态。 */
export type GitFileStatus = "added" | "modified" | "deleted" | "renamed" | "untracked" | "conflicted";

/** 变更页的比较基准：`uncommitted` 为工作树相对 HEAD；`branch` 为工作树相对 origin 主分支合并基。 */
export type GitDiffScope = "uncommitted" | "branch";

/** 一个文件在改动清单里的样子。 */
export interface GitFileChange {
	/** 相对项目根的路径，斜杠分隔 */
	path: string;
	/** 改动状态 */
	status: GitFileStatus;
	/** 重命名或复制前的路径，其余状态为空 */
	oldPath?: string;
	/** 是否已在暂存区有改动；缺省表示未区分 */
	staged?: boolean;
	/** 新增行数，二进制文件为 0 */
	added: number;
	/** 删除行数，二进制文件为 0 */
	removed: number;
	/** 是否是二进制文件，补丁不展开 */
	binary: boolean;
}

/** 一次提交相对第一父提交的改动规模。 */
export interface GitCommitStats {
	/** 改动的文件数 */
	filesChanged: number;
	/** 新增行数 */
	insertions: number;
	/** 删除行数 */
	deletions: number;
}

/** 一个装饰引用挂在提交上的样子。 */
export type GitRefKind = "head" | "branch" | "remote" | "tag";

/**
 * 一个指向提交的引用（`git log --decorate` 拆出来的那一层）。
 *
 * 图谱只负责把它们画成胶囊，不关心背后的 ref 命名空间。
 */
export interface GitRef {
	/** 短名字：`main`、`origin/main`、`v0.2.2`、`HEAD` */
	name: string;
	/** 引用种类，决定胶囊的颜色与图标 */
	kind: GitRefKind;
}

/** 最近的一条提交。 */
export interface GitCommit {
	/** 完整提交哈希 */
	sha: string;
	/** 短哈希，列表里显示 */
	shortSha: string;
	/**
	 * 父提交的完整哈希，合并提交有多个。
	 *
	 * 图谱靠它画分叉与合并；主机侧从 `git log --format=%P` 读，缺省时按没有父提交处理。
	 */
	parents?: readonly string[];
	/** 挂在这条提交上的引用（HEAD / 分支 / 远端分支 / Tag） */
	refs?: readonly GitRef[];
	/** 提交说明的第一行 */
	subject: string;
	/** 说明里第一行之后的内容，段落之间保留空行；没有正文时为空串 */
	body: string;
	/** 作者名 */
	authorName: string;
	/** 作者邮箱 */
	authorEmail: string;
	/** 作者时间，ISO 8601 */
	authorDate: string;
	/** 改动规模；合并提交自身没有差异，此时为空 */
	stats?: GitCommitStats;
}

/** 提交清单。 */
export interface GitCommits {
	/** 项目根是不是一个 git 仓库 */
	isRepo: boolean;
	/** 从新到旧排列的提交 */
	commits: readonly GitCommit[];
	/** 远端仓库在浏览器里的地址（`https://host/owner/repo`，不带 `.git`），用来打开提交页；没有远端时为空 */
	webUrl?: string;
	/** 后面还有更旧的提交：分页请求给的条数被截断时为真，缺省表示已经到底 */
	hasMore?: boolean;
}

/** 某一次提交相对第一父提交的改动。 */
export interface GitCommitDetail {
	/** 提交自身的信息 */
	commit: GitCommit;
	/** 这次提交改动的文件，按路径排序 */
	files: readonly GitFileChange[];
}

/** 工作树的整体状态。 */
export interface GitStatus {
	/** 项目根是不是一个 git 仓库；不是时下面的字段都没有意义 */
	isRepo: boolean;
	/** 本次状态使用的比较基准；缺省按 `uncommitted` 处理 */
	scope?: GitDiffScope;
	/** 当前分支名；游离 HEAD 时是 `(detached)` */
	branch?: string;
	/** 上游分支与领先落后多少提交 */
	upstream?: {
		/** 上游分支名，例如 origin/dev */
		name: string;
		/** 本地领先的提交数 */
		ahead: number;
		/** 本地落后的提交数 */
		behind: number;
	};
	/** origin 主分支基准（存在对应远端分支且与 HEAD 有共同祖先时提供） */
	originBase?: {
		/** 主分支名，例如 main */
		branch: string;
		/** 远端分支引用，例如 origin/main */
		ref: string;
	};
	/** 当前仓库是否已有 HEAD 提交（首次提交前为 false，不能 amend） */
	hasHead?: boolean;
	/** 工作区当前是否存在未提交改动（切换到分支对比视图时也保留事实） */
	hasUncommitted?: boolean;
	/** 工作区当前未提交改动的汇总规模（供 Commit 弹窗展示待提交文件数与行统计） */
	uncommittedSummary?: {
		/** 未提交文件总数 */
		files: number;
		/** 已暂存文件数 */
		stagedFiles: number;
		/** 新增行数 */
		added: number;
		/** 删除行数 */
		removed: number;
	};
	/** 改动清单，按路径排序 */
	files: readonly GitFileChange[];
	/**
	 * 改动条数超过主机侧的上限，只给了前一批。
	 *
	 * 出现这个标记时增删行数与未跟踪文件的统计都是缺省的 0：那一轮探测在到上限时就停了，
	 * 没有再去跑 `diff --numstat` 与逐文件读行数。缺省表示没有截断。
	 */
	truncated?: boolean;
}

/** 单个文件的补丁。 */
export interface GitDiff {
	/** unified diff 文本；二进制文件为空串 */
	patch: string;
	/** 输出超过主机上限被截断 */
	truncated: boolean;
	/** 二进制文件不产生补丁 */
	binary: boolean;
}

/** 一条本地分支的展示信息。 */
export interface GitBranchInfo {
	/** 短分支名，如 `main`、`feat/acp` */
	name: string;
	/** 目标仓库主工作区当前是否正检出在这条分支上 */
	current: boolean;
	/** 若该分支已被某个 worktree 检出，为对应目录路径 */
	checkedOutAt?: string;
}

/** 指定目录的 Git 分支清单与工作树脏态摘要。 */
export interface GitBranchesResult {
	/** 是否为 Git 仓库 */
	isRepo: boolean;
	/** 当前分支名；游离 HEAD 时为 `(detached)` */
	currentBranch?: string;
	/** 当前是否处于游离 HEAD */
	detached: boolean;
	/** 当前工作树是否有未提交改动（含未跟踪文件） */
	isDirty: boolean;
	/** 未提交改动条目数 */
	dirtyCount: number;
	/** 本地分支列表（当前分支优先，其余按字母序） */
	branches: readonly GitBranchInfo[];
}
