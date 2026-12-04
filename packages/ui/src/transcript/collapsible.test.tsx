// @vitest-environment jsdom
/**
 * 折叠体的展开与收起。
 *
 * 思考过程、工具输出与过程组收起时留在 DOM 里，由外层 `.fold` / `.fold.is-open` 驱动 CSS
 * 展开收起动画；嵌套在过程组里的条目在外部收起后再展开时仍保留各自状态。
 */
import type { TranscriptItem } from "@facet/client-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { ChatTranscript } from "./rows.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;

afterEach(() => {
	act(() => root?.unmount());
	root = undefined;
	document.body.innerHTML = "";
});

/** 一条只有思考内容的消息：思考体默认收起。 */
function thinkingItem(): TranscriptItem {
	return {
		kind: "message",
		id: "e:think",
		entryId: "e:think",
		role: "assistant",
		stopReason: "stop",
		parts: [{ kind: "thinking", partId: "think:0", text: "先看一眼目录结构" }],
		isStreaming: false,
		startedAt: 1,
		endedAt: 2,
	};
}

/** 一条带工具调用的消息：输出体默认收起。输出为空时这一行还没有输出体。 */
function toolItem(output = "a.txt\nb.txt"): TranscriptItem {
	return {
		kind: "message",
		id: "e:tool",
		entryId: "e:tool",
		role: "assistant",
		stopReason: "stop",
		parts: [
			{
				kind: "toolCall",
				partId: "tool:0",
				callId: "call-1",
				name: "bash",
				status: output.length === 0 ? "running" : "done",
				input: { command: "ls" },
				output,
				durationMs: undefined,
				details: undefined,
				images: [],
			},
		],
		isStreaming: output.length === 0,
		startedAt: 3,
		endedAt: output.length === 0 ? undefined : 4,
	};
}

/** 一条同时包含过程调用与正文的消息，用于生成可折叠的过程组行。 */
function processGroupItems(): TranscriptItem[] {
	return [
		toolItem(),
		{
			kind: "message",
			id: "e:answer",
			entryId: "e:answer",
			role: "assistant",
			stopReason: "stop",
			parts: [{ kind: "text", partId: "text:0", text: "完成。" }],
			isStreaming: false,
			startedAt: 5,
			endedAt: 6,
		},
	];
}

/** 用同一个 root 再渲染一棵对话：行不卸载，等价于流式更新。 */
function rerender(items: TranscriptItem[]): void {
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
}

/** 挂一棵对话，返回容器。 */
function mount(items: TranscriptItem[]): HTMLElement {
	const host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	rerender(items);
	return host;
}

/** 点击按钮切换折叠状态。 */
function click(button: Element | null): void {
	act(() => {
		(button as HTMLButtonElement | null)?.click();
	});
}

describe("折叠体的展开与收起", () => {
	it("思考体默认收起，点击切换 `.fold.is-open` 与 `aria-expanded`", () => {
		const host = mount([thinkingItem()]);
		const head = host.querySelector(".tr.is-think .tr-head");
		const fold = host.querySelector(".tr.is-think .fold");
		expect(fold).not.toBeNull();
		expect(fold?.classList.contains("is-open")).toBe(false);
		expect(head?.getAttribute("aria-expanded")).toBe("false");

		click(head);
		expect(fold?.classList.contains("is-open")).toBe(true);
		expect(head?.getAttribute("aria-expanded")).toBe("true");

		click(head);
		expect(fold?.classList.contains("is-open")).toBe(false);
		expect(head?.getAttribute("aria-expanded")).toBe("false");
	});

	it("工具输出默认收起，点击切换 `.fold.is-open` 与 `aria-expanded`", () => {
		const host = mount([toolItem()]);
		const head = host.querySelector(".tr:not(.is-think) .tr-head");
		const fold = host.querySelector(".tr:not(.is-think) .fold");
		expect(fold?.classList.contains("is-open")).toBe(false);
		expect(head?.getAttribute("aria-expanded")).toBe("false");

		click(head);
		expect(fold?.classList.contains("is-open")).toBe(true);
		expect(head?.getAttribute("aria-expanded")).toBe("true");
	});

	it("过程组支持展开与收起，并保留内部工具行的展开状态", () => {
		const host = mount(processGroupItems());
		const groupHead = host.querySelector(".group-head");
		const groupFold = host.querySelector(".group-fold");
		expect(groupFold?.classList.contains("is-open")).toBe(false);
		expect(groupHead?.classList.contains("is-open")).toBe(false);
		expect(groupHead?.getAttribute("aria-expanded")).toBe("false");

		click(groupHead);
		expect(groupFold?.classList.contains("is-open")).toBe(true);
		expect(groupHead?.classList.contains("is-open")).toBe(true);
		expect(groupHead?.getAttribute("aria-expanded")).toBe("true");

		// 展开里面的工具输出后再收起外层过程组
		const toolHead = host.querySelector(".group-body .tr-head");
		const toolFold = host.querySelector(".group-body .fold");
		click(toolHead);
		expect(toolFold?.classList.contains("is-open")).toBe(true);

		click(groupHead);
		expect(groupFold?.classList.contains("is-open")).toBe(false);

		// 再次展开过程组，内部工具输出仍然保持展开
		click(groupHead);
		expect(groupFold?.classList.contains("is-open")).toBe(true);
		expect(host.querySelector(".group-body .fold")?.classList.contains("is-open")).toBe(true);
	});
});

describe("收起体后挂上来", () => {
	it("工具输出后到时，新挂上的输出体也是收起的", () => {
		// 输出为空时这一行还没有 `.tr-out`；输出到了之后节点才挂上来。
		const host = mount([toolItem("")]);
		expect(host.querySelector(".tr-out")).toBeNull();

		rerender([toolItem()]);
		const fold = host.querySelector(".tr .fold");
		expect(host.querySelector(".tr-out")).not.toBeNull();
		expect(fold?.classList.contains("is-open")).toBe(false);
	});
});
