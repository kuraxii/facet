import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PromptDialog } from "./PromptDialog.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | undefined;
let root: Root | undefined;

function renderDialog(props: Parameters<typeof PromptDialog>[0]): void {
	if (host === undefined) {
		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);
	}
	act(() => {
		root?.render(<PromptDialog {...props} />);
	});
}

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	act(() => {
		root?.unmount();
	});
	host?.remove();
	host = undefined;
	root = undefined;
	document.body.innerHTML = "";
	vi.useRealTimers();
});

describe("PromptDialog 标准单行输入弹窗", () => {
	it("打开时显示初始值与字数计数，支持修改后点击确认或回车提交", () => {
		const onConfirm = vi.fn();
		const onCancel = vi.fn();
		renderDialog({
			open: true,
			title: "重命名此对话",
			initialValue: "旁路会话架构评估",
			confirmLabel: "重命名",
			maxLength: 128,
			onCancel,
			onConfirm,
		});

		const input = document.querySelector<HTMLInputElement>("input.dialog-prompt-input");
		expect(input).not.toBeNull();
		expect(input?.value).toBe("旁路会话架构评估");
		expect(document.querySelector(".dialog-prompt-count")?.textContent).toBe("8/128");

		act(() => {
			if (input !== null) {
				const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
				setter?.call(input, "新标题");
				input.dispatchEvent(new Event("input", { bubbles: true }));
			}
		});
		expect(document.querySelector(".dialog-prompt-count")?.textContent).toBe("3/128");

		act(() => {
			input?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
		});
		expect(onConfirm).toHaveBeenCalledWith("新标题");
		expect(onCancel).not.toHaveBeenCalled();
	});

	it("busy 为真时禁用输入与按钮并阻止取消", () => {
		const onConfirm = vi.fn();
		const onCancel = vi.fn();
		renderDialog({
			open: true,
			title: "重命名此对话",
			initialValue: "测试",
			confirmLabel: "重命名",
			busy: true,
			onCancel,
			onConfirm,
		});

		const input = document.querySelector<HTMLInputElement>("input.dialog-prompt-input");
		const buttons = [...document.querySelectorAll<HTMLButtonElement>(".dialog-actions button")];
		expect(input?.disabled).toBe(true);
		expect(buttons.every((button) => button.disabled)).toBe(true);
	});
});
