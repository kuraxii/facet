// @vitest-environment jsdom
/**
 * Antigravity 风格左侧对话导航单测：覆盖显示条件、瞬时跳转、早期分组竖胶囊与富预览卡。
 */
import type { TranscriptItem } from "@facet/client-core";
import type { SessionOutlineTurn } from "@facet/protocol";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { VISUAL_SCALE } from "../styles/visual-contract.ts";
import { ChatOutline } from "./ChatOutline.tsx";
import {
	extractOutlineTurnsFromItems,
	groupOutlineTurns,
	mergeOutlineTurns,
	OUTLINE_MIN_ITEMS,
	outlineIsActive,
	outlinePrompts,
} from "./chat-outline.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;

afterEach(() => {
	act(() => root?.unmount());
	root = undefined;
	document.body.innerHTML = "";
	vi.useRealTimers();
});

function userMessage(entryId: string, text: string, startedAt?: number): TranscriptItem {
	return {
		kind: "message",
		id: `v:${entryId}`,
		entryId,
		role: "user",
		stopReason: undefined,
		parts: [{ kind: "text", partId: "text:0", text }],
		isStreaming: false,
		startedAt,
		endedAt: startedAt,
	};
}

function assistantMessage(entryId: string, text: string): TranscriptItem {
	return {
		kind: "message",
		id: `v:${entryId}`,
		entryId,
		role: "assistant",
		stopReason: "stop",
		parts: [{ kind: "text", partId: "text:0", text }],
		isStreaming: false,
		startedAt: undefined,
		endedAt: undefined,
	};
}

function mount(
	items: TranscriptItem[],
	options: {
		container?: HTMLElement;
		outlineTurns?: readonly SessionOutlineTurn[];
		onJumpToEntry?: (entryId: string) => Promise<boolean> | undefined;
	} = {},
) {
	const host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	act(() => {
		root?.render(
			<I18nProvider language="zh-CN">
				<ChatOutline
					items={items}
					outlineTurns={options.outlineTurns}
					container={options.container ?? null}
					onJumpToEntry={options.onJumpToEntry}
				/>
			</I18nProvider>,
		);
	});
	return { host };
}

describe("导航竖轨的显示条件", () => {
	it("两条以上用户消息就渲染，与视口宽度无关", () => {
		const { host } = mount([userMessage("e1", "第一问"), userMessage("e2", "第二问")]);
		expect(host.querySelector(".outline")).not.toBeNull();
		expect(host.querySelectorAll(".outline-dot")).toHaveLength(2);
	});

	it("条目不够时不渲染", () => {
		expect(mount([userMessage("e1", "只有一问")]).host.querySelector(".outline")).toBeNull();
	});

	it("空对话时不渲染", () => {
		expect(mount([]).host.querySelector(".outline")).toBeNull();
	});

	it("判据与外壳的 `data-outline-active` 是同一条", () => {
		const two = outlinePrompts([userMessage("e1", "第一问"), userMessage("e2", "第二问")]);
		const one = outlinePrompts([userMessage("e1", "只有一问")]);
		expect(outlineIsActive(two)).toBe(true);
		expect(outlineIsActive(one)).toBe(false);
		expect(OUTLINE_MIN_ITEMS).toBe(2);
	});
});

describe("瞬时跳转与跨段加载", () => {
	it("已加载条目点击时直接改写 scrollTop 并留出顶部渐隐余量", () => {
		const container = document.createElement("div");
		container.scrollTop = 1000;
		for (const key of ["e1", "e2"]) {
			const anchor = document.createElement("div");
			anchor.setAttribute("data-outline-key", key);
			container.append(anchor);
		}
		const { host } = mount([userMessage("e1", "第一问"), userMessage("e2", "第二问")], { container });
		act(() => host.querySelectorAll<HTMLElement>(".outline-tick")[1]?.click());
		expect(1000 - container.scrollTop).toBeGreaterThanOrEqual(VISUAL_SCALE.control.lg);
	});

	it("点击未加载的早期轮次时调用 onJumpToEntry", () => {
		const container = document.createElement("div");
		const serverTurns: SessionOutlineTurn[] = [
			{ entryId: "old1", index: 1, prompt: "很早的问题" },
			{ entryId: "e2", index: 2, prompt: "最近的问题" },
		];
		const onJump = vi.fn();
		const { host } = mount([userMessage("e2", "最近的问题")], {
			container,
			outlineTurns: serverTurns,
			onJumpToEntry: onJump,
		});
		act(() => host.querySelectorAll<HTMLElement>(".outline-tick")[0]?.click());
		expect(onJump).toHaveBeenCalledWith("old1");
	});
});

