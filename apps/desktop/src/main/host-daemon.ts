/**
 * 本机主机的拉起、托管与接管。
 *
 * 主机是桌面端托管的独立 Node 子进程（保留与 Node ABI 的解耦并复用同一份 server 产物）：
 * - 随桌面启动而拉起、随桌面退出而优雅关闭；启动期与崩溃输出写进 `server-stdio.log`。
 * - 连接位置为固定契约（Linux/macOS unix socket，Windows 命名管道），`endpoint.json` 只用于排障。
 * - 运行期间意外崩溃按退避策略自动拉起，并在短时间窗口内触发连续崩溃熔断，避免死循环重启。
 */

import { type ChildProcess, type SpawnOptions, spawn, spawnSync } from "node:child_process";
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

/** 崩溃熔断统计窗口（毫秒）。 */
export const HOST_CRASH_WINDOW_MS = 60_000;

/** 同一时间窗口内连续崩溃达到该次数后停止自动拉起，转交界面提示手动恢复。 */
export const HOST_MAX_CRASHES_IN_WINDOW = 5;

/** 桌面退出时等待子进程优雅关闭的宽限时间（毫秒），略大于服务端 1500ms 收尾上限。 */
const STOP_GRACE_MS = 2_000;

/** 在滑动时间窗口内追加一次崩溃时间并剔除过期记录。 */
export function pruneAndRecordCrash(
	history: readonly number[],
	now: number,
	windowMs: number = HOST_CRASH_WINDOW_MS,
): number[] {
	const cutoff = now - windowMs;
	return [...history.filter((timestamp) => timestamp > cutoff), now];
}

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
	/** 主机退出；restarting 为 true 表示随后会自动重启，false 表示命中熔断停止拉起 */
	onExit(code: number | null, restarting: boolean): void;
	/** 日志行，来自 server-stdio.log 之外的主进程 */
	log(line: string): void;
	/** 判断就绪，测试里换成本地实现 */
	probe?: (host: LocalHost) => Promise<boolean>;
	/** 自定义子进程创建（测试注入用） */
	spawnProcess?: (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;
	/** 自定义强杀收尾（测试注入用） */
	forceKillProcess?: (child: ChildProcess) => void;
	/** 自定义标准输出日志描述符打开（测试注入用） */
	openLogFd?: () => number | "ignore";
	/** 当前时钟毫秒戳（测试注入用） */
	now?: () => number;
	/** 自定义崩溃熔断参数（测试注入用） */
	crashWindowMs?: number;
	maxCrashesInWindow?: number;
	/** 自定义停机等待宽限毫秒（测试注入用） */
	stopGraceMs?: number;
}

function defaultForceKill(child: ChildProcess): void {
	if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) {
		return;
	}
	if (process.platform === "win32") {
		spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
		return;
	}
	child.kill("SIGKILL");
}

export class HostDaemon {
	private readonly options: HostDaemonOptions;
	private child: ChildProcess | undefined;
	/** 连续重启的次数，就绪后清零 */
	private restartCount = 0;
	/** 最近时间窗口内的异常退出时间戳，用于短时频繁崩溃熔断 */
	private crashHistory: number[] = [];
	private stopping = false;
	private stopPromise: Promise<void> | undefined;
	private restartTimer: NodeJS.Timeout | undefined;
	private readyTimer: NodeJS.Timeout | undefined;

	constructor(options: HostDaemonOptions) {
		this.options = options;
	}

	/** 主机进程是否由本进程拉起且还在运行。 */
	get isRunning(): boolean {
		return this.child !== undefined;
	}

