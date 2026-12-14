/**
 * 本机主机的拉起与接管。
 *
 * 主机是能独立于桌面运行的进程：桌面拉起它时让它自己成一组进程，启动期与崩溃的裸
 * 输出写进数据目录的 `server-stdio.log`（运行时日志由服务端自身写入 `server.log`）。连接位置是固定契约：Linux 上是 unix socket 的固定路径，Windows 上是按同一
 * 规则算出的命名管道。桌面上来就连，连得上说明主机在跑，连不上就自己拉起一个。数据目录里
 * 的 `endpoint.json` 只留作排障用，不参与连接。
 *
 * 桌面运行期间仍然看着它：进程退出后按退避间隔重新拉起；主动结束时不再拉起。
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, openSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { connect as connectSocket } from "node:net";
import { basename, isAbsolute, join, parse } from "node:path";
import { resolveFacetHome } from "@facet/agent";
import { type DiscoveryRecord, parseDiscovery } from "@facet/protocol";
import { StreamTransport } from "@facet/transport";
import { infoLog, warnLog } from "./log.ts";

/** 发现文件名，与主机侧独立入口的约定一致；只用于排障，不参与连接。 */
const DISCOVERY_FILE = "endpoint.json";

/** 运行目录里的子目录名，与主机侧的固定路径契约一致。 */
const RUNTIME_DIR_NAME = "facet";

/** 就绪等待的上限，超时按启动失败处理。 */
const READY_TIMEOUT_MS = 20_000;

/** 探测已有主机的握手超时，短一些，免得启动时久等。 */
const PROBE_TIMEOUT_MS = 800;

/** 重启退避：首次很快，连续失败时放慢到上限。 */
const RESTART_DELAYS_MS = [200, 500, 1000, 2000, 5000, 10_000];

/**
 * 本机主机的连接信息。
 *
 * 只有 socket 路径：没有端口也没有令牌，身份由 socket 的 `0600` 与目录的 `0700` 保证。
 */
export interface LocalHost {
	/** unix socket 路径，Windows 上是命名管道名 */
	readonly path: string;
}

/**
 * 主机 socket 的文件名。
 *
 * 取 `FACET_HOME` 的目录名：发布实例 `~/.facet` 得到 `facet.sock`，开发实例
 * `~/.facet-dev` 得到 `facet-dev.sock`。与主机侧 `socketFileName` 同一规则。
 */
export function socketFileName(facetHome: string): string {
	// `~/.facet` 这类隐藏目录的基名带前导点，文件名里去掉它
	const name = basename(facetHome).replace(/^\.+/, "");
	return `${name.length > 0 ? name : "facet"}.sock`;
}

/**
 * 本机主机连接位置的固定契约，与主机侧按同一规则推导。
 *
 * Linux 与 macOS 上是 unix socket：优先运行目录（`$XDG_RUNTIME_DIR/facet/<实例名>.sock`），
 * 没有时退回数据目录。Windows 上改用具名管道，名字取数据目录的摘要——管道名在整台机器上
 * 共用一个命名空间，主机侧按同一算法推导，两边算出同一个名字才连得上。
 */
export function hostSocketPath(
	facetHome: string,
	dataDir: string,
	env: Record<string, string | undefined> = process.env,
	platform: NodeJS.Platform = process.platform,
): string {
	if (platform === "win32") {
		return namedPipePath(dataDir);
	}
	const name = socketFileName(facetHome);
	const runtime = env.XDG_RUNTIME_DIR?.trim();
	if (runtime !== undefined && runtime.length > 0 && isAbsolute(runtime)) {
		return join(runtime, RUNTIME_DIR_NAME, name);
	}
	return join(dataDir, name);
}

/**
 * 数据目录对应的命名管道名。
 *
 * 与主机侧 `apps/server/src/config.ts` 的算法逐字一致：摘要只取数据目录路径的前 12 位十六
 * 进制，够区分同一台机器上的几个数据目录，也不把用户路径写进进程命令行。
 */
export function namedPipePath(dataDir: string): string {
	// 只统一分隔符、去掉尾部的斜杠：管子两端可能在不同工作目录、也可能是不同的盘符写法，
	// 摘要里不能混进任何与进程环境有关的东西，否则两边算出的名字会不一样。
	const normalized = dataDir.replaceAll("\\", "/").replace(/\/+$/, "");
	const digest = createHash("sha256").update(normalized).digest("hex").slice(0, 12);
	return `\\\\.\\pipe\\facet-${digest}`;
}

/**
 * 宿主机运行态目录：桌面与主机共用的那一份（`<FACET_HOME>/host`），开发实例与发布实例分开。
 */
