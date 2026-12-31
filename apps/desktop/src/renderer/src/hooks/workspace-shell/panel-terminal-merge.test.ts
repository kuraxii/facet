/**
 * 全局终端与会话级右栏状态合成的纯函数单测。
 */
import { describe, expect, it } from "vitest";
import { mergeGlobalTerminalIntoPanel, stripTerminalFromPanelTab } from "./panel-terminal-merge.ts";

describe("panel-terminal-merge", () => {
	it("剥离会话快照里的 terminal 标签并回退 activeTab", () => {
		expect(
			stripTerminalFromPanelTab({
				open: true,
				openTabs: ["files", "terminal"],
				activeTab: "terminal",
			}),
		).toEqual({
			open: true,
			openTabs: ["files"],
			activeTab: "files",
		});

		expect(
			stripTerminalFromPanelTab({
				open: true,
				openTabs: ["terminal"],
				activeTab: "terminal",
			}),
		).toEqual({
			open: true,
			openTabs: [],
			activeTab: null,
		});
	});

	it("侧栏模式下全局终端聚焦时，切到空白会话也保持右栏展开并激活终端", () => {
		expect(
			mergeGlobalTerminalIntoPanel(
				{ open: false, openTabs: [], activeTab: null },
				{ inPanel: true, focused: true },
			),
		).toEqual({
			open: true,
			openTabs: ["terminal"],
			activeTab: "terminal",
		});
	});

	it("侧栏模式下全局终端已开但当前停留在其它标签时，保留终端标签但不抢焦点", () => {
		expect(
			mergeGlobalTerminalIntoPanel(
				{ open: true, openTabs: ["files", "changes"], activeTab: "files" },
				{ inPanel: true, focused: false },
			),
		).toEqual({
			open: true,
			openTabs: ["files", "changes", "terminal"],
			activeTab: "files",
		});
	});

	it("底部模式或全局终端关闭时，右栏不包含 terminal 标签", () => {
		expect(
			mergeGlobalTerminalIntoPanel(
				{ open: true, openTabs: ["files", "terminal"], activeTab: "terminal" },
				{ inPanel: false, focused: false },
			),
		).toEqual({
			open: true,
			openTabs: ["files"],
			activeTab: "files",
		});
	});
});
