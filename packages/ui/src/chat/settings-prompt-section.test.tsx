// @vitest-environment jsdom
/**
 * 设置页的系统提示词分节：读写用户级 APPEND_SYSTEM.md 与 AGENTS.md。
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import type { SettingsDataSource } from "./settings-data-source.ts";
import { PromptSection } from "./settings-prompt-section.tsx";

function fakeData(
	options: {
		appendContent?: string;
		appendDefault?: string;
		appendPath?: string;
		agentsContent?: string;
		agentsDefault?: string;
		agentsPath?: string;
		piInstalled?: boolean;
		loadAppend?: () => Promise<{ content: string; path: string; defaultContent?: string }>;
		saveAppend?: (content: string) => Promise<{ content: string; path: string }>;
		loadAgents?: () => Promise<{
			content: string;
			path: string;
			defaultContent?: string;
			piInstalled?: boolean;
		}>;
		saveAgents?: (content: string) => Promise<{ content: string; path: string }>;
		syncAgents?: (content: string) => Promise<{ path: string }>;
	} = {},
): SettingsDataSource {
	const appendPath = options.appendPath ?? "/agent/APPEND_SYSTEM.md";
	const agentsPath = options.agentsPath ?? "/agent/AGENTS.md";
	const off = async (): Promise<never> => {
		throw new Error("不该调用");
	};
	return {
		loadAppendPrompt:
			options.loadAppend ??
			(async () => ({
				content: options.appendContent ?? "",
				path: appendPath,
				...(options.appendDefault === undefined ? {} : { defaultContent: options.appendDefault }),
			})),
		saveAppendPrompt: options.saveAppend ?? (async (content) => ({ content, path: appendPath })),
		loadAgentsPrompt:
			options.loadAgents ??
			(async () => ({
				content: options.agentsContent ?? "",
				path: agentsPath,
				...(options.agentsDefault === undefined ? {} : { defaultContent: options.agentsDefault }),
				piInstalled: options.piInstalled === true,
			})),
		saveAgentsPrompt: options.saveAgents ?? (async (content) => ({ content, path: agentsPath })),
		syncAgentsPromptToPi: options.syncAgents ?? (async () => ({ path: "/home/user/.pi/agent/AGENTS.md" })),
		loadSettings: off,
		saveSettings: off,
		loadAgentDefaults: off,
		saveAgentDefaults: off,
		loadProviders: async () => [],
		loadModels: async () => [],
		loadTerminalProfiles: async () => [],
		loadSkills: async () => [],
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

function setTextarea(textarea: HTMLTextAreaElement, value: string): void {
	act(() => {
		const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
		setter?.call(textarea, value);
		textarea.dispatchEvent(new Event("input", { bubbles: true }));
	});
}

function findButton(container: HTMLElement, label: string): HTMLButtonElement | undefined {
	return [...container.querySelectorAll<HTMLButtonElement>("button")].find(
		(item) => item.textContent === label,
	);
}

function findButtons(container: HTMLElement, label: string): HTMLButtonElement[] {
	return [...container.querySelectorAll<HTMLButtonElement>("button")].filter(
		(item) => item.textContent === label,
	);
}

describe("指令分节", () => {
	it("同时加载 APPEND_SYSTEM.md 与 AGENTS.md，显示各自路径与多行输入框", async () => {
		const view = mount(fakeData({ appendContent: "系统提示内容", agentsContent: "只用中文回答" }));
		await settle();
		const text = view.container.textContent ?? "";
		expect(text).toContain("系统提示词");
		expect(text).toContain("全局指令");
		expect(text).toContain("/agent/APPEND_SYSTEM.md");
		expect(text).toContain("/agent/AGENTS.md");
		const appendBox = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="系统提示词"]');
		const agentsBox = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="全局指令"]');
		expect(appendBox?.value).toBe("系统提示内容");
		expect(agentsBox?.value).toBe("只用中文回答");
	});

	it("未安装 pi 时不显示同步到 pi 按钮", async () => {
		const view = mount(fakeData({ agentsContent: "指令", piInstalled: false }));
		await settle();
		expect(findButton(view.container, "同步到 pi")).toBeUndefined();
	});

	it("安装 pi 时显示同步到 pi 按钮，并同步当前内容", async () => {
		const savedAgents: string[] = [];
		const synced: string[] = [];
		const view = mount(
			fakeData({
				agentsContent: "旧指令",
				piInstalled: true,
				saveAgents: async (content) => {
					savedAgents.push(content);
					return { content, path: "/agent/AGENTS.md" };
				},
				syncAgents: async (content) => {
					synced.push(content);
					return { path: "/home/user/.pi/agent/AGENTS.md" };
				},
			}),
		);
		await settle();
		const syncButton = findButton(view.container, "同步到 pi");
		expect(syncButton).toBeDefined();
		const agentsBox = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="全局指令"]');
		expect(agentsBox).not.toBeNull();
		if (agentsBox !== null) {
			setTextarea(agentsBox, "新指令");
		}
		act(() => syncButton?.click());
		await settle();
		expect(savedAgents).toEqual(["新指令"]);
		expect(synced).toEqual(["新指令"]);
	});

	it("编辑后各卡片把改动写回对应文件", async () => {
		const savedAppend: string[] = [];
		const savedAgents: string[] = [];
		const view = mount(
			fakeData({
				appendContent: "旧系统提示",
				agentsContent: "旧指令",
				saveAppend: async (content) => {
					savedAppend.push(content);
					return { content, path: "/agent/APPEND_SYSTEM.md" };
				},
				saveAgents: async (content) => {
					savedAgents.push(content);
					return { content, path: "/agent/AGENTS.md" };
				},
			}),
		);
		await settle();
		const appendBox = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="系统提示词"]');
		const agentsBox = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="全局指令"]');
		const saveButtons = findButtons(view.container, "保存");
		const appendButton = saveButtons[0];
		const agentsButton = saveButtons[1];
		expect(appendBox).not.toBeNull();
		expect(agentsBox).not.toBeNull();
		expect(appendButton?.getAttribute("data-variant")).toBe("primary");
		expect(appendButton?.disabled).toBe(true);
		expect(agentsButton?.disabled).toBe(true);
		if (appendBox !== null) {
			setTextarea(appendBox, "新系统提示");
		}
		if (agentsBox !== null) {
			setTextarea(agentsBox, "新指令");
		}
		expect(appendButton?.disabled).toBe(false);
		expect(agentsButton?.disabled).toBe(false);
		act(() => appendButton?.click());
		await settle();
		act(() => agentsButton?.click());
		await settle();
		expect(savedAppend).toEqual(["新系统提示"]);
		expect(savedAgents).toEqual(["新指令"]);
	});

	it("内容已等于默认值时恢复默认按钮置灰，编辑后可用", async () => {
		const view = mount(
			fakeData({
				appendContent: "默认系统提示",
				appendDefault: "默认系统提示",
				agentsContent: "自定义指令",
				agentsDefault: "默认指令",
			}),
		);
		await settle();
		const resetButtons = findButtons(view.container, "恢复默认");
		expect(resetButtons).toHaveLength(2);
		expect(resetButtons[0]?.disabled).toBe(true);
		expect(resetButtons[1]?.disabled).toBe(false);
		const appendBox = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="系统提示词"]');
		if (appendBox !== null) {
			setTextarea(appendBox, "改过的系统提示");
		}
		expect(resetButtons[0]?.disabled).toBe(false);
	});

	it("点击恢复默认弹出确认框，取消不写入，确认后覆盖为默认值", async () => {
		const savedAppend: string[] = [];
		const savedAgents: string[] = [];
		const view = mount(
			fakeData({
				appendContent: "用户系统提示",
				appendDefault: "默认系统提示",
				agentsContent: "用户指令",
				agentsDefault: "默认指令",
				saveAppend: async (content) => {
					savedAppend.push(content);
					return { content, path: "/agent/APPEND_SYSTEM.md" };
				},
				saveAgents: async (content) => {
					savedAgents.push(content);
					return { content, path: "/agent/AGENTS.md" };
				},
			}),
		);
		await settle();
		const resetButtons = findButtons(view.container, "恢复默认");
		act(() => resetButtons[0]?.click());
		await settle();
		const dialog = document.body.querySelector<HTMLElement>(".is-confirm");
		expect(dialog).not.toBeNull();
		expect(dialog?.textContent).toContain("恢复默认系统提示词");
		const cancelBtn = dialog ? findButton(dialog, "取消") : undefined;
		act(() => cancelBtn?.click());
		await settle();
		expect(savedAppend).toEqual([]);

		act(() => resetButtons[0]?.click());
		await settle();
		const confirmAppend = document.body.querySelector<HTMLElement>(".is-confirm");
		act(() => (confirmAppend ? findButton(confirmAppend, "恢复默认") : undefined)?.click());
		await settle();
		expect(savedAppend).toEqual(["默认系统提示"]);
		const appendBox = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="系统提示词"]');
		expect(appendBox?.value).toBe("默认系统提示");
		expect(resetButtons[0]?.disabled).toBe(true);

		act(() => resetButtons[1]?.click());
		await settle();
		const confirmAgents = document.body.querySelector<HTMLElement>(".is-confirm");
		act(() => (confirmAgents ? findButton(confirmAgents, "恢复默认") : undefined)?.click());
		await settle();
		expect(savedAgents).toEqual(["默认指令"]);
		const agentsBox = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="全局指令"]');
		expect(agentsBox?.value).toBe("默认指令");
		expect(resetButtons[1]?.disabled).toBe(true);
	});

	it("恢复默认写入失败时弹窗保持打开并展示错误", async () => {
		const view = mount(
			fakeData({
				appendContent: "用户系统提示",
				appendDefault: "默认系统提示",
				saveAppend: async () => {
					throw new Error("disk full");
				},
			}),
		);
		await settle();
		const resetButton = findButtons(view.container, "恢复默认")[0];
		act(() => resetButton?.click());
		await settle();
		const dialog = document.body.querySelector<HTMLElement>(".is-confirm");
		act(() => (dialog ? findButton(dialog, "恢复默认") : undefined)?.click());
		await settle();
		const openDialog = document.body.querySelector<HTMLElement>(".is-confirm");
		expect(openDialog).not.toBeNull();
		expect(openDialog?.textContent).toContain("disk full");
	});
});
