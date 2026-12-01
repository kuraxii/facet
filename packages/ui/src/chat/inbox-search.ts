/**
 * 侧栏搜索：把活跃卡片与收起区的单行摊平成一份可过滤的条目。
 *
 * 纯函数，脱离 React 就能断言；过滤维度是标题、项目名与主机名，项目芯片只在有匹配时才出现。
 */

import type { SessionKey, SidebarSettledItem, SidebarTaskCard, TaskAttentionState } from "./inbox-model.ts";
import type { SessionStatusBucket } from "./session-status.ts";

/** 跨主机全局搜索条目（同时覆盖活跃卡片与已归档会话）。 */
export interface InboxSearchEntry {
	/** 联合标识 */
	key: SessionKey;
	/** 所属主机端点 */
	endpoint: string;
	/** 会话文件路径 */
	file: string;
	/** 主机展示名 */
	hostLabel: string;
	/** 所属项目名（无项目时为空串） */
	projectName: string;
	/** 项目双字母徽标 */
	projectMonogram: string;
	/** 关联目录 */
	cwd?: string;
	/** 标题 */
	title: string;
	/** 关注状态（settled 条目固定为 idle） */
	attention: TaskAttentionState;
	/** 原版会话行状态分档（settled 条目固定为 done） */
	bucket: SessionStatusBucket;
	/** 是否已归档 */
	settled: boolean;
	/** 相对时间文案 */
	timeText: string;
	/** 排序时间戳 */
	updatedAt: number;
}

/** 提取出现在活跃或归档任务中的去重项目列表（供搜索浮窗过滤）。 */
export function collectInboxProjects(
	activeCards: readonly SidebarTaskCard[],
	settledItems: readonly SidebarSettledItem[],
): Array<{ projectName: string; projectMonogram: string }> {
	const seen = new Map<string, string>();
	for (const card of activeCards) {
		if (card.projectName.length > 0 && !seen.has(card.projectName)) {
			seen.set(card.projectName, card.projectMonogram);
		}
	}
	for (const item of settledItems) {
		if (item.projectName.length > 0 && !seen.has(item.projectName)) {
			seen.set(item.projectName, item.projectMonogram);
		}
	}
	return [...seen.entries()]
		.map(([projectName, projectMonogram]) => ({ projectName, projectMonogram }))
		.sort((a, b) => a.projectName.localeCompare(b.projectName));
}

export interface InboxSearchInput {
	/** 当前活跃卡片 */
	activeCards: readonly SidebarTaskCard[];
	/** 已归档列表 */
	settledItems: readonly SidebarSettledItem[];
	/** 关键词 */
	keyword: string;
	/** 指定项目名过滤（未传表示全部项目） */
	projectFilter?: string | undefined;
	/** 结果数量上限 */
	limit: number;
}

/** 按关键词与可选项目过滤全部主机下的活跃与已归档任务。 */
export function searchInboxEntries({
	activeCards,
	settledItems,
	keyword,
	projectFilter,
	limit,
}: InboxSearchInput): InboxSearchEntry[] {
	const query = keyword.trim().toLowerCase();
	const matches = (title: string, projectName: string, hostLabel: string): boolean => {
		if (projectFilter !== undefined && projectName !== projectFilter) {
			return false;
		}
		if (query.length === 0) {
			return true;
		}
		return (
			title.toLowerCase().includes(query) ||
			projectName.toLowerCase().includes(query) ||
			hostLabel.toLowerCase().includes(query)
		);
	};

	const results: InboxSearchEntry[] = [];
	for (const card of activeCards) {
		if (!matches(card.title, card.projectName, card.hostLabel)) {
			continue;
		}
		results.push({
			key: card.key,
			endpoint: card.endpoint,
			file: card.file,
			hostLabel: card.hostLabel,
			projectName: card.projectName,
			projectMonogram: card.projectMonogram,
			cwd: card.cwd,
			title: card.title,
			attention: card.attention,
			bucket: card.hostOnline ? card.bucket : "done",
			settled: false,
			timeText: card.timeText,
			updatedAt: card.updatedAt,
		});
		if (results.length >= limit) {
			return results;
		}
	}
	for (const item of settledItems) {
		if (!matches(item.title, item.projectName, item.hostLabel)) {
			continue;
		}
		results.push({
			key: item.key,
			endpoint: item.endpoint,
			file: item.file,
			hostLabel: item.hostLabel,
			projectName: item.projectName,
			projectMonogram: item.projectMonogram,
			cwd: item.cwd,
			title: item.title,
			attention: "idle",
			bucket: "done",
			settled: true,
			timeText: item.timeText,
			updatedAt: item.settledAt,
		});
		if (results.length >= limit) {
			return results;
		}
	}
	return results;
}
