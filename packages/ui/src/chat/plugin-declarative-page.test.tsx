/**
 * `PluginDeclarativePage` 原生声明式渲染、双栏导航、表单弹窗、确认删除、打开会话与轮询停止单测。
 */
import type { ModelInfo, PluginViewDocument } from "@facet/protocol";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { pageLayerStack } from "../layer-stack.ts";
import { PluginDeclarativePage } from "./plugin-declarative-page.tsx";
import type { PluginsDataSource } from "./plugins-data-source.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: Root;

beforeEach(() => {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(() => {
	vi.useRealTimers();
	act(() => root.unmount());
	container.remove();
	for (const slot of document.querySelectorAll(".modal-slot")) {
		slot.remove();
	}
	pageLayerStack.clear();
});

async function flush(): Promise<void> {
	for (let i = 0; i < 6; i += 1) {
		await act(async () => {
			await Promise.resolve();
		});
	}
}

function makeDoc(overrides: Partial<PluginViewDocument> = {}): PluginViewDocument {
	return {
		title: "IM 机器人",
		subtitle: "v0.1.0",
		nav: [
			{ id: "weixin", label: "微信", icon: "message-square", count: 1 },
			{ id: "feishu", label: "飞书", icon: "send", count: 0 },
		],
		activeNavId: "weixin",
		headerActions: [
			{
				id: "add-fs",
				label: "添加飞书",
				variant: "primary",
				openModal: {
					title: "添加飞书机器人",
					fields: [
						{ kind: "text", name: "name", label: "名称", defaultValue: "飞书机器人", required: true },
						{ kind: "text", name: "appId", label: "App ID", required: true },
					],
					submitLabel: "保存并连接",
					rpc: { method: "feishu.addBot" },
				},
			},
		],
		blocks: [
			{
				type: "card",
				id: "bot-1",
				header: {
					title: "我的微信",
					subtitle: "wx-1",
					statusTone: "ok",
					toggle: { checked: true, rpc: { method: "bot.toggle", params: { botId: "b1" } } },
				},
				rows: [
					{
						id: "dir",
						kind: "directory",
						label: "工作目录",
						value: "/old",
						buttonLabel: "选择目录",
						rpc: { method: "bot.update", params: { botId: "b1" } },
					},
					{
						id: "model",
						kind: "model",
						label: "默认模型",
						defaultLabel: "跟随默认模型",
						value: null,
						rpc: { method: "bot.update", params: { botId: "b1" } },
					},
				],
				footer: {
					trailing: [
						{
							id: "remove",
							label: "移除接入",
							variant: "danger",
							confirm: {
								title: "确认移除",
								description: "删除后不可恢复",
								confirmLabel: "移除",
								tone: "danger",
							},
							rpc: { method: "bot.remove", params: { botId: "b1" } },
						},
					],
				},
				subList: {
					items: [
						{
							id: "s1",
							title: "隐藏会话",
							actions: [{ id: "open", label: "打开会话", openSessionFile: "/tmp/s1.jsonl" }],
						},
					],
				},
			},
		],
		...overrides,
	};
}

function makeData(
	invokeRpc: PluginsDataSource["invokeRpc"],
	overrides: Partial<PluginsDataSource> = {},
): PluginsDataSource {
	return {
		loadPlugins: vi.fn(async () => []),
		loadDetail: vi.fn(async () => {
			throw new Error("unused");
		}),
		installPlugin: vi.fn(async () => {
			throw new Error("unused");
		}),
		removePlugin: vi.fn(async () => []),
		setEnabled: vi.fn(async () => {
			throw new Error("unused");
		}),
		setPinned: vi.fn(async () => {
			throw new Error("unused");
		}),
		loadPageHtml: vi.fn(async () => {
			throw new Error("unused");
		}),
		invokeRpc,
		subscribe: () => () => {},
		pickFolder: vi.fn(async () => "/new/dir"),
		loadModels: vi.fn(
			async (): Promise<readonly ModelInfo[]> => [
				{
					id: "gpt-4o",
					name: "GPT-4o",
					provider: "openai",
					api: "openai-responses",
					reasoning: false,
					input: ["text"],
					contextWindow: 128000,
					maxTokens: 4096,
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				},
			],
		),
		showToast: vi.fn(),
		...overrides,
	};
}

describe("PluginDeclarativePage", () => {
	it("支持双栏导航切换、原生控件交互、弹窗提交、确认删除与打开会话", async () => {
		const invokeRpc = vi.fn(async (_pluginId: string, method: string, params?: unknown) => {
			if (method === "ui.render") {
				const p = params as { navId?: string } | undefined;
				return makeDoc({ activeNavId: p?.navId ?? "weixin" });
			}
			return { toast: { message: "ok", tone: "ok" } };
		});
		const onOpenSession = vi.fn();
		const data = makeData(invokeRpc);

		await act(async () => {
			root.render(
				<I18nProvider language="zh-CN">
					<PluginDeclarativePage
						pluginId="facet-im"
						pageId="main"
						data={data}
						onOpenSession={onOpenSession}
					/>
				</I18nProvider>,
			);
		});
		await flush();

		expect(container.querySelector("iframe")).toBeNull();
		expect(container.textContent).toContain("我的微信");

		// 切换左栏导航
		const feishuNav = [...container.querySelectorAll(".plugin-decl-nav-item")].find((el) =>
			el.textContent?.includes("飞书"),
		) as HTMLButtonElement;
		await act(async () => feishuNav.click());
		await flush();
		expect(invokeRpc).toHaveBeenCalledWith("facet-im", "ui.render", { pageId: "main", navId: "feishu" });

		// 切换开关
		const toggle = container.querySelector('input[role="switch"]') as HTMLInputElement;
		await act(async () => toggle.click());
		await flush();
		expect(invokeRpc).toHaveBeenCalledWith("facet-im", "bot.toggle", { botId: "b1", enabled: false });

		// 选择目录
		const dirBtn = [...container.querySelectorAll("button")].find((el) =>
			el.textContent?.includes("选择目录"),
		) as HTMLButtonElement;
		await act(async () => dirBtn.click());
		await flush();
		expect(invokeRpc).toHaveBeenCalledWith("facet-im", "bot.update", { botId: "b1", cwd: "/new/dir" });

		// 切换模型
		const modelSelect = container.querySelector("select") as HTMLSelectElement;
		await act(async () => {
			modelSelect.value = "openai/gpt-4o";
			modelSelect.dispatchEvent(new Event("change", { bubbles: true }));
		});
		await flush();
		expect(invokeRpc).toHaveBeenCalledWith("facet-im", "bot.update", {
			botId: "b1",
			model: { provider: "openai", id: "gpt-4o" },
		});

		// 打开会话
		const openBtn = [...container.querySelectorAll("button")].find((el) =>
			el.textContent?.includes("打开会话"),
		) as HTMLButtonElement;
		await act(async () => openBtn.click());
		expect(onOpenSession).toHaveBeenCalledWith("/tmp/s1.jsonl");

		// 拉起确认框并确认删除
		const removeBtn = [...container.querySelectorAll("button")].find((el) =>
			el.textContent?.includes("移除接入"),
		) as HTMLButtonElement;
		await act(async () => removeBtn.click());
		await flush();
		const confirmBtn = [...document.querySelectorAll("dialog button")].find(
			(el) => el.textContent?.trim() === "移除",
		) as HTMLButtonElement;
		expect(confirmBtn).toBeTruthy();
		await act(async () => confirmBtn.click());
		await flush();
		expect(invokeRpc).toHaveBeenCalledWith("facet-im", "bot.remove", { botId: "b1" });

		// 打开表单弹窗并提交
		const addBtn = [...container.querySelectorAll("button")].find((el) =>
			el.textContent?.includes("添加飞书"),
		) as HTMLButtonElement;
		await act(async () => addBtn.click());
		await flush();
		const appIdInput = document.querySelectorAll("dialog input")[1] as HTMLInputElement;
		await act(async () => {
			const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
			setter?.call(appIdInput, "cli_123");
			appIdInput.dispatchEvent(new Event("input", { bubbles: true }));
		});
		const form = document.querySelector("dialog form") as HTMLFormElement;
		await act(async () => {
			form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
		});
		await flush();
		expect(invokeRpc).toHaveBeenCalledWith("facet-im", "feishu.addBot", {
			name: "飞书机器人",
			appId: "cli_123",
		});
	});

	it("支持 pollIntervalMs 自动轮询并在卸载时清理", async () => {
		vi.useFakeTimers();
		const invokeRpc = vi.fn(async (_pluginId: string, method: string) => {
			if (method === "ui.render") {
				return makeDoc({
					pollIntervalMs: 1500,
					pollRpc: { method: "weixin.qrPoll", params: { qrcode: "q1" } },
					blocks: [],
				});
			}
			return { status: "wait" };
		});
		const data = makeData(invokeRpc);

		await act(async () => {
			root.render(
				<I18nProvider language="zh-CN">
					<PluginDeclarativePage pluginId="facet-im" pageId="main" data={data} />
				</I18nProvider>,
			);
		});
		await flush();

		await act(async () => {
			vi.advanceTimersByTime(1600);
		});
		await flush();
		expect(invokeRpc).toHaveBeenCalledWith("facet-im", "weixin.qrPoll", { qrcode: "q1" });

		const callsBeforeUnmount = invokeRpc.mock.calls.length;
		act(() => root.unmount());
		await act(async () => {
			vi.advanceTimersByTime(5000);
		});
		expect(invokeRpc.mock.calls.length).toBe(callsBeforeUnmount);
	});
});
