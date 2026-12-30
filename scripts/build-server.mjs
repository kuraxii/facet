/**
 * 打包独立的 server 产物。
 *
 * 产物是一个自带官方 Node 运行时的目录：
 *
 *   dist-server/
 *     bin/node            官方 Node（当前 LTS，随发行包分发）；Windows 上是 bin/node.exe
 *     lib/server.mjs      server 入口，esbuild 打成单个 ES 模块（源码里有顶层 await）
 *     lib/pty-server.mjs  终端子进程入口
 *     lib/codemode-worker.js  codemode 脚本的沙箱 worker（由 server 读成 data URL 在独立线程里跑脚本）
 *     lib/node_modules/node-pty/   原生模块（终端）
 *     lib/node_modules/quickjs-wasi/quickjs.wasm   codemode 用的 wasm 虚拟机
 *     skills/             随包分发的内置 skill（plugins/skills 原样拷过来）
 *
 * 桌面打包后把整个目录放进 `resources/server`；server 用 `bin/node lib/server.mjs` 启动，
 * 与桌面那份 Electron 运行时互不相干。
 *
 * 用法：node scripts/build-server.mjs [--node 26.13.1] [--extra-targets <dir>] [--pack <dir>]
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { chmod, copyFile, cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import {
	copyNodePty,
	DEFAULT_NODE_VERSION,
	ensureNodeBinary,
	nodeExecutableName,
	readNodeVersion,
} from "./build-server-runtime.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const outDir = join(root, "apps/desktop/dist-server");

const nodeVersion = readNodeVersion(root) ?? DEFAULT_NODE_VERSION;
const isWindows = process.platform === "win32";
const NODE_EXECUTABLE = nodeExecutableName(process.platform);

/** 打一个 ES 模块单文件。 */
async function bundle(entry, outfile) {
	await build({
		entryPoints: [entry],
		outfile,
		bundle: true,
		platform: "node",
		format: "esm",
		target: "node26",
		// 需要读自己目录里文件的模块只能外置，跟着产物一起拷过去：node-pty 找 .node，
		// photon 找与自身同目录的 wasm
		external: ["node-pty", "@silvia-odwyer/photon-node"],
		// 源码里的 .ts 相对导入由 esbuild 直接处理
		resolveExtensions: [".ts", ".js", ".json"],
		// 依赖里还有 CJS 包（cross-spawn 之类）用 require 取内置模块，ES 输出下要给它们一个
		// 真的 require，否则 esbuild 的 shim 会抛「Dynamic require is not supported」
		banner: {
			js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
		},
		logLevel: "warning",
		// 让 pi-coding-agent 走内置 VIRTUAL_MODULES 与 jiti/static，避免打包后按 __dirname 解析 ../../index.js 报找不到模块
		define: { "process.env.NODE_ENV": '"production"', PI_BUNDLED_NODE: "true" },
	});
}

/** bundled-node 下 pi-coding-agent 约定的 codemode worker 文件名。 */
export const CODEMODE_WORKER_FILENAME = "codemode-worker.js";

/** codemode worker 独立打包入口。 */
export const CODEMODE_WORKER_ENTRY = join(
	root,
	"node_modules",
	"@earendil-works",
	"pi-coding-agent",
	"dist",
	"extensions",
	"codemode",
	"worker.js",
);

/**
 * 单独打包 codemode 的 QuickJS 沙箱 worker。
 *
 * pi-coding-agent 的 `getCodemodeWorkerSpecifier()` 在 bundled-node 下会把
 * `lib/codemode-worker.js` 读成 `data:` URL 启动 worker 线程；因此这里不得注入
 * `createRequire(import.meta.url)` banner（Node 会拒绝给 data URL 创建 require），
 * 也不留相对导入。
 */
export async function bundleCodemodeWorker(entry, outfile) {
	await build({
		entryPoints: [entry],
		outfile,
		bundle: true,
		platform: "node",
		format: "esm",
		target: "node26",
		resolveExtensions: [".ts", ".js", ".json"],
		logLevel: "warning",
		define: { "process.env.NODE_ENV": '"production"' },
	});
}

