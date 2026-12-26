/**
 * `PluginPageView` 沙箱 iframe 渲染与加载失败重试单测。
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { pageLayerStack } from "../layer-stack.ts";
import { PluginPageView } from "./plugin-page-view.tsx";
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
	act(() => root.unmount());
	container.remove();
	for (const slot of document.querySelectorAll(".modal-slot")) {
		slot.remove();
	}
	pageLayerStack.clear();
});

async function flush(): Promise<void> {
	for (let i = 0; i < 4; i += 1) {
		await act(async () => {
			await Promise.resolve();
		});
	}
}

function makeData(overrides: Partial<PluginsDataSource> = {}): PluginsDataSource {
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
		loadPageHtml: vi.fn(async () => ({
			pluginId: "facet-im",
			pageId: "main",
			title: "IM 控制台",
			html: "<!doctype html><html><head></head><body><h1>IM</h1></body></html>",
		})),
		invokeRpc: vi.fn(async () => ({ ok: true })),
		subscribe: () => () => {},
		...overrides,
	};
}

describe("PluginPageView", () => {
	it("以 sandbox='allow-scripts' 的 iframe 渲染注入主题和桥接后的页面", async () => {
		const data = makeData();
		await act(async () => {
			root.render(
				<I18nProvider language="zh-CN">
					<PluginPageView pluginId="facet-im" pageId="main" data={data} />
				</I18nProvider>,
			);
		});
		await flush();

		const iframe = container.querySelector("iframe");
		expect(iframe).toBeTruthy();
		expect(iframe?.getAttribute("sandbox")).toBe("allow-scripts");
		expect(iframe?.getAttribute("srcdoc")).toContain("window.facetPlugin");
		expect(container.textContent).toContain("IM 控制台");
	});

	it("加载失败时展示错误并支持重试", async () => {
		const loadPageHtml = vi.fn().mockRejectedValueOnce(new Error("Entry missing")).mockResolvedValueOnce({
			pluginId: "facet-im",
			pageId: "main",
			title: "IM 控制台",
			html: "<p>ok</p>",
		});
		const data = makeData({ loadPageHtml });
		await act(async () => {
			root.render(
				<I18nProvider language="zh-CN">
					<PluginPageView pluginId="facet-im" pageId="main" data={data} />
				</I18nProvider>,
			);
		});
		await flush();

		expect(container.textContent).toContain("Entry missing");
		const retry = container.querySelector("button");
		expect(retry).toBeTruthy();
		await act(async () => {
			retry?.click();
		});
		await flush();
		expect(container.textContent).toContain("IM 控制台");
	});
});
