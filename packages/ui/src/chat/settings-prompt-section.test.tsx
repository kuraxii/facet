// @vitest-environment jsdom
/**
 * 设置页的系统提示词分节：读写用户级 AGENTS.md。
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import type { SettingsDataSource } from "./settings-data-source.ts";
import { PromptSection } from "./settings-prompt-section.tsx";

function fakeData(
	options: {
		content?: string;
		load?: () => Promise<{ content: string; path: string }>;
		save?: (content: string) => Promise<{ content: string; path: string }>;
	} = {},
): SettingsDataSource {
	const path = "/agent/AGENTS.md";
	const off = async (): Promise<never> => {
		throw new Error("不该调用");
	};
	return {
		loadAgentsPrompt: options.load ?? (async () => ({ content: options.content ?? "", path })),
		saveAgentsPrompt: options.save ?? (async (content) => ({ content, path })),
		loadSettings: off,
		saveSettings: off,
		loadAgentDefaults: off,
		saveAgentDefaults: off,
		loadProviders: async () => [],
		loadModels: async () => [],
		loadTerminalProfiles: async () => [],
		saveCredential: off,
		deleteCredential: off,
		providerLogin: () => undefined,
		subscribeProviderLogin: () => () => {},
		startProviderLogin: off,
		respondProviderLogin: off,
		cancelProviderLogin: off,
		fetchProviderModels: off,
		listCustomProviders: async () => [],
		saveCustomProvider: off,
		removeCustomProvider: off,
		testModel: off,
		diagnostics: async () => "",
		saveText: async () => false,
	};
}

let unmount: (() => void) | undefined;

beforeAll(() => {
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
	act(() => unmount?.());
	unmount = undefined;
	document.body.innerHTML = "";
});

async function settle(): Promise<void> {
	await act(async () => {
		await Promise.resolve();
	});
}

function mount(data: SettingsDataSource): { container: HTMLDivElement } {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	act(() => {
		root.render(
			<I18nProvider language="zh-CN">
				<PromptSection data={data} />
			</I18nProvider>,
		);
	});
	unmount = () => root.unmount();
	return { container };
}

describe("指令分节", () => {
	it("加载用户级 AGENTS.md，显示路径与多行输入框", async () => {
		const view = mount(fakeData({ content: "只用中文回答" }));
		await settle();
		const textarea = view.container.querySelector("textarea");
		expect(view.container.textContent).toContain("全局指令");
		expect(view.container.textContent).toContain("/agent/AGENTS.md");
		expect(textarea?.getAttribute("aria-label")).toBe("全局指令");
		expect(textarea?.value).toBe("只用中文回答");
	});

	it("编辑后点右侧强调色按钮把改动写回 AGENTS.md", async () => {
		const saved: string[] = [];
		const view = mount(
			fakeData({
				content: "旧内容",
				save: async (content) => {
					saved.push(content);
					return { content, path: "/agent/AGENTS.md" };
				},
			}),
		);
		await settle();
		const textarea = view.container.querySelector("textarea");
		const button = [...view.container.querySelectorAll<HTMLButtonElement>("button")].find(
			(item) => item.textContent === "保存指令",
		);
		expect(textarea).not.toBeNull();
		expect(button?.getAttribute("data-variant")).toBe("primary");
		expect(button?.disabled).toBe(true);
		if (textarea !== null) {
			act(() => {
				const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
				setter?.call(textarea, "新内容");
				textarea.dispatchEvent(new Event("input", { bubbles: true }));
			});
		}
		expect(button?.disabled).toBe(false);
		act(() => button?.click());
		await settle();
		expect(saved).toEqual(["新内容"]);
	});
});
