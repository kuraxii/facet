// @vitest-environment jsdom
/**
 * 命令类工具卡片（`Shell` / `Codemode`）的展开、复制、折叠与禁用浮窗行为测试。
 */
import type { TranscriptItem } from "@facet/client-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { ChatTranscript } from "./rows.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;

afterEach(() => {
	act(() => root?.unmount());
	root = undefined;
	document.body.innerHTML = "";
	vi.useRealTimers();
	vi.restoreAllMocks();
});

function commandItem(name: string, input: unknown, output = "ok"): TranscriptItem {
	return {
		kind: "message",
		id: "e:cmd",
		entryId: "e:cmd",
		role: "assistant",
		stopReason: "stop",
		parts: [
			{
				kind: "toolCall",
				partId: "tool:0",
				callId: "call-1",
				name,
				status: output.length === 0 ? "running" : "done",
				input,
				output,
				durationMs: undefined,
				details: undefined,
				images: [],
			},
		],
		isStreaming: output.length === 0,
		startedAt: 1,
		endedAt: output.length === 0 ? undefined : 2,
	};
}

function mount(items: TranscriptItem[]): HTMLElement {
	const host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	act(() => {
		root?.render(
			<I18nProvider language="zh-CN">
				<ChatTranscript
					items={items}
					canFork={false}
					onFork={() => {}}
					canRevert={false}
					onRevert={() => {}}
					maintenance={undefined}
				/>
			</I18nProvider>,
		);
	});
	// 独立的工具调用会归入默认收起的过程组，先展开外层再验证内部工具卡片
	const groupHead = host.querySelector(".group-head");
	if (groupHead !== null) {
		click(groupHead);
	}
	return host;
}

function click(element: Element | null): void {
	act(() => {
		(element as HTMLElement | null)?.click();
	});
}

