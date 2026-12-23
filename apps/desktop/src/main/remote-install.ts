/**
 * 远端 `~/.facet-server` 的探测、桌面端互斥检查、版本化原子安装与平滑重启升级。
 *
 * 远端 server 与远端可能存在的桌面端彻底隔离：
 * - 正式版：`~/.facet-server/{bin/<buildId>, data/, run/}`，socket 优先
 *   `$XDG_RUNTIME_DIR/facet-server/facet-server.sock`，兜底 `~/.facet-server/run/facet-server.sock`；
 * - 开发版：`~/.facet-server-dev/{bin/<buildId>, data/, run/}`，socket 对应 `facet-server-dev.sock`。
 *
 * 所有远端脚本均只用 POSIX `/bin/sh` 语法，版本标识在拼入脚本前做严格字符集校验，防止命令注入。
 */
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { createTargetServerArchiveStream, type ServerArchiveTarget } from "./server-archive.ts";

/** 远端安装与连接的阶段进度，供界面反馈。 */
export type RemoteInstallStage = "probing" | "installing" | "starting";

/** 本机随包 server 产物的版本与平台清单。 */
export interface RemoteServerManifest {
	/** 版本目录标识（如 `0.4.0-802b1ef` 或 `0.4.0-802b1ef-nightly`） */
	readonly buildId: string;
	/** 构建平台（Node `process.platform`，如 `linux` / `win32`） */
	readonly platform: string;
	/** 构建架构（Node `process.arch`，如 `x64` / `arm64`） */
	readonly arch: string;
	/** 本产物内嵌支持的全部目标键（如 `["linux-arm64", "linux-x64", "win32-x64"]`） */
	readonly targets: readonly string[];
}

/** 构造标准目标键（`<platform>-<arch>`）。 */
export function formatTargetKey(platform: string, arch: string): string {
	return `${platform}-${arch}`;
}

/** 判断本机随包 server 产物是否内嵌支持指定的远端平台与架构。 */
export function supportsRemoteTarget(
	manifest: RemoteServerManifest,
	platform: string,
	arch: string,
): boolean {
	const key = formatTargetKey(platform, arch);
	if (manifest.targets.includes(key)) {
		return true;
	}
	return manifest.platform === platform && manifest.arch === arch;
}

/** 远端路径契约：正式版与开发版各自一套，互不干扰。 */
export interface RemoteLayout {
	/** 远端 server 根目录名（`.facet-server` 或 `.facet-server-dev`） */
	readonly serverDirName: string;
	/** `$XDG_RUNTIME_DIR` 下的 server 运行子目录名 */
	readonly runtimeDirName: string;
	/** 远端 server socket 文件名 */
	readonly socketFileName: string;
	/** 同级远端桌面端根目录名（`.facet` 或 `.facet-dev`），仅用于存活探测 */
	readonly desktopDirName: string;
	/** `$XDG_RUNTIME_DIR` 下的桌面端运行子目录名 */
	readonly desktopRuntimeDirName: string;
	/** 同级远端桌面端 socket 文件名 */
	readonly desktopSocketFileName: string;
}

/** 远端单次探测脚本解析出的结构化状态。 */
export interface RemoteProbeResult {
	/** 远端归一化后的平台名（如 `linux` / `darwin`） */
	readonly platform: string;
	/** 远端归一化后的架构名（如 `x64` / `arm64`） */
	readonly arch: string;
	/** 远端同级桌面端 `desktop.pid` 指向的进程是否存活 */
	readonly desktopPidAlive: boolean;
	/** 远端同级桌面端存在的 socket 路径（需再试连确认是否真的在监听） */
	readonly desktopSocket: string | undefined;
	/** 远端 server 应当监听的 socket 路径 */
	readonly serverSocket: string | undefined;
	/** 远端 server socket 文件当前是否存在 */
	readonly serverSocketExists: boolean;
	/** 远端记录的正在运行的 server 版本号 */
	readonly runningVersion: string | undefined;
	/** 远端记录的 server PID 是否存活 */
	readonly runningPidAlive: boolean;
	/** 目标 `buildId` 是否已经在远端完整安装 */
	readonly versionInstalled: boolean;
}

