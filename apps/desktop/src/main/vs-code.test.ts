import { describe, expect, it } from "vitest";
import { detectVsCode, vsCodeCandidatePaths } from "./vs-code.ts";

describe("VS Code 安装检测", () => {
	it("按平台列出常见安装路径", () => {
		expect(
			vsCodeCandidatePaths("win32", { LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local" }, "C:\\Users\\u"),
		).toContain("C:\\Users\\u\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe");
		expect(vsCodeCandidatePaths("darwin", {}, "/Users/u")).toContain("/Applications/Visual Studio Code.app");
		expect(vsCodeCandidatePaths("linux", {}, "/home/u")).toContain("/usr/bin/code");
	});

	it("命中安装路径时直接判定已安装", async () => {
		let probed = false;
		const found = await detectVsCode({
			platform: "darwin",
			home: "/Users/u",
			exists: (path) => path === "/Applications/Visual Studio Code.app",
			probe: async () => {
				probed = true;
				return false;
			},
		});
		expect(found).toBe(true);
		expect(probed).toBe(false);
	});

	it("没有安装路径时回退探测 PATH 上的 code 命令", async () => {
		await expect(
			detectVsCode({
				platform: "linux",
				home: "/home/u",
				exists: () => false,
				probe: async () => true,
			}),
		).resolves.toBe(true);
		await expect(
			detectVsCode({
				platform: "linux",
				home: "/home/u",
				exists: () => false,
				probe: async () => false,
			}),
		).resolves.toBe(false);
	});
});
