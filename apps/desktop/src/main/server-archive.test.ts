import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { createTargetServerArchiveStream, resolveArchiveFileMode } from "./server-archive.ts";

const tempDirs: string[] = [];

afterEach(async () => {
	await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

interface ParsedTarEntry {
	path: string;
	mode: number;
	content: Buffer;
}

/** 极简 ustar + PAX 解析器，用于在单测中不依赖外部 `tar` 命令校验归档内容与权限位。 */
function parseTarBuffer(tar: Buffer): ParsedTarEntry[] {
	const out: ParsedTarEntry[] = [];
	let offset = 0;
	let pendingPaxPath: string | undefined;

	while (offset + 512 <= tar.length) {
		const header = tar.subarray(offset, offset + 512);
		if (header.every((byte) => byte === 0)) {
			break;
		}
		const rawName = header.subarray(0, 100).toString("utf8").replace(/\0.*$/, "");
		const mode = Number.parseInt(header.subarray(100, 108).toString("ascii").replace(/\0.*$/, "").trim(), 8);
		const size = Number.parseInt(header.subarray(124, 136).toString("ascii").replace(/\0.*$/, "").trim(), 8);
		const typeflag = String.fromCharCode(header[156] ?? 0);
		offset += 512;
		const content = tar.subarray(offset, offset + size);
		offset += Math.ceil(size / 512) * 512;

		if (typeflag === "x") {
			const text = content.toString("utf8");
			const match = / path=([^\n]+)\n/.exec(text);
			pendingPaxPath = match?.[1];
			continue;
		}
		out.push({
			path: pendingPaxPath ?? rawName,
			mode,
			content: Buffer.from(content),
		});
		pendingPaxPath = undefined;
	}
	return out;
}

async function readAll(stream: NodeJS.ReadableStream): Promise<Buffer> {
	const chunks: Buffer[] = [];
	for await (const chunk of stream) {
		chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : (chunk as Buffer));
	}
	return Buffer.concat(chunks);
}

describe("server-archive", () => {
	it("assigns POSIX executable mode 0755 to bin/node and node-pty spawn-helper", () => {
		expect(resolveArchiveFileMode("bin/node", 0o644)).toBe(0o755);
		expect(resolveArchiveFileMode("lib/node_modules/node-pty/build/Release/spawn-helper", 0o644)).toBe(0o755);
		expect(resolveArchiveFileMode("lib/server.mjs", 0o644)).toBe(0o644);
	});

	it("assembles cross-platform tar.gz from shared files and targets/<platform>-<arch> without leaking targets/", async () => {
		const dir = await mkdtemp(join(tmpdir(), "facet-archive-"));
		tempDirs.push(dir);

		// 模拟 Windows 桌面端目录：根目录是 win32-x64，targets/ 里嵌入 linux-arm64
		await mkdir(join(dir, "bin"), { recursive: true });
		await mkdir(join(dir, "lib", "node_modules", "node-pty"), { recursive: true });
		await mkdir(join(dir, "lib", "node_modules", "quickjs-wasi"), { recursive: true });
		const longSkillDir = join(
			dir,
			"skills",
			"very-long-skill-directory-name-exceeding-ustar-hundred-byte-limit-for-pax-verification",
			"nested-guides",
		);
		await mkdir(longSkillDir, { recursive: true });
		await mkdir(join(dir, "targets", "linux-arm64", "bin"), { recursive: true });
		await mkdir(join(dir, "targets", "linux-arm64", "node-pty", "build", "Release"), { recursive: true });

		await writeFile(join(dir, "bin", "node.exe"), "WIN32_NODE");
		await writeFile(join(dir, "lib", "server.mjs"), "export const ok = true;\n");
		await writeFile(join(dir, "lib", "node_modules", "node-pty", "package.json"), '{"win":true}');
		await writeFile(join(dir, "lib", "node_modules", "quickjs-wasi", "quickjs.wasm"), "WASM");
		await writeFile(join(longSkillDir, "SKILL.md"), "# Long path skill\n");
		await writeFile(join(dir, "targets", "linux-arm64", "bin", "node"), "LINUX_ARM64_NODE");
		await writeFile(join(dir, "targets", "linux-arm64", "node-pty", "package.json"), '{"linuxArm64":true}');
		await writeFile(
			join(dir, "targets", "linux-arm64", "node-pty", "build", "Release", "spawn-helper"),
			"HELPER_BIN",
		);

		const archive = createTargetServerArchiveStream(
			dir,
			{ platform: "linux", arch: "arm64" },
			{ buildId: "0.4.0-abc1234", platform: "win32", arch: "x64" },
		);
		const [gzBuf] = await Promise.all([readAll(archive.stream), archive.done]);
		const entries = parseTarBuffer(gunzipSync(gzBuf));
		const byPath = new Map(entries.map((entry) => [entry.path, entry]));

		// 不应包含 targets/ 或 Windows 的 node.exe
		expect(entries.some((entry) => entry.path.startsWith("targets/"))).toBe(false);
		expect(byPath.has("bin/node.exe")).toBe(false);

		// 平台专属文件取自 targets/linux-arm64 并带有 0755 可执行位
		expect(byPath.get("bin/node")?.content.toString("utf8")).toBe("LINUX_ARM64_NODE");
		expect(byPath.get("bin/node")?.mode).toBe(0o755);
		expect(byPath.get("lib/node_modules/node-pty/package.json")?.content.toString("utf8")).toBe(
			'{"linuxArm64":true}',
		);
		expect(byPath.get("lib/node_modules/node-pty/build/Release/spawn-helper")?.mode).toBe(0o755);

		// 公共文件与超过 100 字节的长路径均完整保留
		expect(byPath.get("lib/server.mjs")?.content.toString("utf8")).toBe("export const ok = true;\n");
		expect(byPath.get("lib/node_modules/quickjs-wasi/quickjs.wasm")?.content.toString("utf8")).toBe("WASM");
		const longEntry = entries.find((entry) => entry.path.endsWith("/nested-guides/SKILL.md"));
		expect(longEntry?.path.length).toBeGreaterThan(100);
		expect(longEntry?.content.toString("utf8")).toBe("# Long path skill\n");

		// manifest.json 反映目标平台
		const manifestJson = JSON.parse(byPath.get("manifest.json")?.content.toString("utf8") ?? "{}") as {
			buildId: string;
			platform: string;
			arch: string;
		};
		expect(manifestJson).toEqual({
			buildId: "0.4.0-abc1234",
			platform: "linux",
			arch: "arm64",
		});
	});
});
