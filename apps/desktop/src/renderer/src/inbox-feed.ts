/**
 * 侧栏清单通道的两件纯计算。
 *
 * 都从主机推下来的 `SessionListItem` 里取，不碰 React 与连接：调用方是
 * `useMultiHostInbox`，它只负责订阅与重绘。
 */
import type { ProjectRecord, SessionListItem, SessionSummary, WorktreeRecord } from "@facet/protocol";

/**
 * 侧栏关心的字段摘要。
 *
 * 订阅回调拿它和上一次比：一样就不重绘。所以凡是会改变侧栏呈现的字段都得列进来——漏一个
 * 就等于那条变化永远换不来一次重绘。流式文本（条目内容）刻意不在里面，它每帧都在变。
 */
export function feedSignatureOf(
	entries: readonly SessionListItem[],
	projects: readonly ProjectRecord[] = [],
	worktrees: readonly WorktreeRecord[] = [],
): string {
	const sessionSig = entries
		.map(({ summary, status, tier, pinned }) =>
			[
				summary.path,
				summary.modified,
				summary.name ?? "",
				summary.firstMessage,
				summary.cwd,
				summary.agentId ?? "",
				status.activity,
				status.pendingInput,
				status.seenAt,
				status.turnOutcome?.at ?? 0,
				status.turnOutcome?.outcome ?? "",
				tier.tier,
				tier.since ?? 0,
				// 置顶只改排序与图标，不动任何会话事实：不列进签名，这一条就永远不会重绘
				pinned ? "1" : "0",
			].join("\0"),
		)
		.join("\n");
	if (projects.length === 0 && worktrees.length === 0) {
		return sessionSig;
	}
	const projectSig = projects.map((project) => `${project.path}\0${project.name ?? ""}`).join("\n");
	const worktreeSig = worktrees
		.map((worktree) => `${worktree.path}\0${worktree.projectPath}\0${worktree.branch}`)
		.join("\n");
	return `${sessionSig}\n---\n${projectSig}\n---\n${worktreeSig}`;
}

/**
 * 离线快照只收活跃档。
 *
 * 快照的用途是「远端掉线时还能看见那几条没做完的任务」，而侧栏抓不到层次：断线之后它只
 * 会把快照里的每一条都当活跃卡片铺出来。收起与归档的会话因此不能进去，否则一次掉线就会
 * 把它们从收起区复活成活跃卡片。
 */
export function activeSummariesOf(entries: readonly SessionListItem[]): readonly SessionSummary[] {
	return entries.filter((entry) => entry.tier.tier === "active").map((entry) => entry.summary);
}
