import { createI18n, translate } from "@facet/i18n";
import { describe, expect, it } from "vitest";
import { filterSettingsSearch, SETTINGS_SEARCH_CATALOG } from "./settings-search.ts";

describe("settings-search", () => {
	const tZh = translate(createI18n("zh-CN"));
	const tEn = translate(createI18n("en"));

	it("空白输入返回空列表，避免无搜索时遮挡导航", () => {
		expect(filterSettingsSearch("", tZh)).toEqual([]);
		expect(filterSettingsSearch("   ", tZh)).toEqual([]);
	});

	it("支持中文关键词与别名搜索，并将标题命中的条目排在前面", () => {
		const fontMatches = filterSettingsSearch("字体", tZh);
		expect(fontMatches[0]?.id).toBe("appearance.fonts");

		const sshMatches = filterSettingsSearch("ssh", tZh);
		expect(sshMatches.some((item) => item.section === "sshHosts")).toBe(true);
		expect(sshMatches.some((item) => item.section === "hostTerminal")).toBe(false);

		const pairMatches = filterSettingsSearch("远程接入", tZh);
		expect(pairMatches.some((item) => item.section === "remoteServers")).toBe(true);

		const mcpMatches = filterSettingsSearch("mcp", tZh);
		expect(mcpMatches.some((item) => item.section === "mcp")).toBe(true);
	});

	it("英文界面下同样能匹配目标设置项", () => {
		const matches = filterSettingsSearch("reduce motion", tEn);
		expect(matches[0]).toMatchObject({ id: "appearance.reduceMotion", section: "appearance" });
	});

	it("索引目录涵盖所有十四个设置分节", () => {
		const sections = new Set(SETTINGS_SEARCH_CATALOG.map((item) => item.section));
		expect(sections).toEqual(
			new Set([
				"general",
				"appearance",
				"input",
				"terminal",
				"sshHosts",
				"remoteServers",
				"about",
				"models",
				"agents",
				"mcp",
				"skills",
				"prompt",
				"hostTerminal",
				"archived",
			]),
		);
	});
});
