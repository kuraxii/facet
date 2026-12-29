/**
 * 提供方弹窗的测试。
 *
 * 查两条与模型清单有关的路径：勾好的思考档位有没有被交上去「保存」，以及从上游拉模型时同一
 * 标识的行会不会按拉回来的那份重写、新模型追加在后面。
 */
import type { CustomProviderInfo, ProviderInfo, UpstreamModel } from "@facet/protocol";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { pageLayerStack } from "../layer-stack.ts";
import { ProviderDialog } from "./ProviderDialog.tsx";
import type { ProviderRow } from "./provider-rows.ts";
import type { SettingsDataSource } from "./settings-data-source.ts";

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
	for (const slot of document.querySelectorAll(".modal-slot")) {
		slot.remove();
	}
	pageLayerStack.clear();
});

/** 自定义提供方的一行。 */
const custom: CustomProviderInfo = {
	id: "aimao",
	name: "aimao",
	baseUrl: "https://gateway.example.com/v1",
	api: "openai-completions",
	models: [
		{
			id: "deepseek-flash",
			name: "DeepSeek V4.1 Flash 1017",
			thinkingLevels: ["off", "high"],
			input: ["text", "image"],
		},
	],
};

const provider: ProviderInfo = {
	id: "aimao",
	name: "aimao",
	authenticated: true,
	modelCount: 1,
};

/** 只会被调用到的那几个方法，其余给不动的桩。 */
function fakeData(overrides: Partial<SettingsDataSource> = {}): SettingsDataSource {
	const off = async (): Promise<never> => {
		throw new Error("不该调用");
	};
	return {
		loadSettings: off,
		saveSettings: off,
		loadAgentDefaults: async () => ({}),
		saveAgentDefaults: async () => ({}),
		loadProviders: async () => [provider],
		loadModels: async () => [],
		saveCredential: async () => [provider],
		deleteCredential: async () => [provider],
		providerLogin: () => undefined,
		subscribeProviderLogin: () => () => {},
		startProviderLogin: async () => "",
		respondProviderLogin: async () => false,
		cancelProviderLogin: async () => false,
		fetchProviderModels: async () => ({ models: [], baseUrl: "" }),
		listCustomProviders: async () => [custom],
		saveCustomProvider: async () => [custom],
		removeCustomProvider: async () => [],
		testModel: async () => ({ ok: true, latencyMs: 0 }),
		loadTerminalProfiles: async () => [],
		loadSkills: async () => [],
		diagnostics: async () => "",
		saveText: async () => false,
		...overrides,
	};
}

/** 挂一个弹窗。 */
function mountDialog(data: SettingsDataSource, onClose: () => void = () => {}): void {
	const row: ProviderRow = { provider, custom };
	act(() => {
		root.render(
			<I18nProvider language="zh-CN">
				<ProviderDialog row={row} models={[]} data={data} onChanged={() => {}} onClose={onClose} />
			</I18nProvider>,
		);
	});
}

/** 按文字找按钮（弹窗通过 Portal 挂在 `document.body` 上）。 */
function button(text: string): HTMLButtonElement | undefined {
	return [...document.querySelectorAll<HTMLButtonElement>("button")].find(
		(item) => item.textContent?.trim() === text,
	);
}

