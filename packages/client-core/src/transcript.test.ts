import type { AssistantMessage, Entry, ToolResultMessage } from "@facet/protocol";
import { describe, expect, it } from "vitest";
import { historyMessageId } from "./message-id.ts";
import type { ToolCallView } from "./state.ts";
import { type ChatView, createChatView, type EntryView } from "./state.ts";
import { createTranscriptCache, toTranscript } from "./transcript.ts";

function assistant(
	content: AssistantMessage["content"],
	stopReason: AssistantMessage["stopReason"] = "stop",
): AssistantMessage {
	return {
		role: "assistant",
		content,
		provider: "p",
		model: "m",
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			reasoning: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason,
		timestamp: 1,
	};
}

function toolResult(callId: string, text: string, isError = false): ToolResultMessage {
	return {
		role: "toolResult",
		callId,
		toolName: "bash",
		content: [{ type: "text", text }],
		isError,
		timestamp: 2,
	};
}

/** 造一个对话视图。toolCalls 给出工具调用的当前状态，按调用 id 索引。 */
function viewWith(items: EntryView[], toolCalls: ChatView["toolCalls"] = {}) {
	return { ...createChatView("chat:/s1"), items, toolCalls };
}

function historyItem(entryId: string, message: EntryView["message"]): EntryView {
	return {
		id: historyMessageId(entryId),
		entry: {
			id: entryId,
			parentId: null,
			kind: "message",
			timestamp: "2026-11-08T00:00:00Z",
			...(message === undefined ? {} : { message }),
		},
		message,
		streaming: {},
		isStreaming: false,
	};
}

