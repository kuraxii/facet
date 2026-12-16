// @vitest-environment jsdom
/**
 * FontAutocomplete 只读字体选择器交互测试。
 *
 * 覆盖：不可编辑输入（纯按钮触发）、默认值直接以常规文案显示「Default」、首项为默认且带勾选、
 * 点击或键盘上下键/首字母跳选提交选中项、Escape 仅关下拉、以及实时预览与关闭还原。
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { pageLayerStack } from "../layer-stack.ts";
import { FontAutocomplete, type FontAutocompleteProps } from "./FontAutocomplete.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SAMPLE_FONTS = ["Maple Mono NF", "Fira Code", "JetBrains Mono", "PingFang SC", "Source Code Pro"];

let root: Root | undefined;
let container: HTMLDivElement | undefined;

function renderPicker(overrides: Partial<FontAutocompleteProps> = {}) {
	const onChange = vi.fn();
	const onRequestSuggestions = vi.fn();
	const onPreviewFontFamily = vi.fn();
	if (container === undefined) {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	}
	act(() => {
		root?.render(
			<I18nProvider language="en">
				<FontAutocomplete
					value=""
					suggestions={SAMPLE_FONTS}
					defaultOptionLabel="Default"
					ariaLabel="Code font"
					onChange={onChange}
					onRequestSuggestions={onRequestSuggestions}
					onPreviewFontFamily={onPreviewFontFamily}
					{...overrides}
				/>
			</I18nProvider>,
		);
	});
	return { onChange, onRequestSuggestions, onPreviewFontFamily };
}

afterEach(() => {
	act(() => root?.unmount());
	root = undefined;
	container?.remove();
	container = undefined;
	pageLayerStack.clear();
});

describe("FontAutocomplete", () => {
	it("只读触发器不渲染文本框或清除按钮，默认值直接显示 Default 且列表首项为 Default", () => {
		const { onChange, onRequestSuggestions } = renderPicker({ value: "" });
		expect(document.querySelector("input")).toBeNull();
		const trigger = document.querySelector('button[role="combobox"]') as HTMLButtonElement;
		expect(trigger.textContent).toBe("Default");

		act(() => {
			trigger.click();
		});
		expect(onRequestSuggestions).toHaveBeenCalledTimes(1);
		const options = Array.from(document.querySelectorAll('[role="option"]'));
		expect(options).toHaveLength(SAMPLE_FONTS.length + 1);
		expect(options[0]?.textContent).toBe("Default");
		expect(options[0]?.className).toContain("is-selected");

		act(() => {
			(options[2] as HTMLButtonElement).click();
		});
		expect(onChange).toHaveBeenCalledWith("Fira Code");
	});

	it("可通过点击列表首项 Default 恢复为空串", () => {
		const { onChange } = renderPicker({ value: "Fira Code" });
		const trigger = document.querySelector('button[role="combobox"]') as HTMLButtonElement;
		expect(trigger.textContent).toBe("Fira Code");

		act(() => {
			trigger.click();
		});
		const options = Array.from(document.querySelectorAll('[role="option"]'));
		act(() => {
			(options[0] as HTMLButtonElement).click();
		});
		expect(onChange).toHaveBeenCalledWith("");
	});

	it("支持首字母跳选、ArrowDown 与 Enter 提交，Escape 仅关下拉并还原预览", () => {
		const { onChange, onPreviewFontFamily } = renderPicker({ value: "Maple Mono NF" });
		const trigger = document.querySelector('button[role="combobox"]') as HTMLButtonElement;

		act(() => {
			trigger.click();
		});
		act(() => {
			trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true }));
		});
		expect(onPreviewFontFamily).toHaveBeenLastCalledWith("JetBrains Mono");

		act(() => {
			trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
		});
		expect(document.querySelector('[role="listbox"]')).toBeNull();
		expect(onChange).not.toHaveBeenCalled();
		expect(onPreviewFontFamily).toHaveBeenLastCalledWith(null);

		act(() => {
			trigger.click();
		});
		act(() => {
			trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
		});
		act(() => {
			trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
		});
		expect(onChange).toHaveBeenCalledWith("Fira Code");
	});
});
