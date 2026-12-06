/**
 * 悬浮动作菜单、选区动作条与文件评论浮层单测。
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { pageLayerStack } from "../layer-stack.ts";
import { FileCommentPopover } from "./FileCommentPopover.tsx";
import { FloatingActionMenu } from "./FloatingActionMenu.tsx";
import { clampPopupPoint, clampSelectionPillPoint } from "./floating-position.ts";
import { SelectionActionPill } from "./SelectionActionPill.tsx";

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
});

function mountNode() {
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	return root;
}

describe("floating-position", () => {
	it("clamps popup inside viewport bounds", () => {
		expect(
			clampPopupPoint({ x: 980, y: 760 }, { width: 200, height: 100 }, 4, { width: 1000, height: 800 }),
		).toEqual({ left: 796, top: 696 });
	});

	it("flips selection pill below anchor when near top edge", () => {
		expect(
			clampSelectionPillPoint({ x: 100, y: 12 }, { width: 120, height: 32 }, 4, 6, {
				width: 800,
				height: 600,
			}),
		).toEqual({ left: 40, top: 18 });
	});
});

describe("FloatingActionMenu", () => {
	it("renders menu items, triggers selection, and closes on Escape via layer stack", () => {
		const onSelect = vi.fn();
		const onClose = vi.fn();
		const mounted = mountNode();

		act(() => {
			mounted.render(
				<FloatingActionMenu
					open={true}
					x={120}
					y={160}
					items={[{ id: "quote", label: "Quote", onSelect }]}
					onClose={onClose}
				/>,
			);
		});

		const item = document.body.querySelector<HTMLButtonElement>('[role="menuitem"]');
		expect(item?.textContent).toBe("Quote");
		act(() => {
			item?.click();
		});
		expect(onSelect).toHaveBeenCalledTimes(1);
		expect(onClose).toHaveBeenCalledTimes(1);

		onClose.mockClear();
		act(() => {
			document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
		});
		expect(onClose).toHaveBeenCalledTimes(1);
	});
});

describe("SelectionActionPill", () => {
	it("keeps selection intact on mousedown and triggers item click", () => {
		const onSelect = vi.fn();
		const mounted = mountNode();
		act(() => {
			mounted.render(
				<SelectionActionPill
					anchor={{ x: 200, y: 200 }}
					items={[{ id: "comment", label: "Comment", onSelect }]}
				/>,
			);
		});

		const toolbar = document.body.querySelector<HTMLElement>('[role="toolbar"]');
		expect(toolbar).toBeTruthy();
		const mousedown = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
		toolbar?.dispatchEvent(mousedown);
		expect(mousedown.defaultPrevented).toBe(true);

		const button = toolbar?.querySelector("button");
		act(() => {
			button?.click();
		});
		expect(onSelect).toHaveBeenCalledTimes(1);
	});
});

describe("FileCommentPopover", () => {
	it("submits structured FileCommentRef on Enter", () => {
		const onSubmit = vi.fn();
		const onClose = vi.fn();
		const mounted = mountNode();

		act(() => {
			mounted.render(
				<I18nProvider language="en">
					<FileCommentPopover
						target={{ path: "src/app.ts", start: 10, end: 12, x: 150, y: 180 }}
						onSubmit={onSubmit}
						onClose={onClose}
					/>
				</I18nProvider>,
			);
		});

		expect(document.body.textContent).toContain("src/app.ts");
		expect(document.body.textContent).toContain("#L10-12");

		const submitBtn = Array.from(document.body.querySelectorAll("button")).find(
			(btn) => btn.textContent === "Add",
		);
		expect(submitBtn?.disabled).toBe(true);

		const input = document.body.querySelector<HTMLInputElement>("input.file-comment-input");
		expect(input).toBeTruthy();
		const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
		act(() => {
			if (input !== null) {
				setter?.call(input, "  Extract helper here  ");
				input.dispatchEvent(new Event("input", { bubbles: true }));
			}
		});
		expect(submitBtn?.disabled).toBe(false);

		act(() => {
			input?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
		});
		expect(onSubmit).toHaveBeenCalledWith({
			kind: "file-comment",
			path: "src/app.ts",
			start: 10,
			end: 12,
			body: "Extract helper here",
		});
		expect(onClose).toHaveBeenCalledTimes(1);
	});
});
