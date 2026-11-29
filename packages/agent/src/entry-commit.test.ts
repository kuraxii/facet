import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import {
	collectCommittedEntries,
	createPendingEntrySeqTracker,
	resetPendingEntrySeqTracker,
	trackStartedMessage,
} from "./entry-commit.ts";

function messageEntry(id: string, parentId: string | null, message: Record<string, unknown>): SessionEntry {
	return {
		type: "message",
		id,
		parentId,
		timestamp: "2026-11-27T00:00:00Z",
		message,
	} as unknown as SessionEntry;
}

function assistantPayload(text: string, timestamp: number): Record<string, unknown> {
	return {
		role: "assistant",
		content: [{ type: "text", text }],
		provider: "p",
		model: "m",
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp,
	};
}

describe("collectCommittedEntries", () => {
	it("即使 message_start 与落盘对象不是同一引用也能按角色队列回填 messageSeq", () => {
		const userStart = { role: "user", content: "hi", timestamp: 1 };
		const assistantStart = assistantPayload("", 2);
		const oldEntry = messageEntry("e1", null, { role: "user", content: "old", timestamp: 0 });
		const newUser = messageEntry("e2", "e1", { ...userStart });
		const usage = {
			type: "usage",
			id: "e3",
			parentId: "e2",
			timestamp: "2026-11-27T00:00:01Z",
			kind: "turn",
			provider: "p",
			model: "m",
			usage: {},
		} as unknown as SessionEntry;
		const newAssistant = messageEntry("e4", "e3", assistantPayload("done", 2));

		const tracker = createPendingEntrySeqTracker();
		trackStartedMessage(tracker, userStart, 1);
		trackStartedMessage(tracker, assistantStart, 2);

		const result = collectCommittedEntries([oldEntry, newUser, usage, newAssistant], "e1", tracker);
		expect(
			result.items.map((item) => ({ id: item.entry.id, kind: item.entry.kind, seq: item.messageSeq })),
		).toEqual([
			{ id: "e2", kind: "message", seq: 1 },
			{ id: "e3", kind: "usage", seq: undefined },
			{ id: "e4", kind: "message", seq: 2 },
		]);
		expect(result.unmatched).toEqual([]);
		expect(tracker.byRole.size).toBe(0);
	});

	it("支持流式期间插入 custom_message 与乱序 toolResult 的精确匹配", () => {
		const tracker = createPendingEntrySeqTracker();
		trackStartedMessage(tracker, assistantPayload("", 1), 10);
		trackStartedMessage(tracker, { role: "custom", customType: "notice", content: "x" }, 11);
		trackStartedMessage(tracker, { role: "toolResult", toolCallId: "call-a", toolName: "read" }, 12);
		trackStartedMessage(tracker, { role: "toolResult", toolCallId: "call-b", toolName: "grep" }, 13);

		const customEntry = {
			type: "custom_message",
			id: "e2",
			parentId: "e1",
			timestamp: "2026-11-27T00:00:01Z",
			customType: "notice",
			content: "x",
			display: true,
		} as unknown as SessionEntry;
		const assistantEntry = messageEntry("e3", "e2", assistantPayload("final", 1));
		const toolBEntry = messageEntry("e4", "e3", {
			role: "toolResult",
			toolCallId: "call-b",
			toolName: "grep",
			content: [],
			isError: false,
			timestamp: 2,
		});
		const toolAEntry = messageEntry("e5", "e4", {
			role: "toolResult",
			toolCallId: "call-a",
			toolName: "read",
			content: [],
			isError: false,
			timestamp: 3,
		});

		const result = collectCommittedEntries(
			[customEntry, assistantEntry, toolBEntry, toolAEntry],
			null,
			tracker,
		);
		expect(result.items.map((item) => ({ id: item.entry.id, seq: item.messageSeq }))).toEqual([
			{ id: "e2", seq: 11 },
			{ id: "e3", seq: 10 },
			{ id: "e4", seq: 13 },
			{ id: "e5", seq: 12 },
		]);
		expect(result.unmatched).toEqual([]);
		expect(tracker.toolResults.size).toBe(0);
		expect(tracker.byRole.size).toBe(0);
	});

	it("无法匹配的消息条目会进入 unmatched 列表，非消息条目不计入", () => {
		const tracker = createPendingEntrySeqTracker();
		const orphanAssistant = messageEntry("e1", null, assistantPayload("orphan", 1));
		const orphanTool = messageEntry("e2", "e1", {
			role: "toolResult",
			toolCallId: "call-missing",
			toolName: "bash",
			content: [],
			isError: false,
			timestamp: 2,
		});
		const orphanCustom = {
			type: "custom_message",
			id: "e3",
			parentId: "e2",
			timestamp: "2026-11-27T00:00:02Z",
			customType: "note",
			content: "c",
			display: true,
		} as unknown as SessionEntry;
		const sessionInfo = {
			type: "session_info",
			id: "e4",
			parentId: "e3",
			timestamp: "2026-11-27T00:00:03Z",
			name: "title",
		} as unknown as SessionEntry;

		const result = collectCommittedEntries(
			[orphanAssistant, orphanTool, orphanCustom, sessionInfo],
			null,
			tracker,
		);
		expect(result.items.map((item) => item.messageSeq)).toEqual([undefined, undefined, undefined, undefined]);
		expect(result.unmatched).toEqual([
			{ entryId: "e1", entryType: "message", role: "assistant" },
			{ entryId: "e2", entryType: "message", role: "toolResult", toolCallId: "call-missing" },
			{ entryId: "e3", entryType: "custom_message", role: "custom" },
		]);

		trackStartedMessage(tracker, assistantPayload("", 4), 99);
		resetPendingEntrySeqTracker(tracker);
		expect(tracker.byRole.size).toBe(0);
	});

	it("找不到边界时不重复吐出历史条目", () => {
		const e1 = messageEntry("e1", null, { role: "user", content: "old", timestamp: 0 });
		expect(collectCommittedEntries([e1], "missing", createPendingEntrySeqTracker())).toEqual({
			items: [],
			unmatched: [],
		});
	});
});
