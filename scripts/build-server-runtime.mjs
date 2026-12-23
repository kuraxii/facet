/**
 * 打包单个平台/架构的 server 运行时最小子集（仅平台专属二进制）。
 *
 * 产物目录结构：
 *
 *   <outDir>/
 *     bin/node            官方 Node 运行时（Windows 为 bin/node.exe）
 *     node-pty/           当前平台编译好的原生 node-pty 模块
 *     runtime.json        记录 { nodeVersion, platform, arch }
 *
 * CI 的 Stage 1 在各平台 runner 上运行本脚本产出轻量运行时 artifact；
 * Stage 2 的桌面构建通过 `build-server.mjs --extra-targets <dir>` 将其他架构运行时合入
 * `dist-server/targets/<platform>-<arch>/`，实现离线多架构 SSH 自动安装。
 *
 * 用法：node scripts/build-server-runtime.mjs [--out <dir>] [--node 26.13.1]
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { chmod, copyFile, cp, mkdir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const defaultCacheDir = join(homedir(), ".cache", "facet-node");

/** 自带的 Node 版本缺省值（优先读仓库根 `.node-version`）。 */
export const DEFAULT_NODE_VERSION = "26.13.1";

/** 读取 `--node` 参数或仓库根 `.node-version`。 */
export function readNodeVersion(repoRoot = root) {
	const index = process.argv.indexOf("--node");
	if (index >= 0) {
		const value = process.argv[index + 1]?.trim();
		if (value !== undefined && value.length > 0) {
			return value;
		}
	}
	try {
		const value = readFileSync(join(repoRoot, ".node-version"), "utf8").trim();
		return value.length > 0 ? value : undefined;
	} catch {
		return undefined;
	}
}

/** 对应平台的可执行文件名（Windows 带 `.exe`）。 */
export function nodeExecutableName(platform = process.platform) {
	return platform === "win32" ? "node.exe" : "node";
}

/** 用 fetch 下载文件，避免引入额外依赖。 */
async function download(url, file) {
	const response = await fetch(url);
	if (!response.ok) {
		throw new Error(`下载失败 ${response.status} ${url}`);
	}
	await writeFile(file, Buffer.from(await response.arrayBuffer()));
}

/**
 * 取官方 Node 运行时二进制并缓存到 `~/.cache/facet-node`。
 *
 * 官方 Node 发行包命名把 `win32` 写作 `win`，其余与 `process.platform` 一致。
 */
export async function ensureNodeBinary(options = {}) {
	const platform = options.platform ?? process.platform;
	const arch = options.arch ?? process.arch;
	const nodeVersion = options.nodeVersion ?? readNodeVersion() ?? DEFAULT_NODE_VERSION;
	const cacheDir = options.cacheDir ?? defaultCacheDir;
	const isWindows = platform === "win32";
	const nodePlatform = isWindows ? "win" : platform;
	const executable = nodeExecutableName(platform);
	const tag = `node-v${nodeVersion}-${nodePlatform}-${arch}`;
	const extension = isWindows ? ".zip" : ".tar.xz";
	const archive = join(cacheDir, `${tag}${extension}`);
	const extracted = join(cacheDir, tag);
	const binary = isWindows ? join(extracted, executable) : join(extracted, "bin", executable);
	if (existsSync(binary)) {
		return binary;
	}
	await mkdir(cacheDir, { recursive: true });
	if (!existsSync(archive)) {
		const url = `https://nodejs.org/dist/v${nodeVersion}/${tag}${extension}`;
		console.log(`[server-runtime] 下载 ${url}`);
		await download(url, archive);
	}
	execFileSync("tar", ["-xf", archive, "-C", cacheDir], { stdio: "inherit" });
	if (!existsSync(binary)) {
		throw new Error(`解包后没有找到 ${binary}`);
	}
	return binary;
}

/**
 * 只拷 node-pty 跑起来需要的那部分（含当前平台编译产物或预编译产物）。
 */
export async function copyNodePty(target, options = {}) {
	const repoRoot = options.root ?? root;
	const platform = options.platform ?? process.platform;
	const arch = options.arch ?? process.arch;
	const source = join(repoRoot, "node_modules", "node-pty");
	await mkdir(target, { recursive: true });
	for (const item of ["lib", "package.json", "LICENSE"]) {
		await cp(join(source, item), join(target, item), { recursive: true });
	}
	if (existsSync(join(source, "build"))) {
		await cp(join(source, "build"), join(target, "build"), { recursive: true });
	}
	const prebuild = join(source, "prebuilds", `${platform}-${arch}`);
	if (existsSync(prebuild)) {
		await cp(prebuild, join(target, "prebuilds", `${platform}-${arch}`), { recursive: true });
	}
	await rm(join(target, "build", "Release", "obj.target"), { recursive: true, force: true });
}

function readOutDir() {
	const index = process.argv.indexOf("--out");
	if (index >= 0) {
		const value = process.argv[index + 1]?.trim();
		if (value !== undefined && value.length > 0) {
			return resolve(value);
		}
	}
	return join(root, "dist-server-runtime", `${process.platform}-${process.arch}`);
}

async function main() {
	const outDir = readOutDir();
	const nodeVersion = readNodeVersion() ?? DEFAULT_NODE_VERSION;
	const executable = nodeExecutableName(process.platform);
	console.log(`[server-runtime] 目标目录 ${outDir} (${process.platform}-${process.arch})`);
	await rm(outDir, { recursive: true, force: true });
	await mkdir(join(outDir, "bin"), { recursive: true });

	const node = await ensureNodeBinary({ nodeVersion });
	await copyFile(node, join(outDir, "bin", executable));
	if (process.platform !== "win32") {
		await chmod(join(outDir, "bin", executable), 0o755);
	}
	await copyNodePty(join(outDir, "node-pty"));
	await writeFile(
		join(outDir, "runtime.json"),
		`${JSON.stringify({ nodeVersion, platform: process.platform, arch: process.arch }, null, 2)}\n`,
	);
	console.log(`[server-runtime] 完成：Node ${nodeVersion} (${process.platform}-${process.arch})`);
}

const isDirectRun =
	process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isDirectRun) {
	await main();
}
