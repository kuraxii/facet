/**
 * 会话轻量大纲提取与双向窗口切片单测。
 */
import { describe, expect, it } from "vitest";
import {
	buildSessionOutline,
	OUTLINE_PROMPT_MAX_CHARS,
	OUTLINE_REPLY_MAX_CHARS,
	sliceEntriesWindow,
	sliceNewerEntries,
} from "./session-outline.ts";

describe("buildSessionOutline", () => {
	it("按用户消息分轮，提取首条助手回复摘要与时间戳并跳过非消息条目", () => {
		const turns = buildSessionOutline([
			{ id: "m0", type: "thinking_level_change" },
			{
				id: "u1",
				type: "message",
				timestamp: "2026-12-28T03:45:00.000Z",
				message: { role: "user", content: [{ type: "text", text: "第一轮   提问" }] },
			},
			{
				id: "a1",
				type: "message",
				message: { role: "assistant", content: [{ type: "text", text: "   " }] },
			},
			{
				id: "a2",
				kind: "message",
				message: { role: "assistant", content: [{ type: "text", text: "助手回复一" }] },
			},
			{
				id: "a3",
				kind: "message",
				message: { role: "assistant", content: [{ type: "text", text: "后续补充不覆盖" }] },
			},
			{
				id: "u2",
				kind: "message",
				timestamp: 1798439160000,
				message: { role: "user", content: "第二轮字符串消息" },
			},
		]);
		expect(turns).toEqual([
			{
				entryId: "u1",
				index: 1,
				prompt: "第一轮 提问",
				reply: "助手回复一",
				timestamp: Date.parse("2026-12-28T03:45:00.000Z"),
			},
			{
				entryId: "u2",
				index: 2,
				prompt: "第二轮字符串消息",
				timestamp: 1798439160000,
			},
		]);
	});

	it("对超长提问与回复按上限截断", () => {
		const turns = buildSessionOutline([
			{
				id: "u1",
				kind: "message",
				message: { role: "user", content: "a".repeat(OUTLINE_PROMPT_MAX_CHARS + 10) },
			},
			{
				id: "a1",
				kind: "message",
				message: { role: "assistant", content: "b".repeat(OUTLINE_REPLY_MAX_CHARS + 10) },
			},
		]);
		expect(turns[0]?.prompt.length).toBe(OUTLINE_PROMPT_MAX_CHARS + 1);
		expect(turns[0]?.prompt.endsWith("…")).toBe(true);
		expect(turns[0]?.reply?.length).toBe(OUTLINE_REPLY_MAX_CHARS + 1);
		expect(turns[0]?.reply?.endsWith("…")).toBe(true);
	});
});

describe("sliceEntriesWindow", () => {
	const entries = Array.from({ length: 10 }, (_, index) => ({ id: `e${index}` }));

	it("按锚点前后切片并返回双向游标", () => {
		const result = sliceEntriesWindow(entries, "e5", 2, 2);
		expect(result.missing).toBe(false);
		expect(result.window.map((item) => item.id)).toEqual(["e3", "e4", "e5", "e6", "e7"]);
		expect(result.olderCursor).toBe("e3");
		expect(result.newerCursor).toBe("e7");
	});

	it("到达头尾边界时对应游标为空", () => {
		const head = sliceEntriesWindow(entries, "e0", 5, 2);
		expect(head.window.map((item) => item.id)).toEqual(["e0", "e1", "e2"]);
		expect(head.olderCursor).toBeUndefined();
		expect(head.newerCursor).toBe("e2");

		const tail = sliceEntriesWindow(entries, "e9", 2, 5);
		expect(tail.window.map((item) => item.id)).toEqual(["e7", "e8", "e9"]);
		expect(tail.olderCursor).toBe("e7");
		expect(tail.newerCursor).toBeUndefined();
	});

	it("锚点不存在时返回 missing", () => {
		expect(sliceEntriesWindow(entries, "missing", 2, 2).missing).toBe(true);
	});
});

describe("sliceNewerEntries", () => {
	const entries = Array.from({ length: 6 }, (_, index) => ({ id: `e${index}` }));

	it("从游标之后向更新方向截取并在到末尾时清空 nextCursor", () => {
		const first = sliceNewerEntries(entries, "e1", 2);
		expect(first.missing).toBe(false);
		expect(first.window.map((item) => item.id)).toEqual(["e2", "e3"]);
		expect(first.nextCursor).toBe("e3");

		const second = sliceNewerEntries(entries, "e3", 5);
		expect(second.window.map((item) => item.id)).toEqual(["e4", "e5"]);
		expect(second.nextCursor).toBeUndefined();
	});

	it("游标不存在时返回 missing", () => {
		expect(sliceNewerEntries(entries, "missing", 2).missing).toBe(true);
	});
});
