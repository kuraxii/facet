import { describe, expect, it } from "vitest";
import {
	buildDirectoryMentionCandidates,
	parseRelativeMentionQuery,
	resolveMentionOpenTarget,
	resolveRelativeDirectory,
	resolveRelativeFilePath,
} from "./mention-path.ts";

describe("parseRelativeMentionQuery", () => {
	it("识别 ..、../ 与 ./ 相对目录查询，放过普通工作区查询", () => {
		expect(parseRelativeMentionQuery("..")).toEqual({
			dirPrefix: "",
			filter: "..",
			isParentPrefixOnly: true,
		});
		expect(parseRelativeMentionQuery("../")).toEqual({
			dirPrefix: "../",
			filter: "",
			isParentPrefixOnly: false,
		});
		expect(parseRelativeMentionQuery("../../repo/src/ap")).toEqual({
			dirPrefix: "../../repo/src/",
			filter: "ap",
			isParentPrefixOnly: false,
		});
		expect(parseRelativeMentionQuery("./docs/re")).toEqual({
			dirPrefix: "./docs/",
			filter: "re",
			isParentPrefixOnly: false,
		});
		expect(parseRelativeMentionQuery("src/app.ts")).toBeNull();
		expect(parseRelativeMentionQuery("readme")).toBeNull();
	});
});

describe("resolveRelativeDirectory", () => {
	it("正确解析 POSIX 与 Windows 下的多级上级目录与根边界", () => {
		expect(resolveRelativeDirectory("/home/u/work/facet", "../")).toBe("/home/u/work");
		expect(resolveRelativeDirectory("/home/u/work/facet", "../../repo/")).toBe("/home/u/repo");
		expect(resolveRelativeDirectory("/home/u", "../../../../../")).toBe("/");
		expect(resolveRelativeDirectory("C:\\work\\project\\facet", "../other/")).toBe(
			"C:\\work\\project\\other",
		);
		expect(resolveRelativeDirectory("C:\\work", "../../../")).toBe("C:\\");
		expect(resolveRelativeDirectory("relative/cwd", "../")).toBeUndefined();
	});
});

describe("resolveRelativeFilePath", () => {
	it("将 ../ 路径解析为绝对路径，工作区内路径或缺失 cwd 时保持原样", () => {
		expect(resolveRelativeFilePath("/home/u/work/facet", "../website/package.json")).toBe(
			"/home/u/work/website/package.json",
		);
		expect(resolveRelativeFilePath("C:\\work\\project\\facet", "../other/app.ts")).toBe(
			"C:\\work\\project\\other\\app.ts",
		);
		expect(resolveRelativeFilePath("/home/u/work/facet", "./README.md")).toBe("./README.md");
		expect(resolveRelativeFilePath(undefined, "../website/package.json")).toBe("../website/package.json");
	});
});

describe("resolveMentionOpenTarget", () => {
	it("将上级相对路径与绝对路径拆成父目录与文件名，工作区内路径原样保留", () => {
		expect(resolveMentionOpenTarget("/home/u/work/facet", "/home/u/work/website/package.json")).toEqual({
			cwd: "/home/u/work/website",
			path: "package.json",
		});
		expect(resolveMentionOpenTarget("/home/u/work/facet", "../website/package.json")).toEqual({
			cwd: "/home/u/work/website",
			path: "package.json",
		});
		expect(resolveMentionOpenTarget("/home/u/work/facet", "./README.md")).toEqual({
			cwd: "/home/u/work/facet",
			path: "README.md",
		});
		expect(resolveMentionOpenTarget("/home/u/work/facet", "src/app.ts")).toEqual({
			cwd: "/home/u/work/facet",
			path: "src/app.ts",
		});
	});
});

describe("buildDirectoryMentionCandidates", () => {
	it("保留顶部 ../ 导航项，区分目录与文件并按前缀过滤", () => {
		const entries = [
			{ name: "website", kind: "directory" as const },
			{ name: "facet", kind: "directory" as const },
			{ name: "notes.md", kind: "file" as const },
			{ name: "web-config.json", kind: "file" as const },
		];

		const all = buildDirectoryMentionCandidates("../", entries, "", "/home/u/work/facet");
		expect(all.map((item) => item.insertText)).toEqual([
			"../../",
			"../website/",
			"../facet/",
			"/home/u/work/notes.md",
			"/home/u/work/web-config.json",
		]);
		expect(all[0]?.isDirectory).toBe(true);
		expect(all[1]?.isDirectory).toBe(true);
		expect(all[1]?.source).toBe("directory");
		expect(all[3]?.isDirectory).toBeUndefined();
		expect(all[3]?.openablePath).toBe("/home/u/work/notes.md");

		const filtered = buildDirectoryMentionCandidates("../", entries, "web", "/home/u/work/facet");
		expect(filtered.map((item) => item.insertText)).toEqual(["../website/", "/home/u/work/web-config.json"]);
	});
});