/** 升级后在 `bin/` 下额外保留的旧版本数量。 */
export const KEEP_OLD_VERSIONS = 2;

/** 版本目录标识允许的字符集（字母、数字、点、下划线、连字符）。 */
const SAFE_BUILD_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** 校验并返回安全的版本目录标识；非法时抛错，避免拼入远端脚本。 */
export function assertSafeBuildId(buildId: string): string {
	const trimmed = buildId.trim();
	if (!SAFE_BUILD_ID.test(trimmed) || trimmed.includes("..")) {
		throw new Error(`Invalid server buildId: ${buildId}`);
	}
	return trimmed;
}

/** 按正式版/开发版推导远端目录与 socket 命名契约。 */
export function resolveRemoteLayout(isDev: boolean): RemoteLayout {
	if (isDev) {
		return {
			serverDirName: ".facet-server-dev",
			runtimeDirName: "facet-server",
			socketFileName: "facet-server-dev.sock",
			desktopDirName: ".facet-dev",
			desktopRuntimeDirName: "facet",
			desktopSocketFileName: "facet-dev.sock",
		};
	}
	return {
		serverDirName: ".facet-server",
		runtimeDirName: "facet-server",
		socketFileName: "facet-server.sock",
		desktopDirName: ".facet",
		desktopRuntimeDirName: "facet",
		desktopSocketFileName: "facet.sock",
	};
}

/** 把远端 `uname -s` / `uname -m` 归一化成与 Node `process.platform` / `process.arch` 一致的写法。 */
export function normalizeRemotePlatform(unameS: string, unameM: string): { platform: string; arch: string } {
	const rawOs = unameS.trim().toLowerCase();
	const platform = rawOs === "linux" ? "linux" : rawOs === "darwin" ? "darwin" : rawOs || "unknown";
	const rawArch = unameM.trim().toLowerCase();
	let arch: string;
	if (rawArch === "x86_64" || rawArch === "amd64") {
		arch = "x64";
	} else if (rawArch === "aarch64" || rawArch === "arm64") {
		arch = "arm64";
	} else {
		arch = rawArch || "unknown";
	}
	return { platform, arch };
}

/** 扫描 `targets/` 子目录里存在的有效额外目标键。 */
async function scanBundledTargets(serverDir: string): Promise<string[]> {
	const targetsRoot = join(serverDir, "targets");
	if (!existsSync(targetsRoot)) {
		return [];
	}
	const out: string[] = [];
	const entries = await readdir(targetsRoot, { withFileTypes: true }).catch(() => []);
	for (const entry of entries) {
		if (!entry.isDirectory() || !/^[a-z0-9]+-[a-z0-9]+$/.test(entry.name)) {
			continue;
		}
		const [targetPlatform] = entry.name.split("-");
		const nodeBin = join(targetsRoot, entry.name, "bin", targetPlatform === "win32" ? "node.exe" : "node");
		if (existsSync(nodeBin)) {
			out.push(entry.name);
		}
	}
	return out;
}

/**
 * 读取本机随包 server 目录的清单，并核验运行时入口存在。
 *
 * 优先读 `build-server.mjs` 写入的 `manifest.json`；旧产物缺失时回退读 `package.json` 的
 * `version` 与当前进程平台/架构。若产物不存在（如开发态尚未执行 `build:server`），返回 undefined。
 */
