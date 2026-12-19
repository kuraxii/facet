/**
 * 自动化通道。
 *
 * 一个主机一条通道，所有端订阅同一条：任务定义或运行历史变化时推 `automation/changed`。
 * 只推「变了」这一件事，快照由端用 `listAutomations` / `listAutomationRuns` 自己取；序号与
 * 回放复用通道日志，断线重连按 since 补齐。
 */
import type { Action, ActionFrame, Channel, SubscribeResult } from "@facet/protocol";
import { EventLog, replayAndSubscribe } from "./event-log.ts";

/** 订阅者。id 是端标识，send 把一帧推给它。 */
export interface AutomationsSink {
	readonly id: string;
	send(frame: ActionFrame): void;
}

export class AutomationsChannel {
	private readonly log: EventLog<Action>;
	private readonly sinks = new Set<AutomationsSink>();

	/** replayLimit 是回放缓冲条数，断线期间的变化要落在缓冲内。 */
	constructor(replayLimit: number) {
		this.log = new EventLog(replayLimit);
	}

	/** 当前最新序号。 */
	get lastSeq(): number {
		return this.log.lastSeq;
	}

	/** 订阅并在返回前补发缓冲内的动作。 */
	subscribe(channel: Channel, since: number | undefined, sink: AutomationsSink): SubscribeResult {
		const { seq, resync } = replayAndSubscribe(
			this.log,
			this.sinks,
			sink,
			(item) => this.toFrame(channel, item.action, item.seq),
			since,
		);
		return { seq, resync };
	}

	/** 取消订阅。 */
	unsubscribe(sink: AutomationsSink): void {
		this.sinks.delete(sink);
	}

	/** 推一条「变了」，由端自己重取快照。 */
	publishChanged(channel: Channel): void {
		const sequenced = this.log.append({ type: "automation/changed" });
		const frame = this.toFrame(channel, sequenced.action, sequenced.seq);
		for (const sink of [...this.sinks]) {
			sink.send(frame);
		}
	}

	/** 摘掉全部订阅者，端点关闭时用；日志与序号留着，新端点按旧 since 续订仍然接得上。 */
	dropSubscribers(): void {
		this.sinks.clear();
	}

	private toFrame(channel: Channel, action: Action, seq: number): ActionFrame {
		return { type: "action", channel, action, serverSeq: seq, origin: undefined };
	}
}