describe("早期分组与富预览卡", () => {
	it("超过 20 轮时把早期轮次折成顶部竖胶囊，最近 20 轮保持圆点", () => {
		const serverTurns: SessionOutlineTurn[] = Array.from({ length: 45 }, (_, index) => ({
			entryId: `u${index + 1}`,
			index: index + 1,
			prompt: `提问 ${index + 1}`,
			reply: `回复 ${index + 1}`,
			timestamp: Date.UTC(2026, 11, 28, 3, index),
		}));
		const { host } = mount([], { outlineTurns: serverTurns });
		expect(host.querySelectorAll(".outline-dot")).toHaveLength(20);
		// 前 25 轮按每 20 轮分组：20 + 5 = 2 枚竖胶囊
		expect(host.querySelectorAll(".outline-group-pill")).toHaveLength(2);
	});

	it("合并逻辑正确标记 loaded 并保留助手摘要", () => {
		const live = [userMessage("u2", "第二问"), assistantMessage("a2", "第二答")];
		const extracted = extractOutlineTurnsFromItems(live);
		expect(extracted[0]?.reply).toBe("第二答");

		const merged = mergeOutlineTurns([{ entryId: "u1", index: 1, prompt: "第一问", reply: "第一答" }], live);
		expect(merged).toHaveLength(2);
		expect(merged[0]?.loaded).toBe(false);
		expect(merged[1]?.loaded).toBe(true);
		expect(merged[1]?.reply).toBe("第二答");

		const nodes = groupOutlineTurns(merged, 1, 1);
		expect(nodes[0]?.kind).toBe("group");
		expect(nodes[1]?.kind).toBe("dot");
	});

	it("悬浮圆点时浮层通过 Portal 挂载到 body 并使用 translate3d 定位", () => {
		const { host } = mount([userMessage("e1", "第一问"), userMessage("e2", "第二问")]);
		const tick = host.querySelectorAll<HTMLElement>(".outline-tick")[0];
		expect(tick).toBeDefined();
		act(() => {
			tick?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, relatedTarget: null }));
		});
		const popover = document.body.querySelector<HTMLElement>(".outline-popover");
		expect(popover).not.toBeNull();
		expect(popover?.parentElement).toBe(document.body);
		expect(popover?.style.transform).toContain("translate3d(");
		expect(host.querySelector(".outline-popover")).toBeNull();
	});

	it("流式增量更新助手文本时不会重复解绑/重绑 scroll 监听", () => {
		const container = document.createElement("div");
		const addSpy = vi.spyOn(container, "addEventListener");
		const removeSpy = vi.spyOn(container, "removeEventListener");
		const { host } = mount(
			[userMessage("e1", "第一问"), userMessage("e2", "第二问"), assistantMessage("a2", "你好")],
			{ container },
		);
		expect(host.querySelector(".outline")).not.toBeNull();
		expect(addSpy).toHaveBeenCalledTimes(1);
		expect(removeSpy).toHaveBeenCalledTimes(0);

		act(() => {
			root?.render(
				<I18nProvider language="zh-CN">
					<ChatOutline
						items={[
							userMessage("e1", "第一问"),
							userMessage("e2", "第二问"),
							assistantMessage("a2", "你好，世界（流式增量）"),
						]}
						container={container}
					/>
				</I18nProvider>,
			);
		});
		expect(addSpy).toHaveBeenCalledTimes(1);
		expect(removeSpy).toHaveBeenCalledTimes(0);
	});

	it("摘要提取正确折叠空白、提前截断并在同引用下复用缓存", () => {
		const longPrompt = userMessage("u-long", `  你好\n\n\t世界   ${"字".repeat(200)}   `);
		const longReply = assistantMessage("a-long", `${"答".repeat(300)}   `);
		const exactReply = assistantMessage("a-exact", `${"正".repeat(180)}   `);
		const turns = extractOutlineTurnsFromItems([longPrompt, longReply]);
		expect(turns[0]?.prompt.startsWith("你好 世界 ")).toBe(true);
		expect(turns[0]?.prompt.endsWith("…")).toBe(true);
		expect(turns[0]?.prompt.length).toBe(121);
		expect(turns[0]?.reply?.length).toBe(181);
		expect(turns[0]?.reply?.endsWith("…")).toBe(true);

		// 末尾仅含空白且去空后恰好等于上限时不加省略号
		const exactTurns = extractOutlineTurnsFromItems([userMessage("u2", "短问"), exactReply]);
		expect(exactTurns[0]?.reply).toBe("正".repeat(180));

		// 同一对象引用再次提取结果一致（命中 WeakMap 缓存）
		const again = extractOutlineTurnsFromItems([longPrompt, longReply]);
		expect(again[0]?.prompt).toBe(turns[0]?.prompt);
		expect(again[0]?.reply).toBe(turns[0]?.reply);
	});
});