describe("toTranscript", () => {
	it("用户消息转成正文段", () => {
		const [item] = toTranscript(
			viewWith([
				historyItem("e1", { role: "user", content: [{ type: "text", text: "你好" }], timestamp: 1 }),
			]),
		);
		expect(item).toMatchObject({ kind: "message", role: "user", entryId: "e1" });
		expect(item?.parts).toEqual([{ kind: "text", partId: "text:0", text: "你好" }]);
	});

	it("历史里的工具结果并回上一条助手消息的工具段", () => {
		const items = toTranscript(
			viewWith([
				historyItem(
					"e1",
					assistant([
						{ type: "text", text: "我先看看" },
						{ type: "toolCall", id: "c1", name: "bash", arguments: { command: "ls" } },
						{ type: "text", text: "看完了" },
					]),
				),
				historyItem("e2", toolResult("c1", "a.txt")),
			]),
		);
		expect(items).toHaveLength(1);
		expect(items[0]?.parts).toEqual([
			{ kind: "text", partId: "text:0", text: "我先看看" },
			{
				kind: "toolCall",
				partId: "tool:c1",
				callId: "c1",
				name: "bash",
				input: { command: "ls" },
				status: "done",
				output: "a.txt",
				durationMs: undefined,
				details: undefined,
				images: [],
			},
			{ kind: "text", partId: "text:2", text: "看完了" },
		]);
	});

	it("工具结果里的图片单独取出来，文本照旧", () => {
		const items = toTranscript(
			viewWith([
				historyItem("u1", { role: "user", content: [{ type: "text", text: "截个图" }], timestamp: 1 }),
				historyItem(
					"a1",
					assistant([{ type: "toolCall", id: "c1", name: "codemode", arguments: {} }], "stop"),
				),
				historyItem("r1", {
					role: "toolResult",
					callId: "c1",
					toolName: "codemode",
					content: [
						{ type: "text", text: "画好了" },
						{ type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" },
					],
					isError: false,
					timestamp: 2,
				}),
			]),
		);
		const part = items.flatMap((item) => item.parts).find((candidate) => candidate.kind === "toolCall");
		expect(part).toMatchObject({
			output: "画好了",
			images: [{ data: "iVBORw0KGgo=", mimeType: "image/png" }],
		});
	});

	it("用户消息里的图片单独成段,顺序跟内容块一致", () => {
		const items = toTranscript(
			viewWith([
				historyItem("u1", {
					role: "user",
					content: [
						{ type: "text", text: "看这两张" },
						{ type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" },
						{ type: "image", data: "AAAAIGZ0", mimeType: "image/jpeg" },
					],
					timestamp: 1,
				}),
			]),
		);
		expect(items[0]?.parts).toEqual([
			{ kind: "text", partId: "text:0", text: "看这两张" },
			{ kind: "image", partId: "image:1", data: "iVBORw0KGgo=", mimeType: "image/png" },
			{ kind: "image", partId: "image:2", data: "AAAAIGZ0", mimeType: "image/jpeg" },
		]);
	});

	it("助手消息里的图片也照原位置成段", () => {
		const items = toTranscript(
			viewWith([
				historyItem(
					"a1",
					assistant([
						{ type: "text", text: "画好了" },
						{ type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" },
					]),
				),
			]),
		);
		expect(items[0]?.parts.map((part) => part.kind)).toEqual(["text", "image"]);
	});

	it("工具结果里的结构化信息透传到工具段", () => {
		const patch = "--- a/x.ts\n+++ b/x.ts\n@@\n-old\n+next";
		const items = toTranscript(
			viewWith([
				historyItem("e1", assistant([{ type: "toolCall", id: "c1", name: "edit", arguments: {} }])),
				historyItem("e2", { ...toolResult("c1", "改好了"), details: { patch } }),
			]),
		);
		const part = items[0]?.parts[0];
		expect(part?.kind === "toolCall" ? part.details : undefined).toEqual({ patch });
	});

	it("历史里的工具耗时带到工具段", () => {
		const items = toTranscript(
			viewWith([
				historyItem("e1", assistant([{ type: "toolCall", id: "c1", name: "bash", arguments: {} }])),
				historyItem("e2", { ...toolResult("c1", "完成"), durationMs: 1450 }),
			]),
		);
		const part = items[0]?.parts[0];
		expect(part?.kind === "toolCall" ? part.durationMs : undefined).toBe(1450);
	});

	it("失败的工具结果标成 failed", () => {
		const items = toTranscript(
			viewWith([
				historyItem("e1", assistant([{ type: "toolCall", id: "c1", name: "bash", arguments: {} }])),
				historyItem("e2", toolResult("c1", "拒绝执行", true)),
			]),
		);
		expect(items[0]?.parts[0]).toMatchObject({ status: "failed", output: "拒绝执行" });
	});

	it("被中止的助手消息带上终止原因", () => {
		const [item] = toTranscript(
			viewWith([historyItem("e1", assistant([{ type: "text", text: "说到一半" }], "aborted"))]),
		);
		expect(item).toMatchObject({ role: "assistant", stopReason: "aborted" });
		expect(item?.parts).toEqual([{ kind: "text", partId: "text:0", text: "说到一半" }]);
	});

	it("中止轮里没执行到的工具调用标成未执行", () => {
		const [item] = toTranscript(
			viewWith([
				historyItem(
					"e1",
					assistant(
						[
							{ type: "text", text: "先看看" },
							{ type: "toolCall", id: "c1", name: "bash", arguments: { command: "ls" } },
						],
						"aborted",
					),
				),
			]),
		);
		expect(item?.stopReason).toBe("aborted");
		expect(item?.parts).toEqual([
			{ kind: "text", partId: "text:0", text: "先看看" },
			{
				kind: "toolCall",
				partId: "tool:c1",
				callId: "c1",
				name: "bash",
				input: { command: "ls" },
				status: "skipped",
				output: undefined,
				durationMs: undefined,
				details: undefined,
				images: [],
			},
		]);
	});

	it("内容为空的中止消息不占一行", () => {
		const items = toTranscript(viewWith([historyItem("e1", assistant([], "aborted"))]));
		expect(items).toEqual([]);
	});

	it("定位字段直接用视图上的 entryId，与标识前缀无关", () => {
		const [promoted] = toTranscript(
			viewWith([
				{
					id: "e:e7",
					entry: {
						id: "e7",
						parentId: null,
						kind: "message",
						timestamp: "2026-11-08T00:00:00Z",
					},
					message: assistant([{ type: "text", text: "提升后的回复" }]),
					streaming: {},
					isStreaming: false,
				},
			]),
		);
		expect(promoted?.entryId).toBe("e7");
		const [live] = toTranscript(
			viewWith([
				{
					id: "m1",
					entry: undefined,
					message: assistant([], "pending"),
					streaming: {},
					isStreaming: true,
				},
			]),
		);
		expect(live?.entryId).toBeUndefined();
	});

	it("没有消息的条目留在视图里但不参与渲染", () => {
		const items = toTranscript(
			viewWith([
				{
					id: "e:e1",
					entry: { id: "e1", parentId: null, kind: "usage", timestamp: "2026-11-08T00:00:00Z" },
					message: undefined,
					streaming: {},
					isStreaming: false,
				},
				historyItem("e2", assistant([{ type: "text", text: "正文" }])),
			]),
		);
		expect(items.map((item) => item.id)).toEqual(["e:e2"]);
	});

	it("实时工具状态并入工具段", () => {
		const items = toTranscript(
			viewWith(
				[
					{
						id: "m1",
						entry: undefined,
						message: assistant([{ type: "toolCall", id: "c1", name: "bash", arguments: { command: "ls" } }]),
						streaming: {},
						isStreaming: false,
					},
				],
				{
					c1: {
						callId: "c1",
						toolName: "bash",
						input: { command: "ls" },
						output: undefined,
						isError: false,
						isRunning: true,
						durationMs: undefined,
					},
				},
			),
		);
		expect(items[0]?.parts[0]).toMatchObject({ kind: "toolCall", status: "running" });
	});

	it("没有对应消息的工具调用单独成项", () => {
		const items = toTranscript(
			viewWith([], {
				c9: {
					callId: "c9",
					toolName: "grep",
					input: {},
					output: undefined,
					isError: false,
					isRunning: true,
					durationMs: undefined,
				},
			}),
		);
		expect(items).toHaveLength(1);
		expect(items[0]).toMatchObject({
			kind: "tool",
			id: "tool:c9",
			parts: [{ kind: "toolCall", name: "grep" }],
		});
	});

	it("游离的工具结果不丢弃", () => {
		const items = toTranscript(viewWith([historyItem("e2", toolResult("c404", "找不到调用"))]));
		expect(items).toHaveLength(1);
		expect(items[0]?.parts[0]).toMatchObject({ callId: "c404", output: "找不到调用" });
	});

	it("失败的回合单独成项", () => {
		const failed = { ...assistant([], "error"), errorMessage: "上下文超限" };
		const [item] = toTranscript(viewWith([historyItem("e1", failed)]));
		expect(item).toMatchObject({ kind: "error", parts: [{ kind: "text", text: "上下文超限" }] });
	});

	it("流式期间用累积的增量补正文与思考", () => {
		const items = toTranscript(
			viewWith([
				{
					id: "m1",
					entry: undefined,
					message: assistant([], "pending"),
					streaming: {
						1: { kind: "thinking", text: "想一想" },
						0: { kind: "text", text: "先" },
					},
					isStreaming: true,
				},
			]),
		);
		expect(items[0]?.parts).toEqual([
			{ kind: "text", partId: "text:0", text: "先" },
			{ kind: "thinking", partId: "thinking:1", text: "想一想" },
		]);
		expect(items[0]?.isStreaming).toBe(true);
	});

	it("工具调用的参数增量不进正文", () => {
		const items = toTranscript(
			viewWith([
				{
					id: "m1",
					entry: undefined,
					message: assistant([], "pending"),
					streaming: {
						0: { kind: "text", text: "先看看" },
						// 工具参数还在流式输出，形如 {"command": "ls
						1: { kind: "toolCall", text: '{"command": "ls' },
					},
					isStreaming: true,
				},
			]),
		);
		expect(items[0]?.parts).toEqual([{ kind: "text", partId: "text:0", text: "先看看" }]);
	});

	it("压缩摘要作为分界项", () => {
		const [item] = toTranscript(
			viewWith([
				historyItem("e1", {
					role: "compactionSummary",
					summary: "前面聊了很多",
					tokensBefore: 100,
					timestamp: 1,
				}),
			]),
		);
		expect(item).toMatchObject({ kind: "compaction", parts: [{ kind: "text", text: "前面聊了很多" }] });
	});

	it("压缩条目从 summary 生成分界项并保留顺序", () => {
		const entry: Entry = {
			id: "c1",
			parentId: "u1",
			kind: "compaction",
			timestamp: "2026-11-08T00:00:00Z",
			summary: "## 当前目标\n保留完整摘要",
		};
		const items = toTranscript(
			viewWith([
				historyItem("u1", { role: "user", content: [{ type: "text", text: "问题" }], timestamp: 1 }),
				{ id: "e:c1", entry, message: undefined, streaming: {}, isStreaming: false },
				historyItem("a1", assistant([{ type: "text", text: "继续答复" }])),
			]),
		);
		expect(items.map((item) => item.kind)).toEqual(["message", "compaction", "message"]);
		expect(items[1]).toMatchObject({
			id: "e:c1",
			entryId: "c1",
			role: undefined,
			parts: [{ kind: "text", text: entry.summary }],
			startedAt: Date.parse(entry.timestamp),
			endedAt: Date.parse(entry.timestamp),
		});
	});

	it("空摘要与无效时间仍保留压缩分界", () => {
		const entry: Entry = { id: "c1", parentId: null, kind: "compaction", timestamp: "invalid" };
		const [item] = toTranscript(
			viewWith([{ id: "e:c1", entry, message: undefined, streaming: {}, isStreaming: false }]),
		);
		expect(item).toMatchObject({
			kind: "compaction",
			parts: [{ kind: "text", text: "" }],
			startedAt: undefined,
			endedAt: undefined,
		});
	});

	it("分支摘要条目同样生成分界项", () => {
		const entry: Entry = {
			id: "b1",
			parentId: null,
			kind: "branch_summary",
			timestamp: "2026-11-08T00:00:00Z",
			summary: "分支内容",
		};
		const [item] = toTranscript(
			viewWith([{ id: "e:b1", entry, message: undefined, streaming: {}, isStreaming: false }]),
		);
		expect(item).toMatchObject({ kind: "branch", parts: [{ kind: "text", text: "分支内容" }] });
	});

	it("系统消息不进渲染单元", () => {
		const items = toTranscript(
			viewWith([
				historyItem("e0", { role: "system", content: "系统提示", timestamp: 1 }),
				historyItem("e1", { role: "user", content: [{ type: "text", text: "你好" }], timestamp: 2 }),
			]),
		);
		expect(items).toHaveLength(1);
		expect(items[0]?.role).toBe("user");
	});

	it("命令记录拼成一段", () => {
		const [item] = toTranscript(
			viewWith([
				historyItem("e1", {
					role: "bashExecution",
					command: "ls",
					output: "a.txt",
					exitCode: 0,
					cancelled: false,
					truncated: false,
					timestamp: 1,
				}),
			]),
		);
		expect(item?.role).toBe("tool");
		expect(item?.parts).toEqual([{ kind: "text", partId: "text:0", text: "$ ls\na.txt" }]);
	});
});

describe("条目顺序", () => {
	it("历史条目按传入顺序展开,工具结果不另开一项", () => {
		const entries: Entry[] = [
			{
				id: "e1",
				parentId: null,
				kind: "message",
				timestamp: "t1",
				message: assistant([{ type: "toolCall", id: "c1", name: "bash", arguments: {} }]),
			},
			{ id: "e2", parentId: "e1", kind: "message", timestamp: "t2", message: toolResult("c1", "结果") },
			{
				id: "e3",
				parentId: "e2",
				kind: "message",
				timestamp: "t3",
				message: assistant([{ type: "text", text: "完成" }]),
			},
		];
		const view = viewWith(
			entries.map((entry) => historyItem(entry.id, entry.message as EntryView["message"])),
		);
		const items = toTranscript(view);
		expect(items.map((item) => item.entryId)).toEqual(["e1", "e3"]);
		expect(items[1]?.parts).toEqual([{ kind: "text", partId: "text:0", text: "完成" }]);
	});
});

describe("投影缓存", () => {
	it("未变的条目沿用上一次的渲染单元", () => {
		const entries: Entry[] = [
			{
				id: "e1",
				parentId: null,
				kind: "message",
				timestamp: "t1",
				message: assistant([{ type: "text", text: "第一段" }]),
			},
			{
				id: "e2",
				parentId: "e1",
				kind: "message",
				timestamp: "t2",
				message: assistant([{ type: "text", text: "第二段" }]),
			},
		];
		const first = entries.map((entry) => historyItem(entry.id, entry.message as EntryView["message"]));
		const cache = createTranscriptCache();
		const before = toTranscript(viewWith(first), cache);
		// 第二条消息还在流式：视图里只有它的对象换了,第一条原样沿用
		const second = [
			first[0] as EntryView,
			{ ...(first[1] as EntryView), message: assistant([{ type: "text", text: "第二段续写" }]) },
		];
		const after = toTranscript(viewWith(second), cache);
		expect(after[0]).toBe(before[0]);
		expect(after[1]).not.toBe(before[1]);
	});

	it("流式重投影时，已结束的工具段沿用同一个对象", () => {
		/*
		 * 流式期间每帧都会重建正在写的那条单元。它里面已经跑完的工具调用如果没有沿用旧对象，
		 * 界面那边 `memo` 就全部失效，一轮几十个工具行跟着每帧重算、重写 DOM（实测占主线程四成）。
		 */
		const call = (callId: string, isRunning: boolean): ToolCallView => ({
			callId,
			toolName: "bash",
			input: { command: "ls" },
			isRunning,
			isError: false,
			durationMs: undefined,
			output: isRunning ? undefined : { content: [{ type: "text", text: "ok" }] },
		});
		const done = call("c1", false);
		const toolBlock = { type: "toolCall" as const, id: "c1", name: "bash", arguments: { command: "ls" } };
		const blocks = [toolBlock, { type: "text" as const, text: "先看一眼" }];
		const first = [historyItem("e1", assistant(blocks))];
		const cache = createTranscriptCache();
		const before = toTranscript(viewWith(first, { c1: done }), cache);
		// 正文接着写：内容块只换了文本那一个，工具调用块与工具视图都是原对象
		const grown = [toolBlock, { type: "text" as const, text: "先看一眼，然后继续" }];
		const second = [{ ...(first[0] as EntryView), message: assistant(grown) }];
		const after = toTranscript(viewWith(second, { c1: done }), cache);
		const toolOf = (item: { parts: readonly { kind: string }[] }) =>
			item.parts.find((p) => p.kind === "toolCall");
		expect(after[0]).not.toBe(before[0]);
		expect(toolOf(after[0] as never)).toBe(toolOf(before[0] as never));
	});

	it("工具输出变化时重建引用它的单元", () => {
		const entries: Entry[] = [
			{
				id: "e1",
				parentId: null,
				kind: "message",
				timestamp: "t1",
				message: assistant([{ type: "toolCall", id: "c1", name: "bash", arguments: {} }]),
			},
		];
		const items = entries.map((entry) => historyItem(entry.id, entry.message as EntryView["message"]));
		const cache = createTranscriptCache();
		const running = viewWith(items, {
			c1: {
				callId: "c1",
				toolName: "bash",
				input: {},
				output: { content: [{ type: "text", text: "半截" }] },
				isError: false,
				isRunning: true,
				durationMs: undefined,
				// 这里的字段与 ToolCallView 一致
			},
		});
		expect(toTranscript(running, cache)[0]?.parts).toMatchObject([{ status: "running" }]);
		const done = viewWith(items, {
			c1: {
				callId: "c1",
				toolName: "bash",
				input: {},
				output: { content: [{ type: "text", text: "结果" }] },
				isError: false,
				isRunning: false,
				durationMs: 5,
			},
		});
		expect(toTranscript(done, cache)[0]?.parts).toMatchObject([{ status: "done", output: "结果" }]);
	});

	it("流式增量过滤 toolCall 后仍保留原始 contentIndex 作为 partId", () => {
		const items = toTranscript(
			viewWith([
				{
					id: "m1",
					entry: undefined,
					message: assistant([]),
					streaming: {
						0: { kind: "toolCall", text: '{"command":"ls"}' },
						1: { kind: "thinking", text: "思考中" },
					},
					isStreaming: true,
				},
			]),
		);
		expect(items[0]?.parts).toEqual([{ kind: "thinking", partId: "thinking:1", text: "思考中" }]);
	});
});
