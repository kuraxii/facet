import type { TranscriptItem } from "@facet/client-core";
import type { Maintenance } from "@facet/protocol";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChatTranscript } from "./rows.tsx";

function userItem(id: string, entryId: string | undefined, text: string): TranscriptItem {
	return {
		kind: "message",
		id,
		entryId,
		role: "user",
		stopReason: undefined,
		parts: [{ kind: "text", partId: "text:0", text }],
		isStreaming: false,
		startedAt: 1,
		endedAt: undefined,
	};
}

function assistantItem(id: string, text: string): TranscriptItem {
	return {
		kind: "message",
		id,
		entryId: id,
		role: "assistant",
		stopReason: "stop",
		parts: [{ kind: "text", partId: "text:0", text }],
		isStreaming: false,
		startedAt: 2,
		endedAt: 3,
	};
}

function render(
	items: TranscriptItem[],
	canRevert: boolean,
	reverted: string[] = [],
	options: { withCopy?: boolean; maintenance?: Maintenance; canFork?: boolean; isRunning?: boolean } = {},
): string {
	return renderToStaticMarkup(
		createElement(ChatTranscript, {
			items,
			canFork: options.canFork ?? true,
			onFork: () => {},
			canRevert,
			onRevert: (entryId: string) => reverted.push(entryId),
			maintenance: options.maintenance,
			isRunning: options.isRunning === true,
			...(options.withCopy === true ? { onCopyText: () => {} } : {}),
		}),
	);
}

const twoTurns = [
	userItem("e:u1", "u1", "第一条"),
	assistantItem("e:a1", "答复一"),
	userItem("e:u2", "u2", "第二条"),
	assistantItem("e:a2", "答复二"),
];

describe("用户消息的回退入口", () => {
	it("除第一条之外的用户消息各有一个回退按钮", () => {
		const html = render(twoTurns, true);
		expect((html.match(/data-action="revert"/g) ?? []).length).toBe(1);
		expect(html).toContain("回退");
	});

	it("本轮未结束时不显示回退", () => {
		const html = render(twoTurns, false);
		expect(html).not.toContain('data-action="revert"');
	});

	it("还没有条目 id 的实时用户消息不显示回退", () => {
		const html = render([userItem("m1", undefined, "刚发出的"), assistantItem("e:a1", "答复")], true);
		expect(html).not.toContain('data-action="revert"');
	});

	it("只有一条用户消息时没有回退入口", () => {
		const html = render([userItem("e:u1", "u1", "唯一一条"), assistantItem("e:a1", "答复")], true);
		expect(html).not.toContain('data-action="revert"');
	});
});

describe("上下文摘要", () => {
	const maintenance: Maintenance = {
		kind: "compaction",
		reason: "manual",
		tokensBefore: undefined,
		estimatedTokensAfter: undefined,
	};
	const summary: TranscriptItem = {
		...assistantItem("e:c1", "## 当前目标\n完整摘要首行\n\n完整摘要末行"),
		kind: "compaction",
		role: undefined,
		stopReason: undefined,
	};

	it("压缩期间显示动效行且不展示进度数值", () => {
		const html = render(twoTurns, false, [], { maintenance });
		expect(html).toContain("上下文摘要");
		expect(html).toContain('role="status"');
		expect(html).toContain('aria-busy="true"');
		expect(html).toContain("group-label is-live");
		expect(html).not.toContain("压缩中");
		expect(html).not.toContain("%");
	});

	it("空会话压缩期间仍然显示摘要行", () => {
		const html = render([], false, [], { maintenance });
		expect(html).toContain("上下文摘要");
		expect(html).not.toContain("还没有消息");
	});

	it("压缩条目显示可展开的分界并保留完整摘要", () => {
		const html = render([...twoTurns, summary], true);
		expect(html).toContain('<details class="context-summary">');
		expect(html).toContain('<summary class="divider">');
		expect(html).toContain("上下文摘要");
		expect(html).toContain("完整摘要首行");
		expect(html).toContain("完整摘要末行");
		expect(html).not.toContain('<details class="context-summary" open');
		expect(html).not.toContain('role="status"');
		expect(html).not.toContain("上下文已压缩");
	});

	it("维护动作结束后不生成额外的完成分界", () => {
		const html = render(twoTurns, true);
		expect(html).not.toContain("上下文摘要");
		expect(html).not.toContain('role="status"');
	});

	it("重复压缩期间保留已有摘要与新的动效行", () => {
		const html = render([...twoTurns, summary], false, [], { maintenance });
		expect((html.match(/上下文摘要/g) ?? []).length).toBe(2);
		expect((html.match(/<details /g) ?? []).length).toBe(1);
		expect((html.match(/role="status"/g) ?? []).length).toBe(1);
	});
});

