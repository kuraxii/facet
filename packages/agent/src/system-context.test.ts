import { describe, expect, it } from "vitest";
import { matchesSystemContextScope, sameStringSet } from "./system-context.ts";

describe("matchesSystemContextScope", () => {
	it("global 作用域匹配任意会话目录", () => {
		expect(matchesSystemContextScope({ kind: "global" }, "/repo/a")).toBe(true);
		expect(matchesSystemContextScope({ kind: "global" }, "")).toBe(true);
	});

	it("project 作用域归一化后匹配同目录，拒绝不同目录或空目录", () => {
		expect(matchesSystemContextScope({ kind: "project", cwd: "/repo/a/" }, "/repo/a")).toBe(true);
		expect(matchesSystemContextScope({ kind: "project", cwd: "/repo/a" }, "/repo/b")).toBe(false);
		expect(matchesSystemContextScope({ kind: "project", cwd: "/repo/a" }, "")).toBe(false);
		expect(matchesSystemContextScope({ kind: "project", cwd: " " }, "/repo/a")).toBe(false);
	});
});

describe("sameStringSet", () => {
	it("忽略顺序与重复项比较集合内容", () => {
		expect(sameStringSet(undefined, [])).toBe(true);
		expect(sameStringSet(["a", "b", "a"], ["b", "a"])).toBe(true);
		expect(sameStringSet(["a"], ["a", "b"])).toBe(false);
		expect(sameStringSet(["a"], ["b"])).toBe(false);
	});
});
