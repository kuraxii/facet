/**
 * 会话通道的扇出。
 *
 * 每个会话行自己带一组通道（会话通道与会话通道各一条），每条通道有自己的定序日志与订阅者。
 * 这里只做通道这一层的事：建、定序、补发、退订与取序号。谁在订阅、持有者怎么算、句柄什么时候
 * 回收都归登记表——通道不该知道行的寿命。
 */
import type { Action, ActionFrame, Channel } from "@facet/protocol";
import { parseChannel } from "@facet/protocol";
import { EventLog, replayAndSubscribe } from "../event-log.ts";
import { ChannelNotFoundError } from "./errors.ts";
import type { ActionSink, ChannelState, HubAgent, SessionState } from "./types.ts";

/** 补发结果：订阅时刻的序号与缺口标记。 */
export interface ChannelSubscription {
	/** 订阅完成时的通道序号 */
	seq: number;
	/** 缺口标记，为真表示部分历史动作已不在缓冲内 */
	resync: boolean;
}

/** 通道框架：定序后的动作带上通道名与序号。 */
export function frameOf(channel: Channel, action: Action, seq: number): ActionFrame {
	return { type: "action", channel, action, serverSeq: seq, origin: undefined };
}

/** 取这条通道的状态，没有就按保留条数建一条。 */
export function ensureChannel<A extends HubAgent>(
	row: SessionState<A>,
	channel: Channel,
	replayLimit: number,
): ChannelState {
	const existing = row.channels.get(channel);
	if (existing) {
		return existing;
	}
	const created: ChannelState = { log: new EventLog<Action>(replayLimit), sinks: new Set() };
	row.channels.set(channel, created);
	return created;
}

/** 通道当前序号，通道还没建时为 0。 */
export function lastSeqOf<A extends HubAgent>(row: SessionState<A>, channel: Channel): number {
	return row.channels.get(channel)?.log.lastSeq ?? 0;
}

/** 向通道追加一条动作并推给所有订阅者。 */
export function publishAction<A extends HubAgent>(
	row: SessionState<A>,
	channel: Channel,
	action: Action,
	replayLimit: number,
): void {
	const target = ensureChannel(row, channel, replayLimit);
	const sequenced = target.log.append(action);
	const frame = frameOf(channel, sequenced.action, sequenced.seq);
	for (const sink of [...target.sinks]) {
		sink.send(frame);
	}
}

/**
 * 订阅通道。
 *
 * `since` 缺省时只订阅后续动作，历史由端点自己读快照与条目；给出 `since` 时先补发缓冲内的
 * 动作，缺口用 `resync` 标记。补发在返回前同步完成，不会与实时动作交错。
 */
export function subscribeChannel<A extends HubAgent>(
	row: SessionState<A>,
	channel: Channel,
	since: number | undefined,
	sink: ActionSink,
	replayLimit: number,
): ChannelSubscription {
	const target = ensureChannel(row, channel, replayLimit);
	return replayAndSubscribe(
		target.log,
		target.sinks,
		sink,
		(item) => frameOf(channel, item.action, item.seq),
		since,
	);
}

/** 取消订阅；这条通道上没有这个 sink 时无副作用。 */
export function unsubscribeChannel<A extends HubAgent>(
	row: SessionState<A>,
	channel: Channel,
	sink: ActionSink,
): void {
	row.channels.get(channel)?.sinks.delete(sink);
}

/**
 * 解析成会话通道。
 *
 * 只有会话通道与会话通道由登记表持有，其余通道归各自的子系统，这里按未知通道拒绝。
 */
export function requireSessionChannel(channel: Channel): { kind: string; id: string } {
	const parsed = parseChannel(channel);
	if (!parsed || (parsed.kind !== "session" && parsed.kind !== "chat")) {
		throw new ChannelNotFoundError(channel);
	}
	return parsed;
}