describe("CommandToolCard", () => {
	it("bash 展开为终端卡片，显示 $ 提示符、完整命令与输出，且悬停不弹浮窗", () => {
		vi.useFakeTimers();
		const command = `cd /d/User/Desktop/facet && gh run view 50525379214 --log-failed 2>&1 | tail -120 ${"x".repeat(220)}`;
		const host = mount([commandItem("bash", { command }, "line-1\nline-2")]);

		const arg = host.querySelector(".tr-arg");
		expect(arg).not.toBeNull();
		act(() => {
			arg?.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
			vi.advanceTimersByTime(600);
		});
		expect(document.body.querySelector(".pop-tip")).toBeNull();

		click(host.querySelector(".tr-head"));
		const fold = host.querySelector(".tr .fold");
		expect(fold?.classList.contains("is-open")).toBe(true);
		expect(host.querySelector(".tr-card-prompt")?.textContent).toBe("$");
		expect(host.querySelector(".tr-card-cmd-scroll")?.classList.contains("scroll-y")).toBe(true);
		expect(host.querySelector(".tr-card-cmd-text")?.textContent).toBe(command);
		expect(host.querySelector(".tr-card-out-scroll")?.classList.contains("scroll-y")).toBe(true);
		expect(host.querySelector(".tr-card-out pre")?.textContent).toBe("line-1\nline-2");
	});

	it("bash 输出为空时仍渲染命令区，但不渲染 .tr-out", () => {
		const host = mount([commandItem("bash", { command: "sleep 10" }, "")]);
		click(host.querySelector(".tr-head"));
		expect(host.querySelector(".tr-card-cmd")).not.toBeNull();
		expect(host.querySelector(".tr-card-cmd-text")?.textContent).toBe("sleep 10");
		expect(host.querySelector(".tr-out")).toBeNull();
	});

	it("点击复制按钮将完整命令写入剪贴板", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText },
		});
		const command = "npm run test -w @facet/ui";
		const host = mount([commandItem("bash", { command }, "passed")]);
		click(host.querySelector(".tr-head"));

		const copyBtn = host.querySelector(".tr-card-copy");
		expect(copyBtn).not.toBeNull();
		await act(async () => {
			(copyBtn as HTMLButtonElement).click();
			await Promise.resolve();
		});
		expect(writeText).toHaveBeenCalledWith(command);
		expect(copyBtn?.classList.contains("is-done")).toBe(true);
	});

	it("长输出直接在限高滚动区渲染全文，不渲染二次折叠按钮", () => {
		const output = Array.from({ length: 30 }, (_, index) => `row-${index + 1}`).join("\n");
		const host = mount([commandItem("bash", { command: "cat big.log" }, output)]);
		click(host.querySelector(".tr-head"));

		expect(host.querySelector(".tr-more")).toBeNull();
		expect(host.querySelector(".tr-card-out-scroll")?.classList.contains("scroll-y")).toBe(true);
		expect(host.querySelector(".tr-card-out pre")?.textContent?.split("\n")).toHaveLength(30);
	});

	it("codemode 展开显示完整脚本且不带 $ 提示符", () => {
		const code = "const a = 1;\nawait tools.bash({ command: 'ls' });";
		const host = mount([commandItem("codemode", { code }, "done")]);
		click(host.querySelector(".tr-head"));

		expect(host.querySelector(".tr-card")).not.toBeNull();
		expect(host.querySelector(".tr-card-prompt")).toBeNull();
		expect(host.querySelector(".tr-card-cmd-text")?.textContent).toBe(code);
		expect(host.querySelector(".tr-card-out pre")?.textContent).toBe("done");
	});

	it("write 成功时展开展示写入正文并隐藏无意义的 Successfully wrote 提示", () => {
		const content = "print(1)\nprint(2)";
		const host = mount([
			commandItem("write", { path: "/tmp/a.py", content }, "Successfully wrote to /tmp/a.py"),
		]);
		click(host.querySelector(".tr-head"));

		const scroll = host.querySelector(".tr-card-cmd-scroll");
		expect(scroll?.classList.contains("scroll-y")).toBe(true);
		expect(scroll?.classList.contains("is-tall")).toBe(true);
		expect(host.querySelector(".tr-card-prompt")).toBeNull();
		expect(host.querySelector(".tr-card-copy")).not.toBeNull();
		expect(host.querySelector(".tr-card-cmd-text")?.textContent).toBe(content);
		expect(host.querySelector(".tr-out")).toBeNull();
		expect(host.textContent).not.toContain("Successfully wrote to /tmp/a.py");
	});

	it("write 失败时同时展示写入正文与错误信息", () => {
		const content = "print(1)";
		const base = commandItem("write", { path: "/tmp/a.py", content }, "EACCES: permission denied");
		const item: TranscriptItem =
			base.kind === "message"
				? {
						...base,
						parts: base.parts.map((part) =>
							part.kind === "toolCall" ? { ...part, status: "failed" } : part,
						),
					}
				: base;
		const host = mount([item]);
		click(host.querySelector(".tr-head"));

		expect(host.querySelector(".tr-card-cmd-text")?.textContent).toBe(content);
		expect(host.querySelector(".tr-card-out pre")?.textContent).toBe("EACCES: permission denied");
	});

	it("edit 成功时优先渲染 details.patch 的红绿 diff 并隐藏无意义回执", () => {
		const patch = "--- a.py\n+++ a.py\n@@ -1,1 +1,1 @@\n-print(1)\n+print(2)";
		const base = commandItem(
			"edit",
			{ path: "/tmp/a.py", edits: [{ oldText: "print(1)", newText: "print(2)" }] },
			"Successfully replaced 1 block(s) in /tmp/a.py.",
		);
		const item: TranscriptItem =
			base.kind === "message"
				? {
						...base,
						parts: base.parts.map((part) =>
							part.kind === "toolCall" ? { ...part, details: { patch } } : part,
						),
					}
				: base;
		const host = mount([item]);
		click(host.querySelector(".tr-head"));

		const scroll = host.querySelector(".tr-card-cmd-scroll");
		expect(scroll?.classList.contains("scroll-y")).toBe(true);
		expect(scroll?.classList.contains("is-tall")).toBe(true);
		expect(host.querySelector(".tr-card-diff")).not.toBeNull();
		expect(host.querySelector(".tr-card-diff-line.is-del")?.textContent).toContain("print(1)");
		expect(host.querySelector(".tr-card-diff-line.is-add")?.textContent).toContain("print(2)");
		expect(host.querySelector(".tr-card-copy")).not.toBeNull();
		expect(host.querySelector(".tr-out")).toBeNull();
		expect(host.textContent).not.toContain("Successfully replaced 1 block(s)");
	});

	it("edit 缺少 details.patch 时从 input.edits 退回渲染 diff", () => {
		const host = mount([
			commandItem(
				"edit",
				{ path: "/tmp/a.py", edits: [{ oldText: "old_val", newText: "new_val" }] },
				"Successfully replaced 1 block(s) in /tmp/a.py.",
			),
		]);
		click(host.querySelector(".tr-head"));

		expect(host.querySelector(".tr-card-diff-line.is-del")?.textContent).toContain("old_val");
		expect(host.querySelector(".tr-card-diff-line.is-add")?.textContent).toContain("new_val");
		expect(host.querySelector(".tr-out")).toBeNull();
	});

	it("edit 失败时同时展示 diff 与错误信息", () => {
		const base = commandItem(
			"edit",
			{ path: "/tmp/a.py", edits: [{ oldText: "missing", newText: "new" }] },
			"Could not find exact match",
		);
		const item: TranscriptItem =
			base.kind === "message"
				? {
						...base,
						parts: base.parts.map((part) =>
							part.kind === "toolCall" ? { ...part, status: "failed" } : part,
						),
					}
				: base;
		const host = mount([item]);
		click(host.querySelector(".tr-head"));

		expect(host.querySelector(".tr-card-diff-line.is-del")?.textContent).toContain("missing");
		expect(host.querySelector(".tr-card-diff-line.is-add")?.textContent).toContain("new");
		expect(host.querySelector(".tr-card-out pre")?.textContent).toBe("Could not find exact match");
	});

	it("read 文本内容直接渲染在限高滚动卡片中，带复制按钮且无二次折叠", () => {
		const output = Array.from({ length: 30 }, (_, index) => `line-${index + 1}`).join("\n");
		const host = mount([commandItem("read", { path: "/tmp/big.txt" }, output)]);
		click(host.querySelector(".tr-head"));

		const scroll = host.querySelector(".tr-card-cmd-scroll");
		expect(scroll?.classList.contains("scroll-y")).toBe(true);
		expect(scroll?.classList.contains("is-tall")).toBe(true);
		expect(host.querySelector(".tr-card-prompt")).toBeNull();
		expect(host.querySelector(".tr-card-copy")).not.toBeNull();
		expect(host.querySelector(".tr-more")).toBeNull();
		expect(host.querySelector(".tr-card-cmd-text")?.textContent?.split("\n")).toHaveLength(30);
		expect(host.querySelector(".tr-out")).toBeNull();
	});

	it("read 失败时在卡片输出区展示错误信息", () => {
		const base = commandItem("read", { path: "/tmp/missing.txt" }, "ENOENT: no such file");
		const item: TranscriptItem =
			base.kind === "message"
				? {
						...base,
						parts: base.parts.map((part) =>
							part.kind === "toolCall" ? { ...part, status: "failed" } : part,
						),
					}
				: base;
		const host = mount([item]);
		click(host.querySelector(".tr-head"));

		expect(host.querySelector(".tr-card-cmd")).toBeNull();
		expect(host.querySelector(".tr-card-out pre")?.textContent).toBe("ENOENT: no such file");
	});

	it("ask_user_question 展示 Ask 标题与结构化问答卡片，隐藏英文信封", () => {
		const base = commandItem(
			"ask_user_question",
			{ questions: [{ header: "方向", question: "你想让我接下来做什么？" }] },
			'User has answered your questions: "你想让我接下来做什么？"="到此结束". You can now continue with the user\'s answers in mind.',
		);
		const item: TranscriptItem =
			base.kind === "message"
				? {
						...base,
						parts: base.parts.map((part) =>
							part.kind === "toolCall"
								? {
										...part,
										details: {
											answers: [
												{
													questionIndex: 0,
													question: "你想让我接下来做什么？",
													kind: "option",
													answer: "到此结束",
												},
											],
										},
									}
								: part,
						),
					}
				: base;
		const host = mount([item]);
		expect(host.querySelector(".tr-name")?.textContent).toBe("Ask");
		expect(host.querySelector(".tr-arg")?.textContent).toBe("你想让我接下来做什么？");

		click(host.querySelector(".tr-head"));
		expect(host.querySelector(".tr-card-qa-q")?.textContent).toBe("你想让我接下来做什么？");
		expect(host.querySelector(".tr-card-qa-a")?.textContent).toBe("到此结束");
		expect(host.textContent).not.toContain("User has answered your questions:");
	});
});
