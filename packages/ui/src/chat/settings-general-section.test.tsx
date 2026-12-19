/**
 * 设置通用分节里自动化调度设置分组的用例：读回并发上限，失焦保存并把返回值回填。
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { GeneralSection } from "./settings-general-section.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: Root;

beforeEach(() => {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
});

async function flush(): Promise<void> {
	await act(async () => {
		await Promise.resolve();
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
}

function setInputValue(input: HTMLInputElement, value: string): void {
	const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
	setter?.call(input, value);
	input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("GeneralSection 自动化分组", () => {
	it("读回并发上限，失焦时保存并回填返回值", async () => {
		const load = vi.fn(async () => ({ maxConcurrent: 4 }));
		const save = vi.fn(async (settings: { maxConcurrent: number }) => settings);
		act(() => {
			root.render(
				<I18nProvider language="zh-CN">
					<GeneralSection automationSettings={{ load, save }} />
				</I18nProvider>,
			);
		});
		await flush();
		expect(container.textContent).toContain("自动化");
		expect(container.textContent).toContain("并发运行数");
		const input = container.querySelector<HTMLInputElement>('input[aria-label="并发运行数"]');
		expect(input?.value).toBe("4");
		act(() => setInputValue(input as HTMLInputElement, "2"));
		act(() => input?.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
		await flush();
		expect(save).toHaveBeenCalledWith({ maxConcurrent: 2 });
		expect(input?.value).toBe("2");
	});

	it("保存失败时展示服务端的原话并保留输入", async () => {
		const save = vi.fn(async () => {
			throw new Error("maxConcurrent must be an integer between 1 and 16");
		});
		act(() => {
			root.render(
				<I18nProvider language="zh-CN">
					<GeneralSection automationSettings={{ load: async () => ({ maxConcurrent: 4 }), save }} />
				</I18nProvider>,
			);
		});
		await flush();
		const input = container.querySelector<HTMLInputElement>('input[aria-label="并发运行数"]');
		act(() => setInputValue(input as HTMLInputElement, "99"));
		act(() => input?.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
		await flush();
		expect(save).toHaveBeenCalledWith({ maxConcurrent: 99 });
		expect(container.textContent).toContain("maxConcurrent must be an integer between 1 and 16");
		expect(input?.value).toBe("99");
	});
});