describe("被中止的一轮", () => {
	it("没执行到的工具调用把短名染成告警色", () => {
		const aborted: TranscriptItem = {
			kind: "message",
			id: "e:a1",
			entryId: "a1",
			role: "assistant",
			stopReason: "aborted",
			parts: [
				{ kind: "text", partId: "text:0", text: "我先看看" },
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
			],
			isStreaming: false,
			startedAt: 2,
			endedAt: 3,
		};
		const html = render([userItem("e:u1", "u1", "看看文件"), aborted], false);
		expect(html).toContain("is-skipped");
		expect(html).toContain("已停止");
	});
});

describe("错误卡片", () => {
	const errorItem: TranscriptItem = {
		kind: "error",
		id: "e:err",
		entryId: "err",
		role: "assistant",
		stopReason: "error",
		parts: [{ kind: "text", partId: "text:0", text: "429 请求过多" }],
		isStreaming: false,
		startedAt: 1,
		endedAt: 2,
	};

	function renderWithActions(
		onRetryTurn: (entryId: string, text: string, images: readonly { data: string }[]) => void,
	): string {
		return renderToStaticMarkup(
			createElement(ChatTranscript, {
				items: [userItem("e:u1", "u1", "帮我看下日志"), errorItem],
				canFork: true,
				onFork: () => {},
				canRevert: true,
				onRevert: () => {},
				onRetryTurn,
				onCopyDetails: () => {},
			}),
		);
	}

	it("显示错误原文与两个动作", () => {
		const html = renderWithActions(() => {});
		expect(html).toContain("429 请求过多");
		expect(html).toContain("重试");
		expect(html).toContain("复制详情");
		expect(html).not.toContain("打开设置");
	});

	it("运行中不给重试入口", () => {
		const html = renderToStaticMarkup(
			createElement(ChatTranscript, {
				items: [userItem("e:u1", "u1", "帮我看下日志"), errorItem],
				canFork: false,
				onFork: () => {},
				canRevert: false,
				onRevert: () => {},
				onRetryTurn: () => {},
			}),
		);
		expect(html).not.toContain(">重试<");
	});
});

