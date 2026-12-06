/**
 * 文档级选中文字右键菜单单测。
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "./i18n/I18nProvider.tsx";
import { pageLayerStack } from "./layer-stack.ts";
import { TextMenu } from "./text-menu.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLDivElement | undefined;

afterEach(() => {
	act(() => {
		root?.unmount();
	});
	root = undefined;
	host?.remove();
	host = undefined;
	pageLayerStack.clear();
	window.getSelection()?.removeAllRanges();
});

describe("选中文字菜单", () => {
	it("没有右键之前不画任何东西", () => {
		const html = renderToStaticMarkup(createElement(TextMenu, { onCopy: () => undefined }));
		expect(html).toBe("");
	});

	it("在消息气泡与旁路问答容器里右键选中文本时提取来源与目标输入区", () => {
		const onCopy = vi.fn();
		const onQuote = vi.fn();
		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);

		act(() => {
			root?.render(
				<I18nProvider language="en">
					<div data-quote-composer="side">
						<div
							data-quote-source="message"
							data-quote-ref="entry-1"
							data-quote-label="Assistant"
							data-testid="msg"
						>
							Hello quote world
						</div>
					</div>
					<TextMenu onCopy={onCopy} onQuote={onQuote} />
				</I18nProvider>,
			);
		});

		const node = host.querySelector<HTMLElement>('[data-testid="msg"]');
		const textNode = node?.firstChild;
		expect(textNode).toBeTruthy();
		if (node === null || textNode === null || textNode === undefined) {
			return;
		}
		const range = document.createRange();
		range.setStart(textNode, 0);
		range.setEnd(textNode, 11);
		const selection = window.getSelection();
		selection?.removeAllRanges();
		selection?.addRange(range);

		act(() => {
			node.dispatchEvent(
				new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 90 }),
			);
		});

		const quoteBtn = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(
			(el) => el.textContent === "Quote",
		);
		expect(quoteBtn).toBeTruthy();
		act(() => {
			quoteBtn?.click();
		});

		expect(onQuote).toHaveBeenCalledWith({
			text: "Hello quote",
			source: "message",
			ref: "entry-1",
			label: "Assistant",
			target: "side",
		});
	});
});
