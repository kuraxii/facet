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
function thinkingItem(text = "先看一眼目录结构", isStreaming = false): TranscriptItem {
	return {
		kind: "message",
		id: "e:think",
		entryId: isStreaming ? undefined : "e:think",
		role: "assistant",
		stopReason: isStreaming ? "pending" : "stop",
		parts: [{ kind: "thinking", partId: "think:0", text }],
		isStreaming,
		startedAt: 1,
		endedAt: isStreaming ? undefined : 2,
	};
}

/** 给 jsdom 里的思考框挂上可控的滚动几何。 */
function attachScrollMetrics(element: HTMLElement, initialHeight: number, clientHeight = 320) {
	const metrics = { scrollTop: 0, scrollHeight: initialHeight, clientHeight };
	Object.defineProperties(element, {
		scrollTop: {
			configurable: true,
			get: () => metrics.scrollTop,
			set: (value: number) => {
				const max = Math.max(0, metrics.scrollHeight - metrics.clientHeight);
				metrics.scrollTop = Math.max(0, Math.min(value, max));
			},
		},
		scrollHeight: {
			configurable: true,
			get: () => metrics.scrollHeight,
		},
		clientHeight: {
			configurable: true,
			get: () => metrics.clientHeight,
		},
	});
	return metrics;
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
		click(host.querySelector(".group-head"));
		const head = host.querySelector(".tr.is-think .tr-head");
		const fold = host.querySelector(".tr.is-think .fold");
		expect(fold).not.toBeNull();
		expect(fold?.classList.contains("is-open")).toBe(false);
		expect(fold?.querySelector(".tr-think")).toBeNull();
		expect(head?.getAttribute("aria-expanded")).toBe("false");

		click(head);
		expect(fold?.classList.contains("is-open")).toBe(true);
		expect(fold?.querySelector(".tr-think")).not.toBeNull();
		expect(head?.getAttribute("aria-expanded")).toBe("true");

		click(head);
		expect(fold?.classList.contains("is-open")).toBe(false);
		expect(head?.getAttribute("aria-expanded")).toBe("false");
	});

	it("工具输出默认收起，点击切换 `.fold.is-open` 与 `aria-expanded`", () => {
		const host = mount([toolItem()]);
		click(host.querySelector(".group-head"));
		const head = host.querySelector(".tr:not(.is-think) .tr-head");
		const fold = host.querySelector(".tr:not(.is-think) .fold");
		expect(fold?.classList.contains("is-open")).toBe(false);
		expect(fold?.querySelector(".tr-out")).toBeNull();
		expect(head?.getAttribute("aria-expanded")).toBe("false");

		click(head);
		expect(fold?.classList.contains("is-open")).toBe(true);
		expect(fold?.querySelector(".tr-out")).not.toBeNull();
		expect(head?.getAttribute("aria-expanded")).toBe("true");
	});

	it("过程组支持展开与收起，并保留内部工具行的展开状态", () => {
		const host = mount(processGroupItems());
		const groupHead = host.querySelector(".group-head");
		const groupFold = host.querySelector(".group-fold");
		expect(groupFold?.classList.contains("is-open")).toBe(false);
		expect(groupFold?.querySelector(".group-body")).toBeNull();
		expect(groupHead?.classList.contains("is-open")).toBe(false);
		expect(groupHead?.getAttribute("aria-expanded")).toBe("false");

		click(groupHead);
		expect(groupFold?.classList.contains("is-open")).toBe(true);
		expect(groupFold?.querySelector(".group-body")).not.toBeNull();
		expect(groupHead?.classList.contains("is-open")).toBe(true);
		expect(groupHead?.getAttribute("aria-expanded")).toBe("true");

		// 展开里面的工具输出后再收起外层过程组
		const toolHead = host.querySelector(".group-body .tr-head");
		const toolFold = host.querySelector(".group-body .fold");
		expect(toolFold?.querySelector(".tr-out")).toBeNull();
		click(toolHead);
		expect(toolFold?.classList.contains("is-open")).toBe(true);
		expect(toolFold?.querySelector(".tr-out")).not.toBeNull();

		click(groupHead);
		expect(groupFold?.classList.contains("is-open")).toBe(false);

		// 再次展开过程组，内部工具输出仍然保持展开
		click(groupHead);
		expect(groupFold?.classList.contains("is-open")).toBe(true);
		expect(host.querySelector(".group-body .fold")?.classList.contains("is-open")).toBe(true);
	});
});