describe("复制原文", () => {
	it("给了复制回调时，用户消息与收尾处各有一个复制按钮", () => {
		const html = render(twoTurns, true, [], { withCopy: true });
		// 两条用户消息 + 两轮的收尾动作区
		expect((html.match(/data-action="copy"/g) ?? []).length).toBe(4);
		expect((html.match(/user-foot/g) ?? []).length).toBe(2);
		expect(html).toContain("复制原文");
	});

	it("用户消息里复制排在回退左边", () => {
		const html = render(twoTurns, true, [], { withCopy: true });
		const foot = html.slice(html.indexOf("user-foot"));
		expect(foot.indexOf('data-action="copy"')).toBeLessThan(foot.indexOf('data-action="revert"'));
	});

	it("本轮没有答复时收尾处的复制按钮不可用，不沿用上一轮内容", () => {
		const html = render(
			[userItem("e:u1", "u1", "第一条"), assistantItem("e:a1", "答复一"), userItem("e:u2", "u2", "第二条")],
			true,
			[],
			{ withCopy: true },
		);
		const copyTags = [...html.matchAll(/<button[^>]*data-action="copy"[^>]*>/g)].map((match) => match[0]);
		// 两条用户消息 + 两轮收尾，第二轮的收尾复制按钮不可用
		expect(copyTags.length).toBe(4);
		const lastTurn = html.lastIndexOf("turn-actions");
		const lastCopy = html.indexOf('data-action="copy"', lastTurn);
		expect(lastCopy).toBeGreaterThan(-1);
		const lastCopyTag = html.slice(html.lastIndexOf("<button", lastCopy), html.indexOf(">", lastCopy) + 1);
		expect(lastCopyTag).toContain("disabled");
	});

	it("还在跑的一轮不出现复制与分叉，结束的轮次照旧", () => {
		const running: TranscriptItem = {
			kind: "message",
			id: "m:running",
			entryId: undefined,
			role: "assistant",
			stopReason: undefined,
			parts: [
				{
					kind: "text",
					partId: "text:0",
					text: "写到一半",
				},
				{
					kind: "toolCall",
					partId: "tool:c9",
					callId: "c9",
					name: "bash",
					input: undefined,
					status: "running",
					output: undefined,
					durationMs: undefined,
					details: undefined,
					images: [],
				},
			],
			isStreaming: true,
			startedAt: 4,
			endedAt: undefined,
		};
		const html = render(
			[
				userItem("e:u1", "u1", "第一条"),
				assistantItem("e:a1", "答复一"),
				userItem("e:u2", "u2", "第二条"),
				running,
			],
			true,
			[],
			{ withCopy: true, canFork: false, isRunning: true },
		);
		// 运行中那一轮的收尾只有时长，不出动作区
		const tail = html.slice(html.lastIndexOf("turn-foot"));
		expect(tail).not.toContain('data-action="copy"');
		expect(tail).not.toContain('data-action="fork"');
		// 上一轮已经定下时长，动作区仍在，分叉只是能力不足被灰掉
		const finished = html.slice(0, html.lastIndexOf("turn-foot"));
		const forkTags = [...finished.matchAll(/<button[^>]*data-action="fork"[^>]*>/g)].map((match) => match[0]);
		expect(forkTags.length).toBeGreaterThan(0);
		for (const tag of forkTags) {
			expect(tag).toContain("disabled");
		}
		expect(finished).toContain('data-action="copy"');
	});

	it("没有复制回调时不出现复制按钮", () => {
		expect(render(twoTurns, true)).not.toContain('data-action="copy"');
	});

	it("复制、回退、分叉是同一枚按钮", () => {
		const html = render(twoTurns, true, [], { withCopy: true });
		const tags = [...html.matchAll(/<button[^>]*data-action="(?:copy|revert|fork)"[^>]*>/g)].map(
			(match) => match[0],
		);
		// 两条用户消息各一个复制（第一条没有回退）、第二条多一个回退，两轮收尾各一组复制 + 分叉
		expect(tags.length).toBe(7);
		for (const tag of tags) {
			expect(tag).toContain('data-variant="ghost"');
			expect(tag).toContain('data-size="sm"');
			expect(tag).toContain('class="ui-icon-btn msg-action');
		}
	});

	it("每一轮的收尾处也放一个复制按钮，紧挨在分叉左边", () => {
		const html = render(twoTurns, true, [], { withCopy: true });
		// 两轮各一个收尾动作区，复制在分叉之前
		expect((html.match(/turn-actions/g) ?? []).length).toBe(2);
		const actions = html.indexOf("turn-actions");
		expect(html.indexOf('data-action="copy"', actions)).toBeLessThan(
			html.indexOf('data-action="fork"', actions),
		);
	});
});

