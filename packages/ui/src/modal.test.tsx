// @vitest-environment jsdom
/**
 * 模态弹层与页面层级栈集成测试：
 * - Portal 到 `document.body` 的 `.modal-layer` 与独立遮罩 `.modal-scrim`；
 * - 退场时先挂 `data-closing="true"` 播放动画，结束后再卸载；
 * - 背景 `inert` 隔离与焦点还原；
 * - 嵌套 Modal、弹层内部浮窗（如思考档位菜单）的遮罩点击与 `Escape` 逐层关闭。
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProviderThinkingLevels } from "./chat/ProviderThinkingLevels.tsx";
import { pageLayerStack } from "./layer-stack.ts";
import { Modal, useModalPresence } from "./modal.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLDivElement | undefined;

function Host({ open }: { open: boolean }) {
	const mounted = useModalPresence(open);
	if (!mounted) {
		return null;
	}
	return (
		<Modal open={open} onClose={() => {}} label="设置">
			content
		</Modal>
	);
}

function renderHost(open: boolean): void {
	if (container === undefined) {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	}
	act(() => {
		root?.render(<Host open={open} />);
	});
}

function dispatchPointer(target: EventTarget, type: string, clientX = 0, clientY = 0): void {
	const event = new Event(type, { bubbles: true });
	Object.defineProperty(event, "clientX", { value: clientX });
	Object.defineProperty(event, "clientY", { value: clientY });
	target.dispatchEvent(event);
}

afterEach(() => {
	vi.useRealTimers();
	document.documentElement.style.removeProperty("--dur-slow");
	act(() => root?.unmount());
	root = undefined;
	container?.remove();
	container = undefined;
	for (const slot of document.querySelectorAll(".modal-slot")) {
		slot.remove();
	}
	pageLayerStack.clear();
});

describe("Modal 页面层级与退场动画", () => {
	it("带 --dur-slow 时先保留 dialog 打开并挂 data-closing，播完后才卸载", () => {
		vi.useFakeTimers();
		document.documentElement.style.setProperty("--dur-slow", "180ms");

		renderHost(true);
		const dialog = document.querySelector<HTMLDialogElement>("dialog.dialog");
		expect(dialog?.open).toBe(true);
		expect(dialog?.getAttribute("data-closing")).toBeNull();
		expect(container?.inert).toBe(true);

		renderHost(false);
		expect(dialog?.isConnected).toBe(true);
		expect(dialog?.open).toBe(true);
		expect(dialog?.getAttribute("data-closing")).toBe("true");
		expect(container?.inert).toBe(false);

		act(() => {
			vi.advanceTimersByTime(179);
		});
		expect(document.querySelector("dialog")).toBe(dialog);

		act(() => {
			vi.advanceTimersByTime(30);
		});
		expect(document.querySelector("dialog")).toBeNull();
	});

	it("打开时聚焦弹层并在关闭后把焦点还给触发按钮", () => {
		const triggerHost = document.createElement("div");
		const opener = document.createElement("button");
		opener.type = "button";
		opener.textContent = "打开";
		triggerHost.appendChild(opener);
		document.body.appendChild(triggerHost);
		opener.focus();
		expect(document.activeElement).toBe(opener);

		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);

		act(() => {
			root?.render(
				<Modal open onClose={() => {}} label="设置">
					<input data-autofocus aria-label="名称" />
				</Modal>,
			);
		});
		expect(document.activeElement?.getAttribute("aria-label")).toBe("名称");
		expect(triggerHost.inert).toBe(true);

		act(() => {
			root?.unmount();
		});
		root = undefined;
		expect(triggerHost.inert).toBe(false);
		expect(document.activeElement).toBe(opener);
		triggerHost.remove();
	});

	it("嵌套 Modal 时下层被置为 inert，点内层遮罩与按 Escape 只关内层", () => {
		const outerClose = vi.fn();
		const innerClose = vi.fn();
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);

		act(() => {
			root?.render(
				<Modal open onClose={outerClose} label="外层">
					<Modal open onClose={innerClose} label="内层">
						<input aria-label="内层输入" />
					</Modal>
				</Modal>,
			);
		});

		const slots = [...document.querySelectorAll<HTMLElement>(".modal-slot")];
		expect(slots).toHaveLength(2);
		const [outerSlot, innerSlot] = slots;
		expect(outerSlot?.hasAttribute("inert")).toBe(true);
		expect(innerSlot?.hasAttribute("inert")).toBe(false);

		const innerInput = innerSlot?.querySelector("input");
		const innerScrim = innerSlot?.querySelector(".modal-scrim");
		if (innerInput === null || innerInput === undefined || innerScrim === null || innerScrim === undefined) {
			throw new Error("expected inner input and scrim");
		}

		// 点内层控件不关任何一层
		act(() => {
			dispatchPointer(innerInput, "pointerdown");
			dispatchPointer(innerInput, "pointerup");
		});
		expect(innerClose).not.toHaveBeenCalled();
		expect(outerClose).not.toHaveBeenCalled();

		// 从内层拖到遮罩外松手不关
		act(() => {
			dispatchPointer(innerInput, "pointerdown");
			dispatchPointer(innerScrim, "pointerup");
		});
		expect(innerClose).not.toHaveBeenCalled();

		// 点击内层遮罩只关内层
		act(() => {
			dispatchPointer(innerScrim, "pointerdown");
			dispatchPointer(innerScrim, "pointerup");
		});
		expect(innerClose).toHaveBeenCalledTimes(1);
		expect(outerClose).not.toHaveBeenCalled();

		// 按 Escape 只关栈顶内层（先真正收起再重开，确保重置退场锁）
		act(() => {
			root?.render(
				<Modal open onClose={outerClose} label="外层">
					<Modal open={false} onClose={innerClose} label="内层">
						<input aria-label="内层输入" />
					</Modal>
				</Modal>,
			);
		});
		act(() => {
			root?.render(
				<Modal open onClose={outerClose} label="外层">
					<Modal open onClose={innerClose} label="内层">
						<input aria-label="内层输入" />
					</Modal>
				</Modal>,
			);
		});
		const reopenedInput = document.querySelector<HTMLInputElement>('input[aria-label="内层输入"]');
		act(() => {
			reopenedInput?.dispatchEvent(
				new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
			);
		});
		expect(innerClose).toHaveBeenCalledTimes(2);
		expect(outerClose).not.toHaveBeenCalled();
	});

	it("弹层内部浮窗菜单点 high 与按 Escape 时不会误关所属 Modal", () => {
		const onClose = vi.fn();
		const onLevelsChange = vi.fn();
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);

		act(() => {
			root?.render(
				<Modal open onClose={onClose} label="提供方">
					<ProviderThinkingLevels
						levels={["off"]}
						onChange={onLevelsChange}
						label="思考档位"
						anchor="prov-levels-row-1"
					/>
				</Modal>,
			);
		});

		const trigger = document.querySelector<HTMLButtonElement>(".prov-levels-trigger");
		act(() => trigger?.click());

		const high = document.querySelector<HTMLInputElement>('[data-level="high"] input');
		if (high === null) {
			throw new Error("expected high checkbox in portal menu");
		}

		// 即使点击坐标超出 dialog 矩形（如菜单挂在下方），也不会误关 Modal
		act(() => {
			dispatchPointer(high, "pointerdown", 500, 900);
			dispatchPointer(high, "pointerup", 500, 900);
			high.click();
		});
		expect(onClose).not.toHaveBeenCalled();
		expect(onLevelsChange).toHaveBeenCalledWith(["off", "high"]);

		// 上方菜单开着时先点外侧遮罩只收起菜单，不丢弹窗草稿
		const scrim = document.querySelector<HTMLElement>(".modal-scrim");
		if (scrim === null) {
			throw new Error("expected modal scrim");
		}
		act(() => {
			dispatchPointer(scrim, "pointerdown");
			dispatchPointer(scrim, "pointerup");
		});
		expect(document.querySelector(".prov-levels-menu")).toBeNull();
		expect(onClose).not.toHaveBeenCalled();

		// 再点一次遮罩才关闭 Modal
		act(() => {
			dispatchPointer(scrim, "pointerdown");
			dispatchPointer(scrim, "pointerup");
		});
		expect(onClose).toHaveBeenCalledTimes(1);
	});
});