/**
 * 拷随包分发的内置 skill。
 *
 * skill 是 markdown 加 python 脚本，esbuild 打不进单文件，只能原样放进产物根目录；
 * `packages/agent/src/builtin-skills.ts` 按 `../skills` 从 `lib/server.mjs` 找过来。
 * 源码里的 `plugins/skills` 是子模块，整体拷过去时跳过它自己的 `.git`。
 * 要拷哪些 skill 由子模块的 `sources.json` 说了算，这里不另抄一份名单：清单里的每个
 * skill 都得有 `SKILL.md`，缺了说明子模块没拉全或清单与目录对不上。
 */
async function copyBuiltinSkills(target) {
	const source = join(root, "plugins", "skills");
	const manifestPath = join(source, "sources.json");
	if (!existsSync(manifestPath)) {
		throw new Error("内置 skill 缺 sources.json：先跑 git submodule update --init --recursive");
	}
	const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
	const expected = Object.keys(manifest.skills ?? {});
	if (expected.length === 0) {
		throw new Error("内置 skill 清单 sources.json 里没有 skill");
	}
	for (const name of expected) {
		if (!existsSync(join(source, name, "SKILL.md"))) {
			throw new Error(`内置 skill 缺 ${name}：先跑 git submodule update --init --recursive`);
		}
	}
	await cp(source, join(target, "skills"), {
		recursive: true,
		filter: (entry) => !basename(entry).startsWith(".git"),
	});
}

/**
 * 拷 pi 的扩展转译器。
 *
 * pi 的 jiti 加载器用 `createRequire(import.meta.url)("../dist/babel.cjs")` 取转译器；
 * 打进单文件后 `import.meta.url` 指向 `<产物>/lib/server.mjs`，于是它会去
 * `<产物>/dist/babel.cjs` 找。缺这个文件时所有文件扩展都加载失败，错误只进扩展 issues。
 */
async function copyExtensionTransform(target) {
	const source = join(root, "node_modules", "jiti", "dist", "babel.cjs");
	await mkdir(target, { recursive: true });
	await copyFile(source, join(target, "babel.cjs"));
}

/**
 * 拷入额外平台/架构的 server 运行时（`bin/node` 与 `node-pty/`），供桌面端离线跨架构 SSH 自动安装。
 *
 * 目录结构：`<extraDir>/<platform>-<arch>/{bin/node, node-pty/}`。与本机同平台架构的条目自动跳过
 * （本机已在产物根目录）；返回所有已合入的 `<platform>-<arch>` 键列表。
 */
async function copyExtraTargets(extraDir, targetRoot) {
	if (extraDir === undefined || !existsSync(extraDir)) {
		return [];
	}
	const hostKey = `${process.platform}-${process.arch}`;
	const installed = [];
	const entries = await readdir(extraDir, { withFileTypes: true });
	for (const entry of entries) {
		if (!entry.isDirectory()) {
			continue;
		}
		const key = entry.name;
		if (!/^[a-z0-9]+-[a-z0-9]+$/.test(key) || key === hostKey) {
			continue;
		}
		const srcDir = join(extraDir, key);
		const [targetPlatform] = key.split("-");
		const nodeBin = join(srcDir, "bin", nodeExecutableName(targetPlatform));
		const ptyPkg = join(srcDir, "node-pty", "package.json");
		if (!existsSync(nodeBin) || !existsSync(ptyPkg)) {
			throw new Error(
				`额外目标 ${key} 不完整：需要 bin/${nodeExecutableName(targetPlatform)} 与 node-pty/package.json`,
			);
		}
		const destDir = join(targetRoot, "targets", key);
		await mkdir(join(destDir, "bin"), { recursive: true });
		await copyFile(nodeBin, join(destDir, "bin", nodeExecutableName(targetPlatform)));
		if (targetPlatform !== "win32" && !isWindows) {
			await chmod(join(destDir, "bin", nodeExecutableName(targetPlatform)), 0o755);
		}
		await cp(join(srcDir, "node-pty"), join(destDir, "node-pty"), { recursive: true });
		installed.push(key);
		console.log(`[server] 已嵌入远端运行时：${key}`);
	}
	return installed;
}

