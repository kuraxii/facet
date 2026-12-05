/**
 * 工作区工具的呈现映射。
 *
 * 纯函数：只决定六件工具的名字、图标、计数、可用性与快捷键提示，不碰 DOM。
 */
import { describe, expect, it } from "vitest";
import { workspaceTabItems } from "./workspace-tabs.ts";

const TEXT = {
	files: "文件",
	changes: "变更",
	gitGraph: "提交图谱",
	terminal: "终端",
	browser: "浏览器",
	sideQuestion: "旁路问答",
};

describe("工作区工具", () => {
	it("六类按固定顺序，名字来自界面语言", () => {
		const items = workspaceTabItems({ canUseTerminal: true }, TEXT, false);
		expect(items.map((item) => item.id)).toEqual([
			"files",
			"changes",
			"git-graph",
			"terminal",
			"browser",
			"side-question",
		]);
		expect(items.map((item) => item.label)).toEqual([
			"文件",
			"变更",
			"提交图谱",
			"终端",
			"浏览器",
			"旁路问答",
		]);
	});

	it("每条都带图标且不挂数字角标", () => {
		const items = workspaceTabItems({ canUseTerminal: true }, TEXT, false);
		for (const item of items) {
			expect(item.icon).toBeTruthy();
			expect(item.badge).toBeUndefined();
		}
	});

	it("主机没有终端能力时终端那一条不可用", () => {
		const items = workspaceTabItems({ canUseTerminal: false }, TEXT, false);
		expect(items[3]?.disabled).toBe(true);
		expect(items[0]?.disabled).toBeUndefined();
	});

	it("ACP 会话下旁路问答不可用", () => {
		const items = workspaceTabItems({ canUseTerminal: true, canUseSideQuestion: false }, TEXT, false);
		expect(items.find((item) => item.id === "side-question")?.disabled).toBe(true);
	});

	it("快捷键提示按平台写，且与真实绑定同源", () => {
		const other = workspaceTabItems({ canUseTerminal: true }, TEXT, false);
		expect(other.map((item) => item.shortcut)).toEqual([
			"Ctrl+Shift+E",
			"Ctrl+Shift+G",
			"Ctrl+Shift+H",
			"Ctrl+`",
			"Ctrl+Shift+B",
			"Ctrl+Shift+A",
		]);
		const mac = workspaceTabItems({ canUseTerminal: true }, TEXT, true);
		expect(mac.map((item) => item.shortcut)).toEqual(["⌘⇧E", "⌘⇧G", "⌘⇧H", "⌘`", "⌘⇧B", "⌘⇧A"]);
	});
});