	/** 拉起主机。已在运行时或处于主动停机期时忽略。 */
	start(): void {
		if (this.child !== undefined || this.stopping) {
			return;
		}
		// 启动期与未捕获崩溃裸输出进 server-stdio.log，业务运行时日志由 server.mjs 写入 server.log
		const logFd = this.options.openLogFd?.() ?? openSync(join(this.options.dataDir, "server-stdio.log"), "a");
		infoLog("host-daemon", "Spawning local host", {
			command: this.options.command,
			dataDir: this.options.dataDir,
			restartCount: this.restartCount,
		});
		const spawnFn =
			this.options.spawnProcess ??
			((cmd: string, spawnArgs: readonly string[], opts: SpawnOptions) => spawn(cmd, spawnArgs, opts));
		const child = spawnFn(this.options.command, [...this.options.args], {
			// 工作目录钉在运行时的根目录，不靠继承来的 cwd 占住业务目录；关键路径一律为绝对路径。
			cwd: parse(process.execPath).root,
			env: { ...process.env, ...this.options.env, FACET_PARENT_STDIN: "1" },
			// 与桌面进程同生命：通过 stdin 管道发 stop 优雅退出，父进程强杀时管道关闭可立即自停
			detached: false,
			windowsHide: true,
			stdio: ["pipe", logFd, logFd],
		});
		if (typeof logFd === "number") {
			closeSync(logFd);
		}
		this.child = child;
		this.readyTimer = setTimeout(() => {
			warnLog("host-daemon", "Host startup timed out", {
				timeoutMs: READY_TIMEOUT_MS,
				pid: child.pid,
			});
			this.options.log(
				`Host did not become ready within ${READY_TIMEOUT_MS} ms; treating it as a startup failure`,
			);
			const forceKill = this.options.forceKillProcess ?? defaultForceKill;
			forceKill(child);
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
			// 桌面端主动关闭期间的退出属于正常收尾，既不记作崩溃，也不再排重启
			if (this.stopping) {
				return;
			}
			const now = this.options.now?.() ?? Date.now();
			const windowMs = this.options.crashWindowMs ?? HOST_CRASH_WINDOW_MS;
			const maxCrashes = this.options.maxCrashesInWindow ?? HOST_MAX_CRASHES_IN_WINDOW;
			this.crashHistory = pruneAndRecordCrash(this.crashHistory, now, windowMs);
			const shouldRestart = this.crashHistory.length < maxCrashes;
			warnLog("host-daemon", "Host process exited", {
				code,
				signal,
				restartCount: this.restartCount,
				crashesInWindow: this.crashHistory.length,
				restarting: shouldRestart,
			});
			this.options.onExit(code, shouldRestart);
			if (shouldRestart) {
				this.scheduleRestart();
			}
		});
	}

	/** 清零崩溃熔断计数并重新拉起主机（用于用户手动重试恢复）。 */
	restart(): void {
		if (this.stopPromise !== undefined) {
			return;
		}
		this.stopping = false;
		this.clearTimers();
		this.crashHistory = [];
		this.restartCount = 0;
		this.start();
	}

	/**
	 * 随桌面退出优雅停止受管主机，并阻止自动重启。
	 *
	 * 通过标准输入发送 `stop\n` 触发 server 正常清理会话、终端 PTY 与发现文件；超出宽限后兜底强杀。
	 */
	async stop(): Promise<void> {
		if (this.stopPromise !== undefined) {
			return await this.stopPromise;
		}
		this.stopping = true;
		this.clearTimers();
		const target = this.child;
		if (target === undefined || target.exitCode !== null || target.signalCode !== null) {
			this.child = undefined;
			return;
		}
		const graceMs = this.options.stopGraceMs ?? STOP_GRACE_MS;
		const forceKill = this.options.forceKillProcess ?? defaultForceKill;
		this.stopPromise = new Promise<void>((resolve) => {
			let settled = false;
			const finish = (): void => {
				if (settled) {
					return;
				}
				settled = true;
				clearTimeout(timer);
				target.off("exit", finish);
				if (this.child === target) {
					this.child = undefined;
				}
				resolve();
			};
			const timer = setTimeout(() => {
				warnLog("host-daemon", "Host stop timed out; force killing", { pid: target.pid });
				forceKill(target);
				finish();
			}, graceMs);
			target.once("exit", finish);
			try {
				target.stdin?.end("stop\n");
			} catch {
				// stdin 写失败或已关闭时由宽限超时兜底强杀
			}
		}).finally(() => {
			this.stopPromise = undefined;
		});
		return await this.stopPromise;
	}

	/** 等固定路径上的 socket 能握手，就绪后回调一次。 */
	private async watch(): Promise<void> {
		const probe = this.options.probe ?? defaultProbe;
		const host: LocalHost = { path: hostSocketPath(this.options.facetHome, this.options.dataDir) };
		while (this.child !== undefined && this.readyTimer !== undefined && !this.stopping) {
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
		if (this.stopping) {
			return;
		}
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
