/**
 * 插件清单解析、安全路径校验与 HTML 内联单测。
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { inlinePluginPageHtml, parsePluginManifest, resolveSafePluginPath } from "./plugin-manifest.ts";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "facet-plugin-manifest-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(async () => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir !== undefined) {
			await rm(dir, { recursive: true, force: true });
		}
	}
});

describe("parsePluginManifest", () => {
	it("解析完整有效的插件清单并归一化默认字段", () => {
		const result = parsePluginManifest({
			id: "facet-im",
			name: "IM 机器人",
			version: "1.0.0",
			description: " 接入多平台 IM ",
			icon: "message-square",
			entry: "./dist/server.mjs",
			permissions: ["sessions:read", "sessions:read", "secrets"],
			ui: {
				pages: [
					{
						id: "main",
						title: "IM 机器人",
						entry: "./ui/index.html",
						sidebarDefault: true,
					},
				],
			},
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.manifest.id).toBe("facet-im");
		expect(result.manifest.readme).toBe("README.md");
		expect(result.manifest.permissions).toEqual(["sessions:read", "secrets"]);
		expect(result.manifest.pages).toEqual([
			{
				id: "main",
				title: "IM 机器人",
				entry: "./ui/index.html",
				sidebarDefault: true,
			},
		]);
	});

	it("拒绝非法 id、重复页面 id 与越界路径", () => {
		expect(parsePluginManifest({ id: "Bad_ID", name: "x", version: "1.0.0" }).ok).toBe(false);
		expect(parsePluginManifest({ id: "ok-id", name: "x", version: "1.0.0", entry: "../outside.js" }).ok).toBe(
			false,
		);
		expect(
			parsePluginManifest({
				id: "ok-id",
				name: "x",
				version: "1.0.0",
				ui: {
					pages: [
						{ id: "dup", title: "A", entry: "a.html" },
						{ id: "dup", title: "B", entry: "b.html" },
					],
				},
			}).ok,
		).toBe(false);
	});

	it("支持无 entry 的 declarative 声明式页面并拒绝非法 mode", () => {
		const okResult = parsePluginManifest({
			id: "facet-im",
			name: "IM 机器人",
			version: "0.2.0",
			ui: {
				pages: [
					{
						id: "main",
						title: "IM 机器人",
						mode: "declarative",
						viewRpc: "im.render",
						sidebarDefault: true,
					},
				],
			},
		});
		expect(okResult.ok).toBe(true);
		if (okResult.ok) {
			expect(okResult.manifest.pages[0]).toEqual({
				id: "main",
				title: "IM 机器人",
				mode: "declarative",
				viewRpc: "im.render",
				entry: "",
				sidebarDefault: true,
			});
		}

		expect(
			parsePluginManifest({
				id: "facet-im",
				name: "IM 机器人",
				version: "0.2.0",
				ui: { pages: [{ id: "main", title: "IM", mode: "native", entry: "a.html" }] },
			}).ok,
		).toBe(false);
	});
});

describe("resolveSafePluginPath", () => {
	it("拒绝绝对路径与 ../ 逃逸", () => {
		expect(() => resolveSafePluginPath("/tmp/plugin", "../secret.json")).toThrow();
		expect(() => resolveSafePluginPath("/tmp/plugin", "/etc/passwd")).toThrow();
		expect(resolveSafePluginPath("/tmp/plugin", "./ui/index.html")).toContain("ui");
	});
});

describe("inlinePluginPageHtml", () => {
	it("内联相对样式与脚本，保留外链并转义闭合标签", async () => {
		const dir = await makeTempDir();
		await mkdir(join(dir, "ui"), { recursive: true });
		await writeFile(join(dir, "ui", "style.css"), "body { color: var(--fg-default); }", "utf8");
		await writeFile(join(dir, "ui", "app.js"), 'console.log("</script>");', "utf8");
		await writeFile(
			join(dir, "ui", "index.html"),
			[
				"<!doctype html><html><head>",
				'<link rel="stylesheet" href="./style.css">',
				'<link rel="stylesheet" href="https://example.com/ext.css">',
				"</head><body>",
				'<script type="module" src="./app.js"></script>',
				"</body></html>",
			].join(""),
			"utf8",
		);
		const html = await inlinePluginPageHtml(dir, "./ui/index.html");
		expect(html).toContain("var(--fg-default)");
		expect(html).toContain('<link rel="stylesheet" href="https://example.com/ext.css">');
		expect(html).toContain("<\\/script>");
		expect(html).toContain('type="module"');
		expect(html).not.toContain('src="./app.js"');
	});

	it("拒绝逃逸插件根目录的静态资源引用", async () => {
		const dir = await makeTempDir();
		await mkdir(join(dir, "ui"), { recursive: true });
		await writeFile(join(dir, "ui", "index.html"), '<script src="../../escape.js"></script>', "utf8");
		await expect(inlinePluginPageHtml(dir, "./ui/index.html")).rejects.toThrow();
	});

	it("超出字节上限时拒绝返回", async () => {
		const dir = await makeTempDir();
		await mkdir(join(dir, "ui"), { recursive: true });
		await writeFile(join(dir, "ui", "index.html"), "a".repeat(200), "utf8");
		await expect(inlinePluginPageHtml(dir, "./ui/index.html", 64)).rejects.toThrow();
	});
});