export function resolveDataDir(
	env: Record<string, string | undefined>,
	options: { isDev?: boolean; platform?: NodeJS.Platform } = {},
): string {
	const explicit = env.FACET_DATA_DIR?.trim();
	if (explicit !== undefined && explicit.length > 0) {
		return explicit;
	}
	return join(resolveFacetHome(env, options.isDev === true), "host");
}

/** 解析 Facet 配置目录（`<FACET_HOME>/config`），存放 `desktop.json`、`acp-agents.json` 等。 */
export function resolveConfigDir(
	env: Record<string, string | undefined>,
	options: { isDev?: boolean } = {},
): string {
	const explicit = env.FACET_CONFIG_DIR?.trim();
	if (explicit !== undefined && explicit.length > 0) {
		return explicit;
	}
	return join(resolveFacetHome(env, options.isDev === true), "config");
}

/** 解析发现文件的内容，缺字段或读不懂时返回 undefined。 */
export function readDiscoveryFile(text: string): DiscoveryRecord | undefined {
	return parseDiscovery(text);
}

/**
 * 本机 pi 数据目录（`<FACET_HOME>/pi`）。
 *
 * 开发态只认 `FACET_DEV_AGENT_DIR` / `FACET_DEV_HOME`，不认 `FACET_AGENT_DIR` 与
 * `PI_CODING_AGENT_DIR`，防止从正式终端拉起开发实例时误写正式数据。
 */
export function resolveAgentDir(
	env: Record<string, string | undefined>,
	options: { isDev?: boolean } = {},
): string {
	if (options.isDev === true) {
		return env.FACET_DEV_AGENT_DIR?.trim() || join(resolveFacetHome(env, true), "pi");
	}
	return env.FACET_AGENT_DIR?.trim() || join(resolveFacetHome(env, false), "pi");
}

/** 连到本机主机：本地 socket，不带令牌，身份由内核按文件权限或管道 ACL 判定。 */
export function connectLocalHost(host: LocalHost, timeoutMs = PROBE_TIMEOUT_MS) {
	return new StreamTransport({
		handshakeTimeoutMs: timeoutMs,
		createStream: async () => openStream({ path: host.path }),
	});
}

/** 按本地 socket（unix socket 或命名管道）或 TCP 建一条字节流。 */
export async function openStream(target: { path: string } | { host: string; port: number }) {
	const socket =
		"path" in target
			? connectSocket({ path: target.path })
			: connectSocket({ host: target.host, port: target.port });
	socket.setEncoding("utf8");
	await new Promise<void>((resolve, reject) => {
		socket.once("connect", () => resolve());
		socket.once("error", reject);
	});
	return {
		write: (text: string) => socket.write(text),
		onData: (listener: (chunk: string) => void) => {
			socket.on("data", listener);
			return () => socket.off("data", listener);
		},
		onClose: (listener: (reason: string) => void) => {
			socket.on("close", () => listener("closed"));
			return () => socket.removeAllListeners("close");
		},
		close: () => {
			socket.end();
			socket.destroy();
		},
	};
}

/** 进程是否还在。权限不足按存活处理，交给后面的握手判断。 */
export function isProcessAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

/** 握手一次，连不上或超时返回 false。 */
async function defaultProbe(host: LocalHost): Promise<boolean> {
	const transport = connectLocalHost(host);
	try {
		await transport.connect();
		return true;
	} catch {
		return false;
	} finally {
		transport.close();
	}
}

export interface RunningHostOptions {
	/** facet 根目录，socket 名取自它的目录名 */
	facetHome: string;
	/** 数据目录，socket 在这里 */
	dataDir: string;
	/** 握手探测，测试里换成本地实现 */
	probe?: (host: LocalHost) => Promise<boolean>;
}

/**
 * 找一台已经在跑的主机。
 *
 * 判断只看一件事：固定路径上的 socket 能不能握手。连不上就当作没开。
 */
export async function findRunningHost(options: RunningHostOptions): Promise<LocalHost | undefined> {
	const host: LocalHost = { path: hostSocketPath(options.facetHome, options.dataDir) };
	const probe = options.probe ?? defaultProbe;
	return (await probe(host)) ? host : undefined;
}

/** 读发现文件，只用于日志与排障，不参与连接。 */
export async function readDiscovery(dataDir: string): Promise<DiscoveryRecord | undefined> {
	try {
		return readDiscoveryFile(await readFile(join(dataDir, DISCOVERY_FILE), "utf8"));
	} catch {
		return undefined;
	}
}

