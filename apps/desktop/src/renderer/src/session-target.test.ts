import { describe, expect, it } from "vitest";
import { sameTarget, setDraftProject, switchDraftHost, toSessionKey } from "./session-target.ts";

describe("session-target", () => {
	it("按 endpoint 与 file 构造联合会话键并区分不同主机同路径会话", () => {
		expect(toSessionKey("local", "/work/s1.jsonl")).toBe("local::/work/s1.jsonl");
		expect(toSessionKey("ssh://laptop", "/work/s1.jsonl")).toBe("ssh://laptop::/work/s1.jsonl");
		expect(toSessionKey("local", "/work/s1.jsonl")).not.toBe(toSessionKey("ssh://laptop", "/work/s1.jsonl"));
	});

	it("判断两个 ActiveTarget 是否相同", () => {
		expect(sameTarget(undefined, undefined)).toBe(true);
		expect(sameTarget({ endpoint: "local", file: "/a" }, undefined)).toBe(false);
		expect(sameTarget({ endpoint: "local", file: "/a" }, { endpoint: "local", file: "/a" })).toBe(true);
		expect(sameTarget({ endpoint: "local", file: "/a" }, { endpoint: "ssh://box", file: "/a" })).toBe(false);
	});

	it("switchDraftHost 切主机时原子清零目录，同主机时保持原引用", () => {
		const linux = { endpoint: "ssh://linux-box", cwd: "/home/zjzhu/repo" };
		expect(switchDraftHost(linux, "ssh://linux-box")).toBe(linux);
		expect(switchDraftHost(linux, "local")).toEqual({ endpoint: "local", cwd: undefined });
	});

	it("setDraftProject 保留有效项目路径并将空串或 scratch 目录收敛为 undefined", () => {
		const local = { endpoint: "local", cwd: undefined };
		expect(setDraftProject(local, "D:\\User\\Desktop\\facet")).toEqual({
			endpoint: "local",
			cwd: "D:\\User\\Desktop\\facet",
		});
		expect(setDraftProject(local, "")).toBe(local);
		expect(setDraftProject(local, "/home/zjzhu/.facet/scratch")).toBe(local);
		expect(setDraftProject(local, "C:\\Users\\me\\.facet\\scratch")).toBe(local);
		expect(setDraftProject(local, "/home/u/.facet-dev/scratch/2026-01-01")).toBe(local);
		const selected = { endpoint: "local", cwd: "D:\\User\\Desktop\\facet" };
		expect(setDraftProject(selected, "/home/zjzhu/.facet/scratch")).toEqual({
			endpoint: "local",
			cwd: undefined,
		});
	});
});
