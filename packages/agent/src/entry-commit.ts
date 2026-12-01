/**
 * 会话条目转协议结构，以及从分支尾部增量抽取新落盘条目。
 */
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { Entry, EntryKind } from "@facet/protocol";
import { toMessage } from "./convert.ts";
import { attachTurnContextToEntry, readTurnContextByEntryId } from "./pi-turn-context.ts";

/** 一条新落盘条目及其对应的流式消息序号（若来源于流式消息）。 */
export interface CommittedEntryItem {
	/** 写盘后的协议条目 */
	readonly entry: Entry;
	/** 对应的 `message_start` 顺序号 */
	readonly messageSeq?: number;
}

/** 未能匹配到已开始流式消息序号的落盘条目摘要，用于诊断日志。 */
export interface UnmatchedCommittedEntry {
	/** 持久化条目 ID */
	readonly entryId: string;
	/** 原始持久化条目类型（`message` 或 `custom_message`） */
	readonly entryType: "message" | "custom_message";
	/** 消息角色（若存在） */
	readonly role?: string;
	/** 工具调用 ID（`toolResult` 场景若存在） */
	readonly toolCallId?: string;
}

/** 增量抽取新落盘条目的结果。 */
export interface CollectCommittedEntriesResult {
	/** 按分支顺序产生的已落盘条目及匹配的 `messageSeq` */
	readonly items: CommittedEntryItem[];
	/** 本次未能匹配到 `messageSeq` 的消息类条目，供宿主输出告警日志 */
	readonly unmatched: UnmatchedCommittedEntry[];
}

/**
 * 尚未落盘认领的流式消息序号追踪表。
 *
 * 上游 `pi-agent-core` 在 `message_start` 可能发出浅拷贝对象（例如 assistant 消息的
 * `{ ...partialMessage }`），而落盘写入的是 `message_end` 的最终对象，因此不能依赖 JS
 * 对象引用相等做 `WeakMap` 键。改为按稳定语义键（`toolResult` 用 `toolCallId`）和按角色
 * 分桶的 FIFO 队列追踪，同时把 `custom_message` 一并纳入同一套机制。
 */
export interface PendingEntrySeqTracker {
	/** 按消息角色分桶的 FIFO 序号队列（`assistant`、`user`、`custom` 等） */
	readonly byRole: Map<string, number[]>;
	/** `toolResult` 按 `toolCallId` 精确索引的序号映射 */
	readonly toolResults: Map<string, number>;
	/** 缺少 `toolCallId` 的 `toolResult` 兜底 FIFO 队列 */
	readonly fallbackToolResults: number[];
}

/** 创建空的流式消息序号追踪表。 */
export function createPendingEntrySeqTracker(): PendingEntrySeqTracker {
	return {
		byRole: new Map(),
		toolResults: new Map(),
		fallbackToolResults: [],
	};
}

/** 清空所有待认领的流式消息序号（分支切换或回退时调用）。 */
export function resetPendingEntrySeqTracker(tracker: PendingEntrySeqTracker): void {
	tracker.byRole.clear();
	tracker.toolResults.clear();
	tracker.fallbackToolResults.length = 0;
}

function readMessageRole(message: unknown): string | undefined {
	if (typeof message !== "object" || message === null) {
		return undefined;
	}
	const role = (message as { role?: unknown }).role;
	return typeof role === "string" && role.length > 0 ? role : undefined;
}

function readToolCallId(message: unknown): string | undefined {
	if (typeof message !== "object" || message === null) {
		return undefined;
	}
	const toolCallId = (message as { toolCallId?: unknown }).toolCallId;
	return typeof toolCallId === "string" && toolCallId.length > 0 ? toolCallId : undefined;
}

function pushRoleSeq(byRole: Map<string, number[]>, role: string, seq: number): void {
	const queue = byRole.get(role);
	if (queue !== undefined) {
		queue.push(seq);
		return;
	}
	byRole.set(role, [seq]);
}