export interface HostDaemonOptions {
	/** 启动命令：指向 server 产物里自带的 node */
	command: string;
	/** 启动参数 */
	args: readonly string[];
	/** facet 根目录，socket 名取自它的目录名 */
	facetHome: string;
	/** 数据目录 */
	dataDir: string;
	/** 追加给主机进程的环境变量 */
	env?: NodeJS.ProcessEnv;
	/** 主机就绪，参数是发现文件里的内容 */
	onReady(info: LocalHost): void;
	/** 主机退出；restarting 为 true 表示随后会自动重启 */
	onExit(code: number | null, restarting: boolean): void;
	/** 启动期与未捕获异常日志写文件：主机脱离桌面继续跑，管道关掉之后不该再依赖父进程。 */
	/** 日志行，来自 server-stdio.log 之外的主进程 */
	log(line: string): void;
	/** 判断就绪，测试里换成本地实现 */
	probe?: (host: LocalHost) => Promise<boolean>;
}

export class HostDaemon {
	private readonly options: HostDaemonOptions;
	private child: ReturnType<typeof spawn> | undefined;
	/** 连续重启的次数，就绪后清零 */
	private restartCount = 0;
	private restartTimer: NodeJS.Timeout | undefined;
	private readyTimer: NodeJS.Timeout | undefined;

	constructor(options: HostDaemonOptions) {
		this.options = options;
	}

	/** 主机进程是否由本进程拉起且还在运行。 */
	get isRunning(): boolean {
		return this.child !== undefined;
	}

	/** 拉起主机。已在运行时什么都不做。 */
	start(): void {
		if (this.child !== undefined) {
			return;
		}
		// 启动期与未捕获崩溃裸输出进 server-stdio.log，业务运行时日志由 server.mjs 写入 server.log
		const logFile = openSync(join(this.options.dataDir, "server-stdio.log"), "a");
		infoLog("host-daemon", "Spawning local host", {
			command: this.options.command,
			dataDir: this.options.dataDir,
			restartCount: this.restartCount,
		});
		// 启动命令与其中要带的变量都由调用方给定：打包后是自带的 node，开发时是 Electron
		const child = spawn(this.options.command, [...this.options.args], {
			// 工作目录钉在运行时的根目录（Unix `/`、Windows `C:\`）：主机是长期活着的进程，
			// 不靠继承来的 cwd 落脚，也就不会把数据目录或安装目录占住不放；日志、socket 与
			// 发现文件都是绝对路径，不依赖 cwd。
			cwd: parse(process.execPath).root,
			env: { ...process.env, ...this.options.env },
			// 自成一组：桌面退出不会把它一起带走
			detached: true,
			// 桌面是 GUI 进程，从这里起一个控制台程序时 Windows 会分配新的控制台；`detached`
			// 又让它独占一个窗口，默认终端应用是 Windows Terminal 时就是桌面旁边多出一个终端。
			// 日志已经写文件，这个窗口不需要。
			windowsHide: true,
			stdio: ["ignore", logFile, logFile],
		});
		closeSync(logFile);
		child.unref();
		this.child = child;
		this.readyTimer = setTimeout(() => {
			warnLog("host-daemon", "Host startup timed out", {
				timeoutMs: READY_TIMEOUT_MS,
				pid: child.pid,
			});
			this.options.log(
				`Host did not become ready within ${READY_TIMEOUT_MS} ms; treating it as a startup failure`,
			);
			child.kill("SIGKILL");
		}, READY_TIMEOUT_MS);
		void this.watch();
		child.on("error", (error) => {
			warnLog("host-daemon", "Host spawn error", error);
		});
		child.on("exit", (code, signal) => {
			this.clearTimers();
			if (this.child === child) {
				this.child = undefined;
			}
			warnLog("host-daemon", "Host process exited", {
				code,
				signal,
				restartCount: this.restartCount,
			});
			this.options.onExit(code, true);
			this.scheduleRestart();
		});
	}

	/** 等固定路径上的 socket 能握手，就绪后回调一次。 */
	private async watch(): Promise<void> {
		const probe = this.options.probe ?? defaultProbe;
		const host: LocalHost = { path: hostSocketPath(this.options.facetHome, this.options.dataDir) };
		while (this.child !== undefined && this.readyTimer !== undefined) {
			if (await probe(host)) {
				this.clearTimers();
				this.restartCount = 0;
				this.options.onReady(host);
				return;
			}
			await new Promise((resolve) => setTimeout(resolve, 150));
		}
	}

	/** 排一次重启，连续失败时逐步放慢。 */
	private scheduleRestart(): void {
		const index = Math.min(this.restartCount, RESTART_DELAYS_MS.length - 1);
		this.restartCount += 1;
		const delay = RESTART_DELAYS_MS[index] ?? 10_000;
		this.restartTimer = setTimeout(() => {
			this.restartTimer = undefined;
			this.start();
		}, delay);
	}

	private clearTimers(): void {
		if (this.readyTimer !== undefined) {
			clearTimeout(this.readyTimer);
			this.readyTimer = undefined;
		}
		if (this.restartTimer !== undefined) {
			clearTimeout(this.restartTimer);
			this.restartTimer = undefined;
		}
	}
}
