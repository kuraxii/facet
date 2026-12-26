/**
 * 外壳路由纯逻辑的用例：主栏视图与设置弹窗互不影响，打开命令幂等。
 */
import { describe, expect, it } from "vitest";
import {
	closeAutomationsRoute,
	closeMainViewRoute,
	closeSettingsRoute,
	INITIAL_CHROME_ROUTES,
	openAutomationsRoute,
	openPluginPageRoute,
	openPluginsRoute,
	openSettingsRoute,
	resolveChromeView,
} from "./chrome-routes.ts";

describe("chrome-routes", () => {
	it("打开设置不动主栏，关闭设置后仍在原主栏视图", () => {
		const automations = openAutomationsRoute(INITIAL_CHROME_ROUTES);
		const withSettings = openSettingsRoute(automations);
		expect(withSettings).toEqual({ mainView: "automations", settingsOpen: true });
		expect(closeSettingsRoute(withSettings)).toEqual({ mainView: "automations", settingsOpen: false });
	});

	it("重复打开自动化页、插件中心或同一插件页保持原地", () => {
		const once = openAutomationsRoute(INITIAL_CHROME_ROUTES);
		expect(openAutomationsRoute(once)).toBe(once);

		const plugins = openPluginsRoute(INITIAL_CHROME_ROUTES);
		expect(openPluginsRoute(plugins)).toBe(plugins);

		const page = openPluginPageRoute(INITIAL_CHROME_ROUTES, "facet-im", "main");
		expect(openPluginPageRoute(page, "facet-im", "main")).toBe(page);
		expect(openPluginPageRoute(page, "facet-im", "settings")).toEqual({
			mainView: { kind: "plugin", pluginId: "facet-im", pageId: "settings" },
			settingsOpen: false,
		});
	});

	it("关闭非对话主栏视图只回对话，不动设置弹窗", () => {
		const state = { mainView: "automations", settingsOpen: true } as const;
		expect(closeAutomationsRoute(state)).toEqual({ mainView: "chat", settingsOpen: true });
		expect(closeMainViewRoute({ mainView: "plugins", settingsOpen: true })).toEqual({
			mainView: "chat",
			settingsOpen: true,
		});
	});

	it("重复的关闭或打开不产生新对象", () => {
		const open = openSettingsRoute(INITIAL_CHROME_ROUTES);
		expect(openSettingsRoute(open)).toBe(open);
		expect(closeSettingsRoute(INITIAL_CHROME_ROUTES)).toBe(INITIAL_CHROME_ROUTES);
		expect(closeAutomationsRoute(INITIAL_CHROME_ROUTES)).toBe(INITIAL_CHROME_ROUTES);
	});
});

describe("resolveChromeView", () => {
	const session = { key: "local::/work/a/s1.jsonl", title: "会话一", projectLabel: "facet" };

	it("会话页透传当前会话作为侧栏高亮与顶栏文案", () => {
		expect(resolveChromeView({ mainView: "chat", activeSession: session })).toEqual({
			page: "chat",
			activeSessionKey: session.key,
			activePluginPage: undefined,
			title: "会话一",
			projectLabel: "facet",
		});
	});

	it("自动化页与插件中心不挂会话高亮，顶栏不显示标题与项目前缀", () => {
		expect(resolveChromeView({ mainView: "automations", activeSession: session })).toEqual({
			page: "automations",
			activeSessionKey: undefined,
			activePluginPage: undefined,
			title: undefined,
			projectLabel: undefined,
		});
		expect(resolveChromeView({ mainView: "plugins", activeSession: session })).toEqual({
			page: "plugins",
			activeSessionKey: undefined,
			activePluginPage: undefined,
			title: undefined,
			projectLabel: undefined,
		});
	});

	it("插件页面高亮对应侧栏条目并清空会话高亮与顶栏标题", () => {
		expect(
			resolveChromeView({
				mainView: { kind: "plugin", pluginId: "facet-im", pageId: "main" },
				activeSession: session,
			}),
		).toEqual({
			page: "plugin",
			activeSessionKey: undefined,
			activePluginPage: { pluginId: "facet-im", pageId: "main" },
			title: undefined,
			projectLabel: undefined,
		});
	});
});
