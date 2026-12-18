import { describe, expect, it } from "vitest";
import {
	reconcileTerminalLayout,
	splitTerminalPane,
	terminalNodeKeys,
	terminalRootContaining,
} from "./terminal-layout.ts";

describe("终端分屏布局", () => {
	it("按终端清单补齐与清理根节点，未变化时返回原引用", () => {
		const initial = reconcileTerminalLayout([], ["a", "b"]);
		expect(initial).toEqual([
			{ kind: "leaf", key: "a" },
			{ kind: "leaf", key: "b" },
		]);
		expect(reconcileTerminalLayout(initial, ["a", "b"])).toBe(initial);

		const added = reconcileTerminalLayout(initial, ["a", "b", "c"]);
		expect(added.at(-1)).toEqual({ kind: "leaf", key: "c" });

		const removed = reconcileTerminalLayout(added, ["a", "c"]);
		expect(removed).toEqual([
			{ kind: "leaf", key: "a" },
			{ kind: "leaf", key: "c" },
		]);
	});

	it("在目标叶子处生成指定方向的分屏", () => {
		const layout = reconcileTerminalLayout([], ["a", "b"]);
		const horizontal = splitTerminalPane(layout, "a", "c", "horizontal");
		expect(horizontal[0]).toEqual({
			kind: "split",
			direction: "horizontal",
			first: { kind: "leaf", key: "a" },
			second: { kind: "leaf", key: "c" },
		});
		expect(horizontal[1]).toEqual({ kind: "leaf", key: "b" });

		const vertical = splitTerminalPane(horizontal, "c", "d", "vertical");
		expect(vertical[0]).toEqual({
			kind: "split",
			direction: "horizontal",
			first: { kind: "leaf", key: "a" },
			second: {
				kind: "split",
				direction: "vertical",
				first: { kind: "leaf", key: "c" },
				second: { kind: "leaf", key: "d" },
			},
		});
	});

	it("目标不存在或新终端已存在时不改动布局", () => {
		const layout = reconcileTerminalLayout([], ["a"]);
		expect(splitTerminalPane(layout, "missing", "b", "horizontal")).toBe(layout);
		expect(splitTerminalPane(layout, "a", "a", "horizontal")).toBe(layout);
		const split = splitTerminalPane(layout, "a", "b", "vertical");
		expect(splitTerminalPane(split, "a", "b", "horizontal")).toBe(split);
	});

	it("关闭分裂里的一个终端会折叠空出来的分裂节点", () => {
		const layout = reconcileTerminalLayout([], ["a"]);
		const split = splitTerminalPane(layout, "a", "b", "horizontal");
		const collapsed = reconcileTerminalLayout(split, ["b"]);
		expect(collapsed).toEqual([{ kind: "leaf", key: "b" }]);
		expect(terminalNodeKeys(collapsed[0] ?? { kind: "leaf", key: "" })).toEqual(["b"]);
	});

	it("按当前终端找到它所在的根节点", () => {
		const layout = reconcileTerminalLayout([], ["a", "b"]);
		const split = splitTerminalPane(layout, "a", "c", "vertical");
		expect(terminalRootContaining(split, "c")).toBe(split[0]);
		expect(terminalRootContaining(split, "b")).toBe(split[1]);
		expect(terminalRootContaining(split, undefined)).toBe(split[0]);
	});
});
