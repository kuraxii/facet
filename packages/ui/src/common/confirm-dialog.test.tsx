// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { pageLayerStack } from "../layer-stack.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLDivElement | undefined;

function renderDialog(props: Parameters<typeof ConfirmDialog>[0]): void {
	if (container === undefined) {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	}
	act(() => {
		root?.render(<ConfirmDialog {...props} />);
	});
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

describe("ConfirmDialog 标准确认弹窗", () => {
	it("未打开时不挂载节点", () => {
		renderDialog({
			open: false,
			title: "确认操作",
			description: "将修改当前状态。",
			confirmLabel: "继续",
			onCancel: () => {},
			onConfirm: () => {},
		});
		expect(document.body.querySelector("dialog.dialog")).toBeNull();
	});

	it("caution 档位左取消自动聚焦、右次按钮确认，且不渲染关闭图标", () => {
		const onCancel = vi.fn();
		const onConfirm = vi.fn();
		renderDialog({
			open: true,
			title: "切换分支",
			description: "存在未提交改动。",
			confirmLabel: "继续切换",
			onCancel,
			onConfirm,
		});

		const dialog = document.body.querySelector<HTMLDialogElement>("dialog.dialog.is-narrow.is-confirm");
		expect(dialog).not.toBeNull();
		expect(dialog?.querySelector(".dialog-close")).toBeNull();
		const buttons = [...(dialog?.querySelectorAll<HTMLButtonElement>(".dialog-actions button") ?? [])];
		expect(buttons.map((btn) => btn.textContent?.trim())).toEqual(["Cancel", "继续切换"]);
		expect(buttons[0]?.getAttribute("data-variant")).toBe("ghost");
		expect(buttons[0]?.getAttribute("data-size")).toBe("md");
		expect(buttons[1]?.getAttribute("data-variant")).toBe("secondary");
		expect(buttons[1]?.getAttribute("data-size")).toBe("md");
		expect(document.activeElement).toBe(buttons[0]);

		act(() => buttons[0]?.click());
		expect(onCancel).toHaveBeenCalledTimes(1);
		act(() => buttons[1]?.click());
		expect(onConfirm).toHaveBeenCalledTimes(1);
	});

	it("danger 档位左幽灵取消自动聚焦、右危险按钮", () => {
		renderDialog({
			open: true,
			tone: "danger",
			title: "退出登录？",
			description: "退出后需重新登录。",
			confirmLabel: "退出登录",
			onCancel: () => {},
			onConfirm: () => {},
		});

		const buttons = [
			...(document.body.querySelectorAll<HTMLButtonElement>("dialog.dialog .dialog-actions button") ?? []),
		];
		expect(buttons.map((btn) => btn.textContent?.trim())).toEqual(["Cancel", "退出登录"]);
		expect(buttons[0]?.getAttribute("data-variant")).toBe("ghost");
		expect(buttons[0]?.getAttribute("data-size")).toBe("md");
		expect(buttons[1]?.getAttribute("data-variant")).toBe("danger");
		expect(buttons[1]?.getAttribute("data-size")).toBe("md");
		expect(document.activeElement).toBe(buttons[0]);
	});

	it("default 档位左幽灵取消、右确认高亮并自动聚焦", () => {
		renderDialog({
			open: true,
			tone: "default",
			title: "应用更改",
			description: "将立即生效。",
			confirmLabel: "确认",
			onCancel: () => {},
			onConfirm: () => {},
		});

		const buttons = [
			...(document.body.querySelectorAll<HTMLButtonElement>("dialog.dialog .dialog-actions button") ?? []),
		];
		expect(buttons.map((btn) => btn.textContent?.trim())).toEqual(["Cancel", "确认"]);
		expect(buttons[0]?.getAttribute("data-variant")).toBe("ghost");
		expect(buttons[0]?.getAttribute("data-size")).toBe("md");
		expect(buttons[1]?.getAttribute("data-variant")).toBe("primary");
		expect(buttons[1]?.getAttribute("data-size")).toBe("md");
		expect(document.activeElement).toBe(buttons[1]);
	});

	it("包在 I18nProvider 下自动使用本地化取消文案", () => {
		if (container === undefined) {
			container = document.createElement("div");
			document.body.appendChild(container);
			root = createRoot(container);
		}
		act(() => {
			root?.render(
				<I18nProvider language="zh-CN">
					<ConfirmDialog
						open
						title="切换分支"
						description="存在未提交改动。"
						confirmLabel="继续切换"
						onCancel={() => {}}
						onConfirm={() => {}}
					/>
				</I18nProvider>,
			);
		});
		const buttons = [
			...(document.body.querySelectorAll<HTMLButtonElement>("dialog.dialog .dialog-actions button") ?? []),
		];
		expect(buttons.map((btn) => btn.textContent?.trim())).toEqual(["取消", "继续切换"]);
	});

	it("busy 状态禁用按钮并拦截 Esc 关闭，退场期间保留原文", () => {
		vi.useFakeTimers();
		document.documentElement.style.setProperty("--dur-slow", "180ms");
		const onCancel = vi.fn();

		renderDialog({
			open: true,
			title: "切换分支",
			description: "保留退场内容",
			confirmLabel: "继续切换",
			busy: true,
			error: "conflict",
			onCancel,
			onConfirm: () => {},
		});

		const dialog = document.body.querySelector<HTMLDialogElement>("dialog.dialog");
		expect(dialog?.querySelector(".dialog-error")?.textContent).toBe("conflict");
		for (const btn of dialog?.querySelectorAll<HTMLButtonElement>(".dialog-actions button") ?? []) {
			expect(btn.disabled).toBe(true);
		}
		act(() => {
			dialog?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
		});
		expect(onCancel).not.toHaveBeenCalled();

		renderDialog({
			open: false,
			title: "",
			description: "",
			confirmLabel: "",
			onCancel,
			onConfirm: () => {},
		});
		expect(document.body.querySelector(".dialog-body")?.textContent).toBe("保留退场内容");

		act(() => {
			vi.advanceTimersByTime(220);
		});
		expect(document.body.querySelector("dialog.dialog")).toBeNull();
	});
});
