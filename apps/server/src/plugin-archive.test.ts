/**
 * 插件归档安全解压与 GitHub Release 解析单测。
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	downloadPluginArchive,
	extractTarGz,
	fetchLatestGitHubPluginRelease,
	isArchiveUrl,
	parseGitHubRepo,
} from "./plugin-archive.ts";
import { buildTestTarGz } from "./plugin-archive-fixture.ts";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), prefix));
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

describe("parseGitHubRepo & isArchiveUrl", () => {
	it("识别 GitHub 仓库简写与完整 URL，以及归档地址", () => {
		expect(parseGitHubRepo("github:kuraxii/facet-im")).toEqual({ owner: "kuraxii", repo: "facet-im" });
		expect(parseGitHubRepo("https://github.com/kuraxii/facet-im")).toEqual({
			owner: "kuraxii",
			repo: "facet-im",
		});
		expect(parseGitHubRepo("git:https://github.com/kuraxii/facet-im.git")).toEqual({
			owner: "kuraxii",
			repo: "facet-im",
		});
		expect(parseGitHubRepo("https://example.com/a/b.git")).toBeUndefined();
		expect(isArchiveUrl("https://example.com/facet-im-v0.2.0.tar.gz")).toBe(true);
		expect(isArchiveUrl("archive:https://example.com/pkg")).toBe(true);
		expect(isArchiveUrl("https://github.com/kuraxii/facet-im")).toBe(false);
	});
});

describe("extractTarGz", () => {
	it("自动剥离单一顶层目录并还原文件内容", async () => {
		const dir = await makeTempDir("facet-tar-ok-");
		const archive = buildTestTarGz([
			{ name: "facet-im-v0.2.0/facet-plugin.json", content: '{"id":"facet-im"}' },
			{ name: "facet-im-v0.2.0/dist/server.mjs", content: "export {};" },
		]);
		await extractTarGz(archive, dir);
		expect(await readFile(join(dir, "facet-plugin.json"), "utf8")).toBe('{"id":"facet-im"}');
		expect(await readFile(join(dir, "dist", "server.mjs"), "utf8")).toBe("export {};");
	});

	it("拒绝路径穿越与符号链接", async () => {
		const dir = await makeTempDir("facet-tar-bad-");
		const traversal = buildTestTarGz([{ name: "../escape.txt", content: "bad" }]);
		await expect(extractTarGz(traversal, dir)).rejects.toThrow(/traversal/i);

		const symlink = buildTestTarGz([{ name: "link", content: "", typeflag: "2" }]);
		await expect(extractTarGz(symlink, dir)).rejects.toThrow(/Links are not allowed/i);
	});
});

describe("fetchLatestGitHubPluginRelease", () => {
	it("挑选匹配的 tar.gz 资产并处理 404", async () => {
		const fetchMock = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						tag_name: "v0.3.0",
						assets: [
							{ name: "checksums.txt", browser_download_url: "https://example.com/checksums.txt" },
							{
								name: "facet-im-v0.3.0.tar.gz",
								browser_download_url: "https://example.com/facet-im-v0.3.0.tar.gz",
							},
						],
					}),
					{ status: 200 },
				),
			)
			.mockResolvedValueOnce(new Response("not found", { status: 404 }));

		const release = await fetchLatestGitHubPluginRelease("kuraxii", "facet-im", fetchMock);
		expect(release).toEqual({
			tag: "v0.3.0",
			version: "0.3.0",
			assetName: "facet-im-v0.3.0.tar.gz",
			downloadUrl: "https://example.com/facet-im-v0.3.0.tar.gz",
		});
		expect(await fetchLatestGitHubPluginRelease("kuraxii", "empty", fetchMock)).toBeUndefined();
	});
});

describe("downloadPluginArchive", () => {
	it("流式读取时超出 maxBytes 立即取消并抛错（即使 content-length 谎报较小值）", async () => {
		let cancelled = false;
		const stream = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new Uint8Array(64));
				controller.enqueue(new Uint8Array(64));
			},
			cancel() {
				cancelled = true;
			},
		});
		const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
			new Response(stream, {
				status: 200,
				headers: { "content-length": "10" },
			}),
		);
		await expect(downloadPluginArchive("https://example.com/pkg.tar.gz", fetchMock, 100)).rejects.toThrow(
			/size limit/i,
		);
		expect(cancelled).toBe(true);
	});
});
