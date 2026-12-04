/**
 * 顶栏 Overview 浮层的纯数据逻辑：工具排序与 Review 增删行统计派生。
 */
import type { GitStatus } from "@facet/protocol";
import type { WorkspaceTabItem } from "./workspace-tab-bar.tsx";

/** Overview 中 Review 条目的工作树变更统计。 */
export interface ReviewOverviewStats {
	/** 当前目录是否为有效的 Git 仓库 */
	readonly isRepo: boolean;
	/** 发生改动的文件数 */
	readonly files: number;
	/** 累计新增行数 */
	readonly added: number;
	/** 累计删除行数 */
	readonly removed: number;
}

/** 从工作树状态汇总 Review 行的新增与删除行统计；无状态数据时返回 `undefined`。 */
export function deriveReviewOverviewStats(status: GitStatus | undefined): ReviewOverviewStats | undefined {
	if (status === undefined) {
		return undefined;
	}
	let added = 0;
	let removed = 0;
	for (const file of status.files) {
		added += file.added;
		removed += file.removed;
	}
	return {
		isRepo: status.isRepo,
		files: status.files.length,
		added,
		removed,
	};
}

/** 是否应当在 Review 行旁边显示 `+N −M` 变更计数。 */
export function hasReviewDiffStats(stats: ReviewOverviewStats | undefined): boolean {
	return stats?.isRepo === true && (stats.added > 0 || stats.removed > 0 || stats.files > 0);
}

/**
 * 排列 Overview 中的工具条目：将 `changes`（Review）置于首位，其余条目保持原有相对顺序。
 */
export function orderOverviewItems(items: readonly WorkspaceTabItem[]): WorkspaceTabItem[] {
	const review = items.find((item) => item.id === "changes");
	if (review === undefined) {
		return [...items];
	}
	return [review, ...items.filter((item) => item.id !== "changes")];
}
