// @vitest-environment jsdom
/**
 * ThemeSelect 交互测试。
 *
 * 覆盖分组下拉展开、搜索过滤、点击与键盘选择、Escape 收起。
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pageLayerStack } from "../layer-stack.ts";
import { ThemeSelect, type ThemeSelectGroup } from "./ThemeSelect.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const GROUPS: readonly ThemeSelectGroup[] = [
	{
		key: "builtin",
		heading: "Built-in",
		options: [
			{ value: "builtin-light", label: "Built-in Light", background: "#ffffff", accent: "#0969da" },
			{ value: "builtin-dark", label: "Built-in Dark", background: "#0d1117", accent: "#1f6feb" },
		],
	},
	{
		key: "github",
		heading: "GitHub Themes",
		options: [
			{
				value: "orca-github-dark-default",
				label: "GitHub Dark Default",
				background: "#0d1117",
				accent: "#1f6feb",
			},
		],
	},
];

let root: Root | undefined;
let container: HTMLDivElement | undefined;

function renderSelect(value = "builtin-dark") {
	const onChange = vi.fn();
	if (container === undefined) {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	}
	act(() => {
		root?.render(
			<ThemeSelect
				value={value}
				groups={GROUPS}
				onChange={onChange}
				ariaLabel="Dark theme"
				searchPlaceholder="Search themes"
				emptyText="No matching themes"
			/>,
		);
	});
	return { onChange };
}

afterEach(() => {
	act(() => root?.unmount());
	root = undefined;
	container?.remove();
	container = undefined;
	pageLayerStack.clear();
});

describe("ThemeSelect", () => {
	it("点击展开分组并点击选项", () => {
		const { onChange } = renderSelect();
		const trigger = document.querySelector('button[role="combobox"]') as HTMLButtonElement;
		expect(trigger.textContent).toContain("Built-in Dark");

		act(() => {
			trigger.click();
		});
		expect(document.querySelectorAll('[role="option"]')).toHaveLength(3);
		expect(document.body.textContent).toContain("GitHub Themes");
		const option = Array.from(document.querySelectorAll('[role="option"]')).find(
			(element) => element.textContent?.includes("GitHub Dark Default") === true,
		) as HTMLButtonElement;
		act(() => {
			option.click();
		});
		expect(onChange).toHaveBeenCalledWith("orca-github-dark-default");
	});

	it("搜索过滤选项，无匹配时显示空态", () => {
		renderSelect();
		const trigger = document.querySelector('button[role="combobox"]') as HTMLButtonElement;
		act(() => {
			trigger.click();
		});
		const input = document.querySelector(".set-theme-search-input") as HTMLInputElement;
		act(() => {
			const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
			setter?.call(input, "github");
			input.dispatchEvent(new Event("input", { bubbles: true }));
		});
		expect(document.querySelectorAll('[role="option"]')).toHaveLength(1);
		act(() => {
			const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
			setter?.call(input, "nothing");
			input.dispatchEvent(new Event("input", { bubbles: true }));
		});
		expect(document.querySelectorAll('[role="option"]')).toHaveLength(0);
		expect(document.body.textContent).toContain("No matching themes");
	});

	it("支持方向键与回车选择，Escape 收起", () => {
		const { onChange } = renderSelect("builtin-light");
		const trigger = document.querySelector('button[role="combobox"]') as HTMLButtonElement;
		act(() => {
			trigger.dispatchEvent(
				new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
			);
		});
		expect(document.querySelector('[role="listbox"]')).not.toBeNull();
		const input = document.querySelector(".set-theme-search-input") as HTMLInputElement;
		act(() => {
			input.dispatchEvent(
				new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
			);
		});
		act(() => {
			input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
		});
		expect(onChange).toHaveBeenCalledWith("builtin-dark");
		act(() => {
			trigger.dispatchEvent(
				new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
			);
		});
		const reopenedInput = document.querySelector(".set-theme-search-input") as HTMLInputElement;
		act(() => {
			reopenedInput.dispatchEvent(
				new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
			);
		});
		expect(document.querySelector('[role="listbox"]')).toBeNull();
	});

	it("带退场时长时保留菜单并标记 data-closing，播完后卸载", () => {
		vi.useFakeTimers();
		document.documentElement.style.setProperty("--dur-fast", "120ms");
		renderSelect();
		const trigger = document.querySelector('button[role="combobox"]') as HTMLButtonElement;
		act(() => {
			trigger.click();
		});
		const menu = document.querySelector(".set-theme-menu");
		expect(menu?.classList.contains("menu-pop")).toBe(true);

		act(() => {
			trigger.click();
		});
		expect(document.querySelector(".set-theme-menu")?.getAttribute("data-closing")).toBe("true");

		act(() => {
			vi.advanceTimersByTime(150);
		});
		expect(document.querySelector(".set-theme-menu")).toBeNull();
		vi.useRealTimers();
		document.documentElement.style.removeProperty("--dur-fast");
	});
});