export async function readLocalServerManifest(serverDir: string): Promise<RemoteServerManifest | undefined> {
	const nodeBin = join(serverDir, "bin", process.platform === "win32" ? "node.exe" : "node");
	const entry = join(serverDir, "lib", "server.mjs");
	if (!existsSync(nodeBin) || !existsSync(entry)) {
		return undefined;
	}
	const scannedTargets = await scanBundledTargets(serverDir);
	try {
		const raw = JSON.parse(await readFile(join(serverDir, "manifest.json"), "utf8")) as {
			buildId?: unknown;
			platform?: unknown;
			arch?: unknown;
			targets?: unknown;
		};
		if (typeof raw.buildId === "string" && typeof raw.platform === "string" && typeof raw.arch === "string") {
			const declaredTargets = Array.isArray(raw.targets)
				? raw.targets.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
				: [];
			const targets = [
				...new Set([formatTargetKey(raw.platform, raw.arch), ...declaredTargets, ...scannedTargets]),
			].sort();
			return {
				buildId: assertSafeBuildId(raw.buildId),
				platform: raw.platform,
				arch: raw.arch,
				targets,
			};
		}
	} catch {
		// manifest.json 不存在或损坏时退回 package.json
	}
	try {
		const pkg = JSON.parse(await readFile(join(serverDir, "package.json"), "utf8")) as { version?: unknown };
		if (typeof pkg.version === "string" && pkg.version.trim().length > 0) {
			const targets = [
				...new Set([formatTargetKey(process.platform, process.arch), ...scannedTargets]),
			].sort();
			return {
				buildId: assertSafeBuildId(pkg.version),
				platform: process.platform,
				arch: process.arch,
				targets,
			};
		}
	} catch {
		// 读不到清单时视作产物不完整
	}
	return undefined;
}

/** 构造远端一次往返探针脚本：收集平台架构、桌面端存活状态与远端 server 版本/运行态。 */
export function buildRemoteProbeScript(layout: RemoteLayout, buildId: string): string {
	const safeId = assertSafeBuildId(buildId);
	return `set -u
home="\${HOME:-}"
runtime="\${XDG_RUNTIME_DIR:-}"
printf 'OS=%s\\n' "$(uname -s 2>/dev/null || echo unknown)"
printf 'ARCH=%s\\n' "$(uname -m 2>/dev/null || echo unknown)"

desktop_alive=0
desktop_pid_file="$home/${layout.desktopDirName}/host/desktop.pid"
if [ -f "$desktop_pid_file" ]; then
  dpid="$(tr -dc '0-9' < "$desktop_pid_file" 2>/dev/null || true)"
  if [ -n "$dpid" ] && kill -0 "$dpid" 2>/dev/null; then
    desktop_alive=1
  fi
fi
printf 'DESKTOP_PID_ALIVE=%s\\n' "$desktop_alive"

desktop_sock=""
for p in \\
  \${runtime:+"$runtime/${layout.desktopRuntimeDirName}/${layout.desktopSocketFileName}"} \\
  \${home:+"$home/${layout.desktopDirName}/host/${layout.desktopSocketFileName}"}; do
  if [ -S "$p" ]; then
    desktop_sock="$p"
    break
  fi
done
printf 'DESKTOP_SOCKET=%s\\n' "$desktop_sock"

case "$runtime" in
  /*) server_sock="$runtime/${layout.runtimeDirName}/${layout.socketFileName}" ;;
  *) server_sock="$home/${layout.serverDirName}/run/${layout.socketFileName}" ;;
esac
printf 'SERVER_SOCKET=%s\\n' "$server_sock"
if [ -S "$server_sock" ]; then
  printf 'SERVER_SOCKET_EXISTS=1\\n'
else
  printf 'SERVER_SOCKET_EXISTS=0\\n'
fi

run_dir="$home/${layout.serverDirName}/run"
running_ver=""
if [ -f "$run_dir/current.version" ]; then
  running_ver="$(head -n 1 "$run_dir/current.version" 2>/dev/null | tr -d '\\r\\n' || true)"
fi
printf 'RUNNING_VERSION=%s\\n' "$running_ver"

running_alive=0
if [ -f "$run_dir/current.pid" ]; then
  spid="$(tr -dc '0-9' < "$run_dir/current.pid" 2>/dev/null || true)"
  if [ -n "$spid" ] && kill -0 "$spid" 2>/dev/null; then
    running_alive=1
  fi
fi
printf 'RUNNING_PID_ALIVE=%s\\n' "$running_alive"

bin_dir="$home/${layout.serverDirName}/bin/${safeId}"
if [ -x "$bin_dir/bin/node" ] && [ -f "$bin_dir/lib/server.mjs" ]; then
  printf 'VERSION_INSTALLED=1\\n'
else
  printf 'VERSION_INSTALLED=0\\n'
fi
`;
}

