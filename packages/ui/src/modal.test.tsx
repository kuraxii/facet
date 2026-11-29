// @vitest-environment jsdom
/**
 * 模态弹层退场挂载测试：关闭时先挂 `data-closing="true"` 播放退场动画，结束后再关闭与卸载。
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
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

afterEach(() => {
	vi.useRealTimers();
	document.documentElement.style.removeProperty("--dur-slow");
	act(() => root?.unmount());
	root = undefined;
	container?.remove();
	container = undefined;
});

describe("Modal 退场动画与挂载", () => {
	it("带 --dur-slow 时先保留 dialog 打开并挂 data-closing，播完后才卸载", () => {
		vi.useFakeTimers();
		document.documentElement.style.setProperty("--dur-slow", "180ms");

		renderHost(true);
		const dialog = container?.querySelector<HTMLDialogElement>("dialog.dialog");
		expect(dialog?.open).toBe(true);
		expect(dialog?.getAttribute("data-closing")).toBeNull();

		renderHost(false);
		expect(dialog?.isConnected).toBe(true);
		expect(dialog?.open).toBe(true);
		expect(dialog?.getAttribute("data-closing")).toBe("true");

		act(() => {
			vi.advanceTimersByTime(179);
		});
		expect(container?.querySelector("dialog")).toBe(dialog);

		act(() => {
			vi.advanceTimersByTime(30);
		});
		expect(container?.querySelector("dialog")).toBeNull();
	});

	it("嵌套 Modal 中点击内层元素（即使坐标超出外层矩形）不会误关外层 Modal", () => {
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

		const dialogs = container.querySelectorAll<HTMLDialogElement>("dialog.dialog");
		expect(dialogs.length).toBe(2);
		const [outerDialog, innerDialog] = Array.from(dialogs);
		if (outerDialog === undefined || innerDialog === undefined) {
			throw new Error("expected outer and inner dialogs");
		}
		const input = innerDialog.querySelector("input");
		if (input === null) {
			throw new Error("expected inner input");
		}

		// 模拟外层弹层只占 y: 100..500，而内层输入落在外层矩形之外（y: 30）
		vi.spyOn(outerDialog, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 600, 400));
		vi.spyOn(innerDialog, "getBoundingClientRect").mockReturnValue(new DOMRect(140, 10, 520, 600));

		const dispatchPointer = (target: EventTarget, type: string, clientX: number, clientY: number) => {
			const event = new Event(type, { bubbles: true });
			Object.defineProperty(event, "clientX", { value: clientX });
			Object.defineProperty(event, "clientY", { value: clientY });
			target.dispatchEvent(event);
		};

		act(() => {
			dispatchPointer(input, "pointerdown", 200, 30);
			dispatchPointer(input, "pointerup", 200, 30);
		});

		expect(outerClose).not.toHaveBeenCalled();
		expect(innerClose).not.toHaveBeenCalled();

		// 点击内层遮罩只关闭内层，不关闭外层
		act(() => {
			dispatchPointer(innerDialog, "pointerdown", 10, 10);
			dispatchPointer(innerDialog, "pointerup", 10, 10);
		});

		expect(innerClose).toHaveBeenCalledTimes(1);
		expect(outerClose).not.toHaveBeenCalled();
	});
});