describe("提供方弹窗里的模型清单", () => {
	it("勾好的思考档位跟着保存一起交上去", async () => {
		let saved: CustomProviderInfo | undefined;
		const onClose = vi.fn();
		const data = fakeData({
			saveCustomProvider: async (input) => {
				saved = input;
				return [input];
			},
		});
		mountDialog(data, onClose);

		expect(document.querySelector(".prov-levels-value")?.textContent).toBe("high");
		const trigger = document.querySelector<HTMLButtonElement>(".prov-levels-trigger");
		act(() => trigger?.click());

		const low = document.querySelector<HTMLInputElement>('[data-level="low"] input');
		act(() => low?.click());
		expect(document.querySelector(".prov-levels-value")?.textContent).toBe("high");
		expect(onClose).not.toHaveBeenCalled();

		await act(async () => button("保存")?.click());
		expect(saved?.models[0]).toEqual({
			id: "deepseek-flash",
			name: "DeepSeek V4.1 Flash 1017",
			thinkingLevels: ["off", "low", "high"],
			input: ["text", "image"],
		});
	});

	it("菜单打开后点击 high 不会关闭提供方弹窗，取消与重新勾选可正常保存", async () => {
		let saved: CustomProviderInfo | undefined;
		const onClose = vi.fn();
		const data = fakeData({
			saveCustomProvider: async (input) => {
				saved = input;
				return [input];
			},
		});
		mountDialog(data, onClose);

		const trigger = document.querySelector<HTMLButtonElement>(".prov-levels-trigger");
		act(() => trigger?.click());
		const high = document.querySelector<HTMLInputElement>('[data-level="high"] input');
		if (high === null) {
			throw new Error("expected high checkbox");
		}
		act(() => {
			high.dispatchEvent(new Event("pointerdown", { bubbles: true }));
			high.dispatchEvent(new Event("pointerup", { bubbles: true }));
			high.click();
		});
		expect(onClose).not.toHaveBeenCalled();
		expect(document.querySelector(".prov-levels-value")?.textContent).toBe("off");

		const highAgain = document.querySelector<HTMLInputElement>('[data-level="high"] input');
		act(() => highAgain?.click());
		expect(document.querySelector(".prov-levels-value")?.textContent).toBe("high");

		await act(async () => button("保存")?.click());
		expect(saved?.models[0]?.thinkingLevels).toEqual(["off", "high"]);
	});

	it("图片勾选框默认按模型现在的能力显示，勾掉之后保存成只收文字", async () => {
		let saved: CustomProviderInfo | undefined;
		const data = fakeData({
			saveCustomProvider: async (input) => {
				saved = input;
				return [input];
			},
		});
		mountDialog(data);

		const image = document.querySelector<HTMLInputElement>(".prov-flag input");
		expect(image?.checked).toBe(true);
		act(() => image?.click());
		await act(async () => button("保存")?.click());
		expect(saved?.models[0]?.input).toEqual(["text"]);
	});

	it("从上游拉模型：同标识的那行整行重写,新模型补在后面", async () => {
		const fetched: UpstreamModel[] = [
			{
				id: "deepseek-flash",
				name: "DeepSeek Flash",
				contextWindow: 1048576,
				maxTokens: 393216,
				thinkingLevels: ["off", "low", "high", "max"],
				input: ["text", "image"],
			},
			{ id: "glm-5.3", name: "GLM 5.3", contextWindow: 200000, maxTokens: 64000 },
		];
		let saved: CustomProviderInfo | undefined;
		const data = fakeData({
			fetchProviderModels: async () => ({ models: fetched, baseUrl: custom.baseUrl }),
			saveCustomProvider: async (input) => {
				saved = input;
				return [input];
			},
		});
		mountDialog(data);

		await act(async () => button("从上游获取")?.click());
		await act(async () => button("保存")?.click());

		expect(saved?.models).toEqual([
			{
				id: "deepseek-flash",
				name: "DeepSeek Flash",
				contextWindow: 1048576,
				maxTokens: 393216,
				thinkingLevels: ["off", "low", "high", "max"],
				input: ["text", "image"],
			},
			{ id: "glm-5.3", name: "GLM 5.3", contextWindow: 200000, maxTokens: 64000 },
		]);
	});

	it("拉回来的模型已经在表里时不重复加行", async () => {
		const data = fakeData({
			fetchProviderModels: async () => ({ models: [{ id: "deepseek-flash" }], baseUrl: "" }),
		});
		mountDialog(data);

		await act(async () => button("从上游获取")?.click());
		expect(document.querySelectorAll(".prov-model")).toHaveLength(1);
	});

	it("新建提供方拉取上游模型时自动移除初始空行并可直接保存", async () => {
		let saved: CustomProviderInfo | undefined;
		const data = fakeData({
			fetchProviderModels: async () => ({
				models: [
					{ id: "gpt-4o", name: "GPT-4o" },
					{ id: "o3", name: "o3" },
				],
				baseUrl: "https://gateway.example.com/v1",
			}),
			saveCustomProvider: async (input) => {
				saved = input;
				return [input];
			},
		});
		act(() => {
			root.render(
				<I18nProvider language="zh-CN">
					<ProviderDialog models={[]} data={data} onChanged={() => {}} onClose={() => {}} />
				</I18nProvider>,
			);
		});

		const nameInput = document.querySelector<HTMLInputElement>('input[aria-label="名称"]');
		const urlInput = document.querySelector<HTMLInputElement>('input[aria-label="接口地址"]');
		if (nameInput === null || urlInput === null) {
			throw new Error("expected name and baseUrl inputs");
		}
		const setNativeValue = (input: HTMLInputElement, value: string): void => {
			const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
			setter?.call(input, value);
			input.dispatchEvent(new Event("input", { bubbles: true }));
		};
		act(() => {
			setNativeValue(nameInput, "Demo");
			setNativeValue(urlInput, "https://gateway.example.com/v1");
		});

		await act(async () => button("从上游获取")?.click());
		expect(document.querySelectorAll(".prov-model")).toHaveLength(2);

		await act(async () => button("保存")?.click());
		expect(saved?.models).toEqual([
			{ id: "gpt-4o", name: "GPT-4o" },
			{ id: "o3", name: "o3" },
		]);
	});

	it("删除自定义提供方时弹出统一 ConfirmDialog 确认", async () => {
		const removeCustomProvider = vi.fn(async () => []);
		const onChanged = vi.fn();
		const onClose = vi.fn();
		const row: ProviderRow = {
			custom: {
				id: "demo",
				name: "Demo Provider",
				baseUrl: "https://example.com/v1",
				api: "openai-completions",
				models: [{ id: "m1", name: "M1" }],
			},
			provider: {
				id: "demo",
				name: "Demo Provider",
				authenticated: false,
				modelCount: 1,
			},
		};
		const data = fakeData({ removeCustomProvider });
		act(() => {
			root.render(
				<I18nProvider language="zh-CN">
					<ProviderDialog row={row} models={[]} data={data} onChanged={onChanged} onClose={onClose} />
				</I18nProvider>,
			);
		});

		act(() => button("删除提供方")?.click());
		expect(removeCustomProvider).not.toHaveBeenCalled();
		const confirmDialog = document.body.querySelector<HTMLDialogElement>("dialog.dialog.is-confirm");
		expect(confirmDialog).not.toBeNull();
		expect(confirmDialog?.textContent).toContain("删除提供方？");
		expect(confirmDialog?.textContent).toContain("Demo Provider");
		const confirmBtn = confirmDialog?.querySelector<HTMLButtonElement>(
			'.dialog-actions button[data-variant="danger"]',
		);
		await act(async () => {
			confirmBtn?.click();
			await Promise.resolve();
		});
		expect(removeCustomProvider).toHaveBeenCalledWith("demo");
		expect(onChanged).toHaveBeenCalledTimes(1);
		expect(onClose).toHaveBeenCalledTimes(1);
	});
});
