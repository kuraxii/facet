/**
 * `PluginsPage` 渲染与交互单测：空态、列表、详情 README 与侧栏固定动作。
 */
import type { PluginDetail, PluginSummary } from "@facet/protocol";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { pageLayerStack } from "../layer-stack.ts";
import type { PluginsDataSource } from "./plugins-data-source.ts";
import { PluginsPage } from "./plugins-page.tsx";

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

function makePlugin(overrides: Partial<PluginSummary> = {}): PluginSummary {
	return {
		id: "facet-im",
		name: "IM 机器人",
		version: "1.0.0",
		description: "接入多渠道 IM",
		source: "local:/plugins/facet-im",
		icon: "message-square",
		status: "enabled",
		enabled: true,
		pinned: false,
		pages: [{ id: "main", title: "IM 机器人", entry: "./ui/index.html" }],
		installedAt: 1,
		...overrides,
	};
}

function makeData(plugins: PluginSummary[], readme?: string): PluginsDataSource {
	return {
		loadPlugins: vi.fn(async () => plugins),
		loadDetail: vi.fn(
			async (pluginId): Promise<PluginDetail> => ({
				plugin: plugins.find((p) => p.id === pluginId) ?? plugins[0] ?? makePlugin(),
				installPath: "/plugins/facet-im",
				permissions: ["secrets"],
				...(readme === undefined ? {} : { readme }),
			}),
		),
		installPlugin: vi.fn(async () => ({ plugin: makePlugin(), plugins })),
		checkUpdates: vi.fn(async () => plugins),
		updatePlugin: vi.fn(async () => ({ plugins, updatedIds: [] })),
		removePlugin: vi.fn(async () => []),
		setEnabled: vi.fn(async (_id, enabled) => {
			const updated = makePlugin({ enabled, status: enabled ? "enabled" : "disabled" });
			return { plugin: updated, plugins: [updated] };
		}),
		setPinned: vi.fn(async (_id, pinned) => {
			const updated = makePlugin({ pinned });
			return { plugin: updated, plugins: [updated] };
		}),
		loadPageHtml: vi.fn(async () => ({
			pluginId: "facet-im",
			pageId: "main",
			title: "IM",
			html: "<p>ok</p>",
		})),
		invokeRpc: vi.fn(async () => ({})),
		subscribe: () => () => {},
	};
}

function findButtonByText(text: string): HTMLButtonElement | undefined {
	return [...container.querySelectorAll("button")].find((btn) => btn.textContent?.includes(text));
}

describe("PluginsPage", () => {
	it("无插件时展示空态", async () => {
		const data = makeData([]);
		await act(async () => {
			root.render(
				<I18nProvider language="zh-CN">
					<PluginsPage data={data} />
				</I18nProvider>,
			);
		});
		await flush();
		expect(container.textContent).toContain("还没有安装插件");
		// 未打开「添加插件」时不得提前挂载模态层，避免首次进入播放退场动画
		expect(document.querySelector(".modal-layer")).toBeNull();
	});

	it("点击插件进入详情页并渲染权限、固定按钮与 README，支持打开页面", async () => {
		const plugin = makePlugin();
		const data = makeData([plugin], "# IM 使用说明\n\n支持扫码绑定。");
		const onOpenPage = vi.fn();

		await act(async () => {
			root.render(
				<I18nProvider language="zh-CN">
					<PluginsPage data={data} onOpenPluginPage={onOpenPage} />
				</I18nProvider>,
			);
		});
		await flush();

		const cardBtn = container.querySelector<HTMLButtonElement>(".plugin-card-main");
		expect(cardBtn).toBeTruthy();
		await act(async () => {
			cardBtn?.click();
		});
		await flush();

		expect(container.textContent).toContain("secrets");
		expect(container.textContent).toContain("固定到侧栏");

		const pinBtn = findButtonByText("固定到侧栏");
		expect(pinBtn).toBeTruthy();
		await act(async () => {
			pinBtn?.click();
		});
		await flush();
		expect(data.setPinned).toHaveBeenCalledWith("facet-im", true);

		const openBtn = findButtonByText("打开 IM 机器人");
		expect(openBtn).toBeTruthy();
		await act(async () => {
			openBtn?.click();
		});
		expect(onOpenPage).toHaveBeenCalledWith("facet-im", "main");
	});

	it("支持可更新徽标与全部更新，本地插件详情页支持重新加载与错误重试", async () => {
		const gitPlugin = makePlugin({
			id: "git-im",
			name: "Git IM",
			source: "git:https://example.com/git-im.git",
			updateAvailable: true,
		});
		const localErrPlugin = makePlugin({
			id: "local-err",
			name: "Local Err",
			status: "error",
			error: "boom",
		});
		const data = makeData([gitPlugin, localErrPlugin]);

		await act(async () => {
			root.render(
				<I18nProvider language="zh-CN">
					<PluginsPage data={data} />
				</I18nProvider>,
			);
		});
		await flush();

		expect(container.textContent).toContain("可更新");
		const updateAllBtn = findButtonByText("全部更新");
		expect(updateAllBtn).toBeTruthy();
		await act(async () => {
			updateAllBtn?.click();
		});
		await flush();
		expect(data.updatePlugin).toHaveBeenCalledWith(undefined);

		// 点开出错的本地插件，点「重新加载」触发热重载
		const errCard = [...container.querySelectorAll<HTMLButtonElement>(".plugin-card-main")].find((btn) =>
			btn.textContent?.includes("Local Err"),
		);
		await act(async () => {
			errCard?.click();
		});
		await flush();
		const reloadBtn = findButtonByText("重新加载");
		expect(reloadBtn).toBeTruthy();
		await act(async () => {
			reloadBtn?.click();
		});
		await flush();
		expect(data.updatePlugin).toHaveBeenCalledWith("local-err");
	});

	it("在列表卡片与详情标题行渲染 plugin.badge 数字与状态点", async () => {
		const counted = makePlugin({
			id: "counted-plugin",
			name: "Counted",
			badge: { count: 7, tone: "accent" },
		});
		const warned = makePlugin({
			id: "warn-plugin",
			name: "Warned",
			badge: { tone: "warn" },
		});
		const data = makeData([counted, warned]);

		await act(async () => {
			root.render(
				<I18nProvider language="zh-CN">
					<PluginsPage data={data} />
				</I18nProvider>,
			);
		});
		await flush();

		const cards = [...container.querySelectorAll(".plugin-card")];
		expect(cards[0]?.textContent).toContain("7");
		expect(cards[1]?.querySelector(".ui-status-dot[data-tone='warn']")).toBeTruthy();

		// 进入 Counted 详情页仍能看到角标数字 7
		await act(async () => {
			cards[0]?.querySelector<HTMLButtonElement>(".plugin-card-main")?.click();
		});
		await flush();
		expect(container.querySelector(".plugin-detail-titles")?.textContent).toContain("7");
	});
});