/** 解析 {@link buildRemoteProbeScript} 的标准输出。 */
export function parseRemoteProbe(output: string): RemoteProbeResult {
	const map = new Map<string, string>();
	for (const raw of output.split("\n")) {
		const line = raw.trim();
		const eq = line.indexOf("=");
		if (eq <= 0) {
			continue;
		}
		map.set(line.slice(0, eq), line.slice(eq + 1));
	}
	const { platform, arch } = normalizeRemotePlatform(map.get("OS") ?? "", map.get("ARCH") ?? "");
	const nonEmpty = (key: string): string | undefined => {
		const value = map.get(key)?.trim();
		return value !== undefined && value.length > 0 ? value : undefined;
	};
	return {
		platform,
		arch,
		desktopPidAlive: map.get("DESKTOP_PID_ALIVE") === "1",
		desktopSocket: nonEmpty("DESKTOP_SOCKET"),
		serverSocket: nonEmpty("SERVER_SOCKET"),
		serverSocketExists: map.get("SERVER_SOCKET_EXISTS") === "1",
		runningVersion: nonEmpty("RUNNING_VERSION"),
		runningPidAlive: map.get("RUNNING_PID_ALIVE") === "1",
		versionInstalled: map.get("VERSION_INSTALLED") === "1",
	};
}

/**
 * 构造远端原子安装命令（通过 SSH exec 直接执行，标准输入接收本地传来的 tar.gz 流）。
 *
 * 先解压到同目录下的临时目录并校验 `bin/node` 与 `lib/server.mjs`，校验通过再原子 `mv`
 * 成目标版本目录；中途断开或解压失败由 `trap` 清理临时目录，不留残缺安装。
 */
export function buildRemoteInstallCommand(layout: RemoteLayout, buildId: string): string {
	const safeId = assertSafeBuildId(buildId);
	const body = [
		"set -eu",
		`base="$HOME/${layout.serverDirName}/bin"`,
		`target="$base/${safeId}"`,
		`tmp="$base/.tmp-${safeId}-$$"`,
		'mkdir -p "$tmp"',
		'cleanup() { rm -rf "$tmp"; }',
		"trap cleanup EXIT",
		'tar -xzf - -C "$tmp"',
		'if [ ! -x "$tmp/bin/node" ] || [ ! -f "$tmp/lib/server.mjs" ]; then echo "incomplete server archive" >&2; exit 1; fi',
		'rm -rf "$target"',
		'mv "$tmp" "$target"',
		"trap - EXIT",
	].join("; ");
	return `/bin/sh -c '${body}'`;
}

/**
 * 构造远端启动/平滑升级脚本：
 * 1. 若有旧进程存活，先 `SIGTERM` 等待退出，超时再 `SIGKILL`；
 * 2. 隔离全部 `FACET_*` / `PI_CODING_AGENT_DIR` 到 `~/.facet-server/data` 并指定独立 socket；
 * 3. 后台拉起目标版本并记录 `current.pid` 与 `current.version`；
 * 4. 在 `bin/` 下保留最近 `keepOldVersions` 个旧版本，清理更早目录。
 */