function readExtraTargetsDir() {
	const index = process.argv.indexOf("--extra-targets");
	if (index >= 0) {
		const value = process.argv[index + 1]?.trim();
		if (value !== undefined && value.length > 0) {
			return resolve(value);
		}
	}
	const envDir = process.env.FACET_SERVER_EXTRA_TARGETS?.trim();
	return envDir !== undefined && envDir.length > 0 ? resolve(envDir) : undefined;
}

function readPackDir() {
	const index = process.argv.indexOf("--pack");
	if (index >= 0) {
		const value = process.argv[index + 1]?.trim();
		if (value !== undefined && value.length > 0) {
			return resolve(value);
		}
	}
	return undefined;
}

/**
 * 将当前单架构的 `dist-server` 打包为独立可发布的归档文件（不含 `targets/` 目录）。
 *
 * Linux / macOS 产出 `facet-server-<version>-<platform>-<arch>.tar.gz`；
 * Windows 产出 `facet-server-<version>-win32-<arch>.zip`。
 */
async function packStandaloneServer(packDir, version) {
	await mkdir(packDir, { recursive: true });
	const ext = isWindows ? "zip" : "tar.gz";
	const archiveName = `facet-server-${version}-${process.platform}-${process.arch}.${ext}`;
	const archivePath = join(packDir, archiveName);
	await rm(archivePath, { force: true });
	if (isWindows) {
		execFileSync("tar", ["-a", "-cf", archivePath, "-C", outDir, "."], { stdio: "inherit" });
	} else {
		execFileSync("tar", ["-czf", archivePath, "-C", outDir, "."], { stdio: "inherit" });
	}
	const sizeMb = ((await stat(archivePath)).size / (1024 * 1024)).toFixed(1);
	console.log(`[server] 独立发布包：${archivePath} (${sizeMb} MB)`);
}

/** 递归统计产物体积，`du` 只有 unix 有。 */
async function directorySize(dir) {
	let total = 0;
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name);
		total += entry.isDirectory() ? await directorySize(path) : (await stat(path)).size;
	}
	return total;
}

/** 拷 wasm 虚拟机、它的 JS 封装与 package.json；类型声明与扩展模块的 .so 用不上。 */
async function copyQuickJs(target) {
	const source = join(root, "node_modules", "quickjs-wasi");
	await mkdir(target, { recursive: true });
	for (const item of ["package.json", "quickjs.wasm", "LICENSE", "dist"]) {
		await cp(join(source, item), join(target, item), { recursive: true });
	}
}

/**
 * 拷图片缩放用的 Photon。
 *
 * pi 把消息里的图片缩到内联上限要用 Photon（Rust 编译成 wasm）。它按自己所在目录读
 * photon_rs_bg.wasm，esbuild 打成一个文件之后这个目录就没了；整包外置再原样拷过来，
 * 它才能按包内路径找到 wasm。缺了它，图片会被替换成一行说明文字，模型看不到图。
 */
async function copyPhoton(target) {
	const source = join(root, "node_modules", "@silvia-odwyer", "photon-node");
	await mkdir(target, { recursive: true });
	for (const item of ["package.json", "photon_rs.js", "photon_rs_bg.js", "photon_rs_bg.wasm", "LICENSE.md"]) {
		await copyFile(join(source, item), join(target, item));
	}
}

