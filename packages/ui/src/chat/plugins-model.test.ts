/**
 * 宿主插件 UI 纯逻辑单测：侧栏分区上限、主题 CSS 注入与桥接请求校验。
 */
import type { PluginSummary } from "@facet/protocol";
import { describe, expect, it } from "vitest";
import {
	buildPluginHostCss,
	injectPluginBridgeIntoHtml,
	MAX_PINNED_SIDEBAR_PLUGINS,
	PLUGIN_BRIDGE_PROTOCOL,
	PLUGIN_THEME_TOKEN_NAMES,
	parsePluginBridgeRequest,
	partitionSidebarPlugins,
} from "./plugins-model.ts";

function makePlugin(overrides: Partial<PluginSummary> = {}): PluginSummary {
	return {
		id: "p1",
		name: "Plugin 1",
		version: "1.0.0",
		description: "",
		source: "local:/p1",
		status: "enabled",
		enabled: true,
		pinned: false,
		pages: [{ id: "main", title: "Page 1", entry: "./ui/index.html" }],
		installedAt: 1,
		...overrides,
	};
}

describe("partitionSidebarPlugins", () => {
	it("最多平铺 MAX_PINNED_SIDEBAR_PLUGINS 个固定入口，其余进入溢出菜单并标记错误插件", () => {
		const plugins = [
			makePlugin({ id: "a", pinned: true, pages: [{ id: "m", title: "A", entry: "a.html" }] }),
			makePlugin({ id: "b", pinned: true, pages: [{ id: "m", title: "B", entry: "b.html" }] }),
			makePlugin({ id: "c", pinned: true, pages: [{ id: "m", title: "C", entry: "c.html" }] }),
			makePlugin({ id: "d", pinned: false, pages: [{ id: "m", title: "D", entry: "d.html" }] }),
			makePlugin({ id: "off", enabled: false, status: "disabled", pinned: true }),
			makePlugin({ id: "err", status: "error", error: "boom" }),
		];
		const result = partitionSidebarPlugins(plugins);
		expect(result.pinnedItems).toHaveLength(MAX_PINNED_SIDEBAR_PLUGINS);
		expect(result.pinnedItems.map((item) => item.pluginId)).toEqual(["a", "b"]);
		expect(result.overflowItems.map((item) => item.pluginId)).toEqual(["c", "d"]);
		expect(result.hasPluginIssue).toBe(true);
	});
});

describe("injectPluginBridgeIntoHtml", () => {
	it("向 head 注入主题 CSS 与 facetPlugin 桥接引导脚本", () => {
		expect(PLUGIN_THEME_TOKEN_NAMES).toEqual(
			expect.arrayContaining([
				"--ring",
				"--set-input-bg",
				"--shadow-settings",
				"--scrollbar-width",
				"--set-switch-width",
			]),
		);
		const css = buildPluginHostCss({ "--ui-surface-1": "#0d1117", "--ui-ink-primary": "#f0f6fc" }, "dark");
		expect(css).toContain("appearance: base-select;");
		expect(css).toContain("::-webkit-scrollbar");
		expect(css).toContain(".facet-btn");
		expect(css).toContain(".facet-switch");
		expect(css).toContain(".facet-card");
		expect(css).toContain(".facet-select");
		const html = injectPluginBridgeIntoHtml("<!doctype html><html><head></head><body>hi</body></html>", css, {
			pluginId: "facet-im",
			pageId: "main",
			locale: "zh-CN",
		});
		expect(html).toContain("--ui-surface-1: #0d1117;");
		expect(html).toContain("color-scheme: dark;");
		expect(html).toContain("window.facetPlugin");
		expect(html).toContain(PLUGIN_BRIDGE_PROTOCOL);
	});
});

describe("parsePluginBridgeRequest", () => {
	it("解析合法请求并拒绝伪造协议或缺少参数的消息", () => {
		expect(
			parsePluginBridgeRequest({
				protocol: PLUGIN_BRIDGE_PROTOCOL,
				kind: "request",
				id: "fp-1",
				type: "rpc:call",
				payload: { method: "status", params: { x: 1 } },
			}),
		).toEqual({ id: "fp-1", type: "rpc:call", method: "status", params: { x: 1 } });

		expect(
			parsePluginBridgeRequest({
				protocol: "wrong",
				kind: "request",
				id: "fp-2",
				type: "host:pickDirectory",
			}),
		).toBeUndefined();

		expect(
			parsePluginBridgeRequest({
				protocol: PLUGIN_BRIDGE_PROTOCOL,
				kind: "request",
				id: "fp-3",
				type: "host:openSession",
				payload: {},
			}),
		).toBeUndefined();
	});
});