describe("收起体后挂上来", () => {
	it("工具输出后到时，新挂上的输出体也是收起的且首次展开前不挂载内容", () => {
		// 输出为空时这一行还没有 `.tr .fold`；输出到了之后折叠容器挂上，但内容仍懒挂载。
		const host = mount([toolItem("")]);
		click(host.querySelector(".group-head"));
		expect(host.querySelector(".tr-out")).toBeNull();

		rerender([toolItem()]);
		const fold = host.querySelector(".tr .fold");
		expect(fold).not.toBeNull();
		expect(fold?.classList.contains("is-open")).toBe(false);
		expect(host.querySelector(".tr-out")).toBeNull();

		click(host.querySelector(".tr-head"));
		expect(fold?.classList.contains("is-open")).toBe(true);
		expect(host.querySelector(".tr-out")).not.toBeNull();
	});
});

describe("流式思考块自动触底", () => {
	it("流式思考展开后自动触底，追加内容与收尾尾帧持续跟随", () => {
		const host = mount([thinkingItem("第一段", true)]);
		click(host.querySelector(".group-head"));
		expect(host.querySelector<HTMLElement>("pre.tr-think")).toBeNull();

		click(host.querySelector(".tr.is-think .tr-head"));
		const pre = host.querySelector<HTMLElement>("pre.tr-think");
		expect(pre).not.toBeNull();
		const metrics = attachScrollMetrics(pre as HTMLElement, 600);

		metrics.scrollHeight = 820;
		rerender([thinkingItem("第一段\n第二段", true)]);
		expect(metrics.scrollTop).toBe(500);

		// 收尾帧带最后一段思考并切为 isStreaming: false
		metrics.scrollHeight = 960;
		rerender([thinkingItem("第一段\n第二段\n收尾", false)]);
		expect(metrics.scrollTop).toBe(640);
	});

	it("用户上滚脱离跟随，滚回底部附近后恢复自动触底", () => {
		const host = mount([thinkingItem("第一段", true)]);
		click(host.querySelector(".group-head"));
		expect(host.querySelector<HTMLElement>("pre.tr-think")).toBeNull();

		click(host.querySelector(".tr.is-think .tr-head"));
		const pre = host.querySelector<HTMLElement>("pre.tr-think") as HTMLElement;
		const metrics = attachScrollMetrics(pre, 600);
		metrics.scrollTop = 280;

		act(() => {
			pre.dispatchEvent(new WheelEvent("wheel", { deltaY: -40, bubbles: true }));
		});
		metrics.scrollTop = 100;
		metrics.scrollHeight = 900;
		rerender([thinkingItem("第一段\n更多内容", true)]);
		expect(metrics.scrollTop).toBe(100);

		// 用户滚回底部附近后重新吸附
		metrics.scrollTop = 570;
		act(() => {
			pre.dispatchEvent(new Event("scroll"));
		});
		metrics.scrollHeight = 1040;
		rerender([thinkingItem("第一段\n更多内容\n最新", true)]);
		expect(metrics.scrollTop).toBe(720);
	});

	it("历史已完成的思考块展开后停在顶部不强行跳底", () => {
		const host = mount([thinkingItem("历史思考", false)]);
		click(host.querySelector(".group-head"));
		expect(host.querySelector<HTMLElement>("pre.tr-think")).toBeNull();

		click(host.querySelector(".tr.is-think .tr-head"));
		const pre = host.querySelector<HTMLElement>("pre.tr-think") as HTMLElement;
		const metrics = attachScrollMetrics(pre, 900);
		expect(metrics.scrollTop).toBe(0);
	});
});