export function buildRemoteStartScript(
	layout: RemoteLayout,
	buildId: string,
	keepOldVersions: number = KEEP_OLD_VERSIONS,
): string {
	const safeId = assertSafeBuildId(buildId);
	const keep = Math.max(0, Math.floor(keepOldVersions));
	return `set -eu
home="\${HOME:-}"
runtime="\${XDG_RUNTIME_DIR:-}"
root="$home/${layout.serverDirName}"
bin_base="$root/bin"
bin_dir="$bin_base/${safeId}"
data_dir="$root/data"
run_dir="$root/run"

if [ ! -x "$bin_dir/bin/node" ] || [ ! -f "$bin_dir/lib/server.mjs" ]; then
  printf 'missing_binary\\n' >&2
  exit 1
fi

case "$runtime" in
  /*) server_sock="$runtime/${layout.runtimeDirName}/${layout.socketFileName}" ;;
  *) server_sock="$run_dir/${layout.socketFileName}" ;;
esac

if [ -f "$run_dir/current.pid" ]; then
  old_pid="$(tr -dc '0-9' < "$run_dir/current.pid" 2>/dev/null || true)"
  if [ -n "$old_pid" ] && kill -0 "$old_pid" 2>/dev/null; then
    kill -TERM "$old_pid" 2>/dev/null || true
    i=0
    while [ "$i" -lt 25 ] && kill -0 "$old_pid" 2>/dev/null; do
      sleep 0.2 2>/dev/null || sleep 1
      i=$((i + 1))
    done
    if kill -0 "$old_pid" 2>/dev/null; then
      kill -KILL "$old_pid" 2>/dev/null || true
      sleep 0.2 2>/dev/null || true
    fi
  fi
fi

rm -f "$server_sock" 2>/dev/null || true
sock_dir="$(dirname "$server_sock")"
mkdir -p "$data_dir/host" "$run_dir" "$sock_dir"
chmod 700 "$sock_dir" "$run_dir" 2>/dev/null || true

export FACET_HOME="$data_dir"
export FACET_DATA_DIR="$data_dir/host"
export FACET_CONFIG_DIR="$data_dir/config"
export FACET_AGENT_DIR="$data_dir/pi"
export PI_CODING_AGENT_DIR="$data_dir/pi"
export FACET_ACP_DIR="$data_dir/acp"
export FACET_SCRATCH_DIR="$data_dir/scratch"
export FACET_WORKTREE_DIR="$data_dir/worktrees"
export FACET_SOCKET="$server_sock"
unset FACET_HOST FACET_PORT

cd / 2>/dev/null || true
if command -v setsid >/dev/null 2>&1; then
  setsid "$bin_dir/bin/node" "$bin_dir/lib/server.mjs" >>"$data_dir/host/server-stdio.log" 2>&1 </dev/null &
else
  nohup "$bin_dir/bin/node" "$bin_dir/lib/server.mjs" >>"$data_dir/host/server-stdio.log" 2>&1 </dev/null &
fi
new_pid=$!
printf '%s\\n' "$new_pid" > "$run_dir/current.pid"
printf '%s\\n' "${safeId}" > "$run_dir/current.version"

# 清理过旧版本：保留当前版本与最近 ${keep} 个历史版本
kept=0
for dir in $(ls -1dt "$bin_base"/* 2>/dev/null || true); do
  name="$(basename "$dir")"
  case "$name" in
    "${safeId}"|.tmp-*) continue ;;
  esac
  if [ "$kept" -lt ${keep} ]; then
    kept=$((kept + 1))
  else
    rm -rf "$dir" 2>/dev/null || true
  fi
done

printf 'SERVER_SOCKET=%s\\n' "$server_sock"
`;
}

/**
 * 按目标平台/架构把本机 server 产物打包为 gzip tar 字节流，供直接通过 SSH 标准输入上传。
 *
 * 纯 Node 流式拼装（公共代码 + 目标平台运行时），不依赖外部 `tar` 命令，并显式写入 POSIX 可执行位。
 */
export function createServerArchiveStream(
	serverDir: string,
	target: ServerArchiveTarget,
	manifest: RemoteServerManifest,
): {
	stream: Readable;
	done: Promise<void>;
	abort: () => void;
} {
	return createTargetServerArchiveStream(serverDir, target, manifest);
}
