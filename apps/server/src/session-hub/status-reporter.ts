/**
 * 会话活动状态的推导与推送。
 *
 * 状态只由运行态推出来，不落盘、不缓存：`agent` 是唯一的真值来源，压缩中优先于运行中，
 * 其余按是否在忙分两档。推给清单前逐字段比对上一次的结果——流式期间事件很多，没变就不推。
 *
 * 单独成文件是因为它和登记表的寿命管理无关：登记表决定一行活多久，这里只回答「这一行现在
 * 是什么状态」。
 */
import type { SessionActivity, SessionStatus } from "@facet/protocol";
import { type HubAgent, type SessionState, sameStatus } from "./types.ts";

export class SessionStatusReporter {
	/** 状态迁移的通知口，没接时什么都不做。 */
	private readonly onStatusChanged: ((file: string, status: SessionStatus) => void) | undefined;

	constructor(onStatusChanged?: (file: string, status: SessionStatus) => void) {
		this.onStatusChanged = onStatusChanged;
	}

	/**
	 * 由运行态推活动状态。
	 *
	 * 压缩中优先于运行中；其余按 agent 是否在忙分两档。例外是首次冷打开的静默后台初始化：
	 * 只要没有待答扩展交互、维护动作或活跃轮次，侧栏仍上报 `idle`，避免查看历史会话时被
	 * 临时置顶成「运行中」再弹回原位。
	 */
	activityOf<A extends HubAgent>(row: SessionState<A>): SessionActivity {
		const agent = row.agent;
		if (agent === undefined) {
			return "idle";
		}
		if (agent.currentMaintenance?.kind === "compaction") {
			return "compacting";
		}
		if (!agent.isBusy) {
			return "idle";
		}
		if (
			row.initializing === true &&
			agent.pendingPromptCount === 0 &&
			agent.currentMaintenance === undefined &&
			agent.snapshot().phase === "idle"
		) {
			return "idle";
		}
		return "running";
	}

	/** 一行的完整状态，供推送与 `statusOf` 共用。 */
	statusOf<A extends HubAgent>(row: SessionState<A>): SessionStatus {
		return {
			activity: this.activityOf(row),
			turnOutcome: row.turnOutcome,
			pendingInput: row.agent?.pendingPromptCount ?? 0,
			seenAt: row.seenAt,
		};
	}

	/**
	 * 状态真的变了才通知外面，摘要没变就不推。
	 *
	 * 会话重新跑起来时先把上一次的收尾清掉：那一轮已经过去了，还留着会让侧栏一直显示
	 * 未读的完成或失败。
	 */
	note<A extends HubAgent>(row: SessionState<A>): void {
		if (row.file === undefined) {
			return;
		}
		if (this.activityOf(row) !== "idle" && row.turnOutcome !== undefined) {
			row.turnOutcome = undefined;
		}
		const status = this.statusOf(row);
		if (sameStatus(status, row.lastStatus)) {
			return;
		}
		row.lastStatus = status;
		this.onStatusChanged?.(row.file, status);
	}
}
