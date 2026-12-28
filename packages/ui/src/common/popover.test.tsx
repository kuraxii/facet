// @vitest-environment jsdom
/**
 * 通用锚点弹层原语单测。
 *
 * 覆盖打开/退场 `data-closing`、`Escape` 逐层关闭、外点点击关闭（排除触发器与弹层自身）、
 * `as="fieldset"` 语义与 CSS Anchor `positionAnchor` 样式合并。
 */
import { act, createRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pageLayerStack } from "../layer-stack.ts";
import { Popover } from "./Popover.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLDivElement | undefined;

function mount(node: ReactNode): HTMLDivElement {
	if (container === undefined) {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	}
	act(() => {
		root?.render(node);
	});
	return container;
}

afterEach(() => {
	vi.useRealTimers();
	document.documentElement.style.removeProperty("--dur-fast");
	if (root !== undefined) {
		act(() => {
			root?.unmount();
		});
		root = undefined;
	}
	container?.remove();
	container = undefined;
	pageLayerStack.clear();
});

describe("Popover 通用锚点弹层", () => {
	it("未打开时不挂载节点，打开后 Portal 到 body 并挂 anchor", () => {
		mount(
			<Popover open={false} onClose={() => {}} role="menu" aria-label="菜单">
				<span>item</span>
			</Popover>,
		);
		expect(document.body.querySelector('[role="menu"]')).toBeNull();

		mount(
			<Popover
				open
				onClose={() => {}}
				anchorName="--demo-anchor"
				role="menu"
				aria-label="菜单"
				className="demo-pop"
			>
				<span>item</span>
			</Popover>,
		);
		const pop = document.body.querySelector<HTMLElement>('[role="menu"]');
		expect(pop).not.toBeNull();
		expect(pop?.className).toBe("menu-pop demo-pop");
		expect(pop?.style.getPropertyValue("position-anchor")).toBe("--demo-anchor");
	});

	it("支持 Escape 关闭与外点关闭（排除触发器和弹层自身）", () => {
		const onClose = vi.fn();
		const triggerRef = createRef<HTMLButtonElement>();
		const host = mount(
			<>
				<button type="button" ref={triggerRef}>
					trigger
				</button>
				<button type="button" data-testid="outside">
					outside
				</button>
				<Popover open onClose={onClose} triggerRef={triggerRef} role="menu" aria-label="菜单">
					<button type="button" data-testid="inside">
						inside
					</button>
				</Popover>
			</>,
		);
		const pop = document.body.querySelector<HTMLElement>('[role="menu"]');
		const inside = pop?.querySelector<HTMLElement>('[data-testid="inside"]');
		const trigger = triggerRef.current;
		const outside = host.querySelector<HTMLElement>('[data-testid="outside"]');

		act(() => {
			inside?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
			trigger?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
		});
		expect(onClose).not.toHaveBeenCalled();

		act(() => {
			outside?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
		});
		expect(onClose).toHaveBeenCalledWith(false);

		onClose.mockClear();
		act(() => {
			pop?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
		});
		expect(onClose).toHaveBeenCalledWith(true);
	});

	it("支持 as=fieldset 与关闭时 data-closing 退场", () => {
		vi.useFakeTimers();
		document.documentElement.style.setProperty("--dur-fast", "120ms");
		mount(
			<Popover open onClose={() => {}} as="fieldset" id="levels" aria-label="档位">
				<legend>levels</legend>
			</Popover>,
		);
		const field = document.body.querySelector<HTMLFieldSetElement>("fieldset#levels");
		expect(field).not.toBeNull();
		expect(field?.hasAttribute("data-closing")).toBe(false);

		mount(
			<Popover open={false} onClose={() => {}} as="fieldset" id="levels" aria-label="档位">
				<legend>levels</legend>
			</Popover>,
		);
		expect(document.body.querySelector("fieldset#levels")?.getAttribute("data-closing")).toBe("true");

		act(() => {
			vi.advanceTimersByTime(160);
		});
		expect(document.body.querySelector("fieldset#levels")).toBeNull();
	});
});
