/**
 * 插件标识与页面标识校验单测。
 */
import { describe, expect, it } from "vitest";
import { isValidPluginId, isValidPluginPageId } from "./plugin.ts";

describe("plugin id validation", () => {
	it("接受合法的小写标识、数字、点、连字符与下划线", () => {
		expect(isValidPluginId("facet-im")).toBe(true);
		expect(isValidPluginId("a")).toBe(true);
		expect(isValidPluginId("im.feishu_v2")).toBe(true);
		expect(isValidPluginPageId("main")).toBe(true);
		expect(isValidPluginPageId("bots-config")).toBe(true);
	});

	it("拒绝空串、大写、路径穿越字符、特殊符号与超长标识", () => {
		expect(isValidPluginId("")).toBe(false);
		expect(isValidPluginId("Facet-IM")).toBe(false);
		expect(isValidPluginId("../escape")).toBe(false);
		expect(isValidPluginId("a/b")).toBe(false);
		expect(isValidPluginId("-leading-dash")).toBe(false);
		expect(isValidPluginId("a".repeat(65))).toBe(false);
		expect(isValidPluginPageId("bad id")).toBe(false);
	});
});