describe("脚本里的子调用", () => {
	it("脚本调用的工具不再单独成行", () => {
		const html = render(
			[
				{
					kind: "message",
					id: "e:a3",
					entryId: "a3",
					role: "assistant",
					stopReason: "stop",
					parts: [
						{ kind: "text", partId: "text:0", text: "一次跑完" },
						{
							kind: "toolCall",
							partId: "tool:c1",
							callId: "c1",
							name: "codemode",
							input: {
								code: "const [a, b] = await Promise.allSettled([\n  tools.bash({ command: 'uname -r' }),\n]);",
							},
							status: "done",
							output: "Script completed\nWall time 0.1 seconds\nOutput:\n7.2.13",
							durationMs: 40,
							// 会话记录在父调用的结果里带一份子调用清单，行上不再展开它
							details: {
								calls: [
									{ id: "c1/1", name: "bash", args: '{"command":"uname -r"}', status: "ok", durationMs: 12 },
								],
							},
							images: [],
						},
					],
					isStreaming: false,
					startedAt: 1,
					endedAt: 2,
				},
			],
			true,
		);
		// 一段脚本一行，脚本里调用的工具不参与渲染
		expect(html.match(/class="tr /g)?.length).toBe(1);
		expect(html).toContain(">Codemode<");
		expect(html).not.toContain(">Shell<");
		expect(html).not.toContain("tr-nested");
		// 展开只给返回内容，行上没有 input / output 这类标题
		expect(html).not.toContain("tr-label");
		expect(html).not.toContain(">input<");
		expect(html).not.toContain(">output<");
	});
});

describe("工具结果里的图片", () => {
	it("图片不进折叠区，直接给 data URL", () => {
		const html = render(
			[
				{
					kind: "message",
					id: "e:a9",
					entryId: "a9",
					role: "assistant",
					stopReason: "stop",
					parts: [
						{ kind: "text", partId: "text:0", text: "截好了" },
						{
							kind: "toolCall",
							partId: "tool:c9",
							callId: "c9",
							name: "codemode",
							input: { code: "return await tools.screenshot();" },
							status: "done",
							output: "Script completed\nWall time 0.2 seconds\nOutput:\nok",
							durationMs: 30,
							details: undefined,
							images: [{ data: "iVBORw0KGgo=", mimeType: "image/png" }],
						},
					],
					isStreaming: false,
					startedAt: 1,
					endedAt: 2,
				},
			],
			true,
		);
		expect(html).toContain("tr-images");
		expect(html).toContain('src="data:image/png;base64,iVBORw0KGgo="');
		// 没有图片的工具行不带空容器
		const withoutImage = render([assistantItem("e:a10", "只有文字")], true);
		expect(withoutImage).not.toContain("tr-images");
	});

	it("read 读取图片时只渲染图片，不渲染占位输出文本", () => {
		const html = render(
			[
				{
					kind: "message",
					id: "e:a11",
					entryId: "a11",
					role: "assistant",
					stopReason: "stop",
					parts: [
						{ kind: "text", partId: "text:0", text: "读取完成" },
						{
							kind: "toolCall",
							partId: "tool:c11",
							callId: "c11",
							name: "read",
							input: { path: "/tmp/s1.png" },
							status: "done",
							output: "Read image file [image/png]",
							durationMs: 12,
							details: undefined,
							images: [{ data: "iVBORw0KGgo=", mimeType: "image/png" }],
						},
					],
					isStreaming: false,
					startedAt: 1,
					endedAt: 2,
				},
			],
			true,
		);
		expect(html).toContain("tr-images");
		expect(html).not.toContain("Read image file [image/png]");
		expect(html).not.toContain("tr-out");
	});

	it("用户消息气泡严格按 mentions 偏移将句中引用渲染为胶囊，且隐藏 inline 顶部芯片", () => {
		const text = "看 src/app.ts 和 提交按钮 与 build error 对照一下";
		const s1 = text.indexOf("src/app.ts");
		const s2 = text.indexOf("提交按钮");
		const s3 = text.indexOf("build error");

		const html = renderToStaticMarkup(
			createElement(ChatTranscript, {
				items: [
					{
						...userItem("e:u10", "u10", text),
						refs: [
							{ id: "r_file", placement: "inline", kind: "file", path: "src/app.ts" },
							{
								id: "r_note",
								placement: "chip",
								kind: "note",
								origin: "host",
								label: "提交按钮",
								subject: "提交按钮说明",
							},
							{
								id: "r_quote",
								placement: "inline",
								kind: "quote",
								source: "terminal",
								label: "build error",
								text: "TS2322",
							},
						],
						mentions: [
							{ start: s1, end: s1 + 10, refId: "r_file" },
							{ start: s2, end: s2 + 4, refId: "r_note" },
							{ start: s3, end: s3 + 11, refId: "r_quote" },
						],
					},
				],
				canFork: false,
				onFork: () => {},
				canRevert: false,
				onRevert: () => {},
				mentionFiles: ["src/app.ts"],
				onOpenMentionFile: () => {},
			}),
		);
		expect(html).toContain('data-ref-id="r_file"');
		expect(html).toContain('data-file-path="src/app.ts"');
		expect(html).toContain(">@app.ts<");
		expect(html).toContain('data-ref-id="r_note"');
		expect(html).toContain(">@提交按钮<");
		expect(html).toContain('data-ref-id="r_quote"');
		expect(html).toContain(">@build error<");
		// 顶部 ContextRefChips 只显示 placement !== "inline" 的 r_note，不显示 r_file / r_quote
		expect(html).toContain('data-ref-kind="note"');
		expect(html).not.toContain('data-ref-kind="file"');
		expect(html).not.toContain('data-ref-kind="quote"');
	});
});