async function main() {
	console.log(`[server] 目标目录 ${outDir}`);
	await rm(outDir, { recursive: true, force: true });
	await mkdir(join(outDir, "bin"), { recursive: true });
	await mkdir(join(outDir, "lib"), { recursive: true });

	const node = await ensureNodeBinary({ nodeVersion });
	await copyFile(node, join(outDir, "bin", NODE_EXECUTABLE));
	// Windows 的可执行位由扩展名决定，没有权限位要设
	if (!isWindows) {
		await chmod(join(outDir, "bin", NODE_EXECUTABLE), 0o755);
	}
	console.log(`[server] 自带 Node ${nodeVersion}`);

	await bundle(join(root, "apps/server/src/main.ts"), join(outDir, "lib/server.mjs"));
	await bundle(join(root, "apps/server/src/pty-server-child.ts"), join(outDir, "lib/pty-server.mjs"));
	await bundle(join(root, "apps/server/src/plugin-host-child.ts"), join(outDir, "lib/plugin-host-child.mjs"));
	await copyExtensionTransform(join(outDir, "dist"));
	await copyBuiltinSkills(outDir);
	await copyNodePty(join(outDir, "lib", "node_modules", "node-pty"), { root });

	// codemode 在自己的 worker 线程里跑脚本：pi-coding-agent 在 bundled-node 下按 server.mjs 旁边的
	// `lib/codemode-worker.js` 读成 data URL 启动 worker，再按包名解析 `quickjs-wasi/quickjs.wasm`
	await bundleCodemodeWorker(CODEMODE_WORKER_ENTRY, join(outDir, "lib", CODEMODE_WORKER_FILENAME));
	await copyQuickJs(join(outDir, "lib", "node_modules", "quickjs-wasi"));
	await copyPhoton(join(outDir, "lib", "node_modules", "@silvia-odwyer", "photon-node"));

	const version = JSON.parse(await readFile(join(root, "package.json"), "utf8")).version;
	const buildId = resolveBuildId(version);
	const hostTarget = `${process.platform}-${process.arch}`;
	await writeFile(
		join(outDir, "package.json"),
		`${JSON.stringify({ name: "facet-server", version, private: true, main: "lib/server.mjs" }, null, 2)}\n`,
	);
	// 先写入单架构清单并按需打出独立 server 发布包（不带 targets/，避免多架构冗余体积）
	await writeFile(
		join(outDir, "manifest.json"),
		`${JSON.stringify({ version, buildId, platform: process.platform, arch: process.arch, targets: [hostTarget] }, null, 2)}\n`,
	);
	const packDir = readPackDir();
	if (packDir !== undefined) {
		await packStandaloneServer(packDir, version);
	}

	// 再拷入额外远端架构运行时并更新 manifest.json，供桌面包离线跨架构 SSH 自动安装
	const extraTargets = await copyExtraTargets(readExtraTargetsDir(), outDir);
	const targets = [...new Set([hostTarget, ...extraTargets])].sort();
	if (extraTargets.length > 0) {
		await writeFile(
			join(outDir, "manifest.json"),
			`${JSON.stringify({ version, buildId, platform: process.platform, arch: process.arch, targets }, null, 2)}\n`,
		);
	}

	const megabytes = Math.round((await directorySize(outDir)) / (1024 * 1024));
	console.log(`[server] 完成：${megabytes}M (${buildId}, targets: ${targets.join(", ")})`);
}

/**
 * 推导本次 server 产物的版本目录标识。
 *
 * 夜间包版本号已经自带 `<version>-<sha>-nightly` 直接沿用；其余构建补上 7 位短 commit sha，
 * 确保同一主版本下的开发/修补构建也能在远端触发版本区分与平滑升级。
 */
function resolveBuildId(version) {
	if (version.includes("-nightly")) {
		return version;
	}
	try {
		const sha = execFileSync("git", ["rev-parse", "--short=7", "HEAD"], {
			cwd: root,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
		if (/^[0-9a-f]{7,}$/i.test(sha)) {
			return `${version}-${sha}`;
		}
	} catch {
		// 非 git 目录（如源码压缩包）退回 package.json 版本号
	}
	return version;
}

const isDirectRun =
	process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isDirectRun) {
	await main();
}