/** 在 `message_start` 阶段登记流式消息的顺序号，等待落盘后按语义认领。 */
export function trackStartedMessage(
	tracker: PendingEntrySeqTracker,
	message: unknown,
	messageSeq: number,
): void {
	const role = readMessageRole(message);
	if (role === undefined) {
		return;
	}
	if (role === "toolResult") {
		const toolCallId = readToolCallId(message);
		if (toolCallId !== undefined) {
			tracker.toolResults.set(toolCallId, messageSeq);
		} else {
			tracker.fallbackToolResults.push(messageSeq);
		}
		return;
	}
	pushRoleSeq(tracker.byRole, role, messageSeq);
}

function consumeStartedMessageSeq(
	tracker: PendingEntrySeqTracker,
	role: string | undefined,
	toolCallId: string | undefined,
): number | undefined {
	if (role === undefined) {
		return undefined;
	}
	if (role === "toolResult") {
		if (toolCallId !== undefined) {
			const seq = tracker.toolResults.get(toolCallId);
			if (seq !== undefined) {
				tracker.toolResults.delete(toolCallId);
				return seq;
			}
			return undefined;
		}
		return tracker.fallbackToolResults.shift();
	}
	const queue = tracker.byRole.get(role);
	if (queue === undefined || queue.length === 0) {
		return undefined;
	}
	const seq = queue.shift();
	if (queue.length === 0) {
		tracker.byRole.delete(role);
	}
	return seq;
}

/** 把持久化条目转成对外条目，只保留界面需要的字段。 */
export function toEntry(entry: SessionEntry): Entry {
	const base: Entry = {
		id: entry.id,
		parentId: entry.parentId,
		kind: entry.type as EntryKind,
		timestamp: entry.timestamp,
	};
	switch (entry.type) {
		case "message":
			return { ...base, message: toMessage(entry.message) };
		case "compaction":
		case "branch_summary":
			return { ...base, summary: entry.summary };
		case "session_info":
			return { ...base, name: entry.name };
		default:
			return base;
	}
}

/**
 * 从当前活动分支中截取 `afterLeafId` 之后新写入的条目，并与先前记录的流式消息匹配。
 *
 * `pi-coding-agent` 的 `message_end` 监听先于 `SessionManager.appendMessage` 触发，但在同一次
 * 同步栈内立即写盘；因此在随后的微任务或下一节点按分支边界补齐配对，既不需要等整轮结束，
 * 也不依赖对象引用相等。
 */
export function collectCommittedEntries(
	branch: readonly SessionEntry[],
	afterLeafId: string | null,
	tracker: PendingEntrySeqTracker,
): CollectCommittedEntriesResult {
	let start = 0;
	if (afterLeafId !== null) {
		const index = branch.findIndex((entry) => entry.id === afterLeafId);
		if (index < 0) {
			return { items: [], unmatched: [] };
		}
		start = index + 1;
	}
	const contextByEntryId = readTurnContextByEntryId(branch);
	const items: CommittedEntryItem[] = [];
	const unmatched: UnmatchedCommittedEntry[] = [];
	for (const rawEntry of branch.slice(start)) {
		const entry = attachTurnContextToEntry(toEntry(rawEntry), contextByEntryId);
		let messageSeq: number | undefined;
		if (rawEntry.type === "message") {
			const role = readMessageRole(rawEntry.message);
			const toolCallId = role === "toolResult" ? readToolCallId(rawEntry.message) : undefined;
			messageSeq = consumeStartedMessageSeq(tracker, role, toolCallId);
			if (messageSeq === undefined) {
				unmatched.push({
					entryId: entry.id,
					entryType: "message",
					...(role === undefined ? {} : { role }),
					...(toolCallId === undefined ? {} : { toolCallId }),
				});
			}
		} else if (rawEntry.type === "custom_message") {
			messageSeq = consumeStartedMessageSeq(tracker, "custom", undefined);
			if (messageSeq === undefined) {
				unmatched.push({
					entryId: entry.id,
					entryType: "custom_message",
					role: "custom",
				});
			}
		}
		items.push(messageSeq === undefined ? { entry } : { entry, messageSeq });
	}
	return { items, unmatched };
}
