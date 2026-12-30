/**
 * Plugin Host 子进程管制器（对标 VS Code Extension Host 生命周期与容错管理）。
 *
 * 职责：
 * - 状态机管理：`stopped → starting → ready → stopping → crashed / tripped`；
 * - 握手超时：拉起后若在 `startTimeoutMs` 内未收到 `worker.ready` 则强杀；
 * - 周期心跳与事件循环卡顿检测：定时 `worker.ping`，连续超时判定无响应并重启；
 * - 崩溃恢复与指数退避熔断：窗口期内异常退出按 `backoffMs` 自动拉起，超过阈值后熔断停止；
 * - 优雅退场：先发 `worker.shutdown`，超宽限期后 `SIGTERM` / `SIGKILL`。
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { errorLog, infoLog, warnLog } from "../log.ts";
import { DEFAULT_IPC_TIMEOUT_MS, type IpcFrame, IpcRpcEndpoint } from "./worker-protocol.ts";

/** Plugin Host 子进程当前生命周期状态。 */
export type PluginWorkerState = "stopped" | "starting" | "ready" | "stopping" | "crashed" | "tripped";

/** 子进程运行态健康快照。 */
export interface PluginWorkerStatus {
	readonly state: PluginWorkerState;
	readonly pid: number | undefined;
	readonly restartCount: number;
	readonly lastLagMs: number | undefined;
	readonly rssBytes: number | undefined;
	readonly lastError: string | undefined;
}

/** `PluginWorkerSupervisor` 配置选项。 */
export interface PluginWorkerSupervisorOptions {
	/** 子进程入口脚本绝对路径（缺省按打包产物 `.mjs` / 源码 `.ts` 自动解析） */
	readonly entry?: string;
	/** 传给子进程的环境变量 */
	readonly env?: NodeJS.ProcessEnv;
	/** 启动握手超时（毫秒，默认 10000） */
	readonly startTimeoutMs?: number;
	/** 心跳间隔（毫秒，默认 15000；设为 0 禁用心跳） */
	readonly heartbeatIntervalMs?: number;
	/** 单次心跳超时（毫秒，默认 5000） */
	readonly heartbeatTimeoutMs?: number;
	/** 连续心跳超时触发无响应强杀的次数（默认 2） */
	readonly maxMissedHeartbeats?: number;
	/** 崩溃熔断统计窗口（毫秒，默认 5 分钟） */
	readonly crashWindowMs?: number;
	/** 窗口期内触发熔断的最大崩溃次数（默认 3） */
	readonly maxCrashesInWindow?: number;
	/** 指数退避重启延迟表（毫秒，默认 [1000, 3000, 10000]） */
	readonly backoffMs?: readonly number[];
	/** 优雅关闭宽限期（毫秒，默认 5000） */
	readonly shutdownGraceMs?: number;
	/** 子进程发来的主进程侧 RPC 请求处理 */
	readonly onHostRequest: (method: string, params: unknown) => Promise<unknown> | unknown;
	/** 子进程发来的单向事件处理 */
	readonly onHostEvent: (event: string, payload: unknown) => void;
	/** 子进程意外崩溃退出时回调（用于清理活跃插件状态） */
	readonly onCrashed: (reason: string) => void;
	/** 子进程崩溃后自动拉起就绪时回调（用于重新激活已启用插件） */
	readonly onRestarted: () => Promise<void> | void;
	/** 窗口期连续崩溃触发熔断时回调 */
	readonly onCircuitTripped: (reason: string) => void;
}

/** 解析 Plugin Host 子进程入口文件（打包产物优先，源码态回落到 `.ts`）。 */
export function resolvePluginWorkerEntry(): string {
	const thisDir = dirname(fileURLToPath(import.meta.url));
	const candidates = [
		join(thisDir, "..", "plugin-host-child.mjs"),
		join(thisDir, "..", "plugin-host-child.js"),
		join(thisDir, "..", "plugin-host-child.ts"),
		join(thisDir, "plugin-host-child.mjs"),
		join(thisDir, "plugin-host-child.js"),
	];
	for (const candidate of candidates) {
		if (existsSync(candidate)) {
			return candidate;
		}
	}
	return join(thisDir, "..", "plugin-host-child.ts");
}

/** VS Code 风格的 Plugin Host 子进程管制器。 */
export class PluginWorkerSupervisor {
	private readonly entry: string;
	private readonly env: NodeJS.ProcessEnv;
	private readonly startTimeoutMs: number;
	private readonly heartbeatIntervalMs: number;
	private readonly heartbeatTimeoutMs: number;
	private readonly maxMissedHeartbeats: number;
	private readonly crashWindowMs: number;
	private readonly maxCrashesInWindow: number;
	private readonly backoffMs: readonly number[];
	private readonly shutdownGraceMs: number;
	private readonly options: PluginWorkerSupervisorOptions;

	private state: PluginWorkerState = "stopped";
	private child: ChildProcess | undefined;
	private rpc: IpcRpcEndpoint | undefined;
	private startPromise: Promise<void> | undefined;
	private heartbeatTimer: ReturnType<typeof setInterval> | undefined;
	private restartTimer: ReturnType<typeof setTimeout> | undefined;
	private missedHeartbeats = 0;
	private restartCount = 0;
	private crashTimestamps: number[] = [];
	private lastLagMs: number | undefined;
	private rssBytes: number | undefined;
	private lastError: string | undefined;
	private disposed = false;

	constructor(options: PluginWorkerSupervisorOptions) {
		this.options = options;
		this.entry = options.entry ?? resolvePluginWorkerEntry();
		this.env = options.env ?? process.env;
		this.startTimeoutMs = options.startTimeoutMs ?? 10_000;
		this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 15_000;
		this.heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? 5_000;
		this.maxMissedHeartbeats = options.maxMissedHeartbeats ?? 2;
		this.crashWindowMs = options.crashWindowMs ?? 5 * 60_000;
		this.maxCrashesInWindow = options.maxCrashesInWindow ?? 3;
		this.backoffMs = options.backoffMs ?? [1000, 3000, 10_000];
		this.shutdownGraceMs = options.shutdownGraceMs ?? 5_000;
	}

	/** 返回当前子进程状态与健康快照。 */
	getStatus(): PluginWorkerStatus {
		return {
			state: this.state,
			pid: this.child?.pid,
			restartCount: this.restartCount,
			lastLagMs: this.lastLagMs,
			rssBytes: this.rssBytes,
			lastError: this.lastError,
		};
	}

	/** 确保子进程已启动并就绪；若已熔断则重置熔断后重新拉起。 */
	async ensureStarted(): Promise<void> {
		if (this.disposed) {
			throw new Error("Plugin worker supervisor is closed");
		}
		if (this.state === "ready" && this.child !== undefined && this.rpc !== undefined) {
			return;
		}
		if (this.startPromise !== undefined) {
			return await this.startPromise;
		}
		if (this.restartTimer !== undefined) {
			clearTimeout(this.restartTimer);
			this.restartTimer = undefined;
		}
		this.startPromise = this.spawnWorker();
		try {
			await this.startPromise;
		} finally {
			this.startPromise = undefined;
		}
	}

	/** 向子进程发起异步 RPC 调用。 */
	async request<T = unknown>(
		method: string,
		params?: unknown,
		timeoutMs = DEFAULT_IPC_TIMEOUT_MS,
	): Promise<T> {
		await this.ensureStarted();
		if (this.rpc === undefined) {
			throw new Error("Plugin worker IPC is not ready");
		}
		return await this.rpc.request<T>(method, params, timeoutMs);
	}

	/** 向子进程发送单向事件（子进程未就绪时安静忽略）。 */
	emit(event: string, payload?: unknown): void {
		if (this.state !== "ready" || this.rpc === undefined) {
			return;
		}
		this.rpc.emit(event, payload);
	}

	/** 优雅关闭子进程并停止自动重启。 */
	async close(): Promise<void> {
		this.disposed = true;
		this.clearTimers();
		const child = this.child;
		const rpc = this.rpc;
		if (child === undefined) {
			this.state = "stopped";
			return;
		}
		this.state = "stopping";
		try {
			await rpc?.request("worker.shutdown", undefined, Math.min(2000, this.shutdownGraceMs));
		} catch {
			// 忽略关闭请求超时，下面走信号兜底
		}
		await this.waitForExitOrKill(child);
		rpc?.rejectAll("Plugin worker stopped");
		this.child = undefined;
		this.rpc = undefined;
		this.state = "stopped";
	}

	private async spawnWorker(): Promise<void> {
		this.state = "starting";
		this.missedHeartbeats = 0;
		const child = spawn(process.execPath, [this.entry], {
			stdio: ["ignore", "pipe", "pipe", "ipc"],
			env: this.env,
		});
		const rpc = new IpcRpcEndpoint({
			send: (frame: IpcFrame) => {
				if (!child.connected) {
					return false;
				}
				try {
					child.send(frame);
					return true;
				} catch {
					return false;
				}
			},
		});
		rpc.onRequest(this.options.onHostRequest);

		child.stderr?.on("data", (chunk: Buffer | string) => {
			const text = String(chunk).trim();
			if (text.length > 0) {
				warnLog("plugin-worker", text);
			}
		});

		this.child = child;
		this.rpc = rpc;

		await new Promise<void>((resolveReady, rejectReady) => {
			let settled = false;
			const timer = setTimeout(() => {
				if (settled) return;
				settled = true;
				this.lastError = "Plugin worker startup timed out";
				child.kill("SIGKILL");
				rejectReady(new Error(this.lastError));
			}, this.startTimeoutMs);

			rpc.onEvent((event, payload) => {
				if (event === "worker.ready" && !settled) {
					settled = true;
					clearTimeout(timer);
					this.state = "ready";
					this.lastError = undefined;
					this.startHeartbeat();
					infoLog("plugin-worker", "Plugin worker ready", { pid: child.pid });
					resolveReady();
					return;
				}
				this.options.onHostEvent(event, payload);
			});

			child.on("message", (msg) => rpc.handleMessage(msg));

			child.once("error", (error) => {
				if (!settled) {
					settled = true;
					clearTimeout(timer);
					this.lastError = error.message;
					rejectReady(error);
				}
			});

			child.once("exit", (code, signal) => {
				const reason = `Plugin worker exited (code=${String(code)}, signal=${String(signal)})`;
				if (!settled) {
					settled = true;
					clearTimeout(timer);
					this.lastError = reason;
					rejectReady(new Error(reason));
				}
				this.handleUnexpectedExit(child, rpc, reason);
			});
		});
	}

	private handleUnexpectedExit(exitedChild: ChildProcess, exitedRpc: IpcRpcEndpoint, reason: string): void {
		if (this.child !== exitedChild) {
			return;
		}
		this.clearTimers();
		this.child = undefined;
		this.rpc = undefined;
		exitedRpc.rejectAll(reason);

		if (this.disposed || this.state === "stopping") {
			this.state = "stopped";
			return;
		}

		this.state = "crashed";
		this.lastError = reason;
		errorLog("plugin-worker", reason);
		this.options.onCrashed(reason);

		const now = Date.now();
		this.crashTimestamps = this.crashTimestamps.filter((ts) => now - ts <= this.crashWindowMs);
		this.crashTimestamps.push(now);

		if (this.crashTimestamps.length >= this.maxCrashesInWindow) {
			this.state = "tripped";
			const tripReason = `Plugin worker crashed ${String(this.crashTimestamps.length)} times within ${String(Math.round(this.crashWindowMs / 1000))}s; circuit breaker tripped`;
			this.lastError = tripReason;
			errorLog("plugin-worker", tripReason);
			this.options.onCircuitTripped(tripReason);
			return;
		}

		const delay =
			this.backoffMs[Math.min(this.crashTimestamps.length - 1, this.backoffMs.length - 1)] ?? 1000;
		this.restartTimer = setTimeout(() => {
			this.restartTimer = undefined;
			if (this.disposed) {
				return;
			}
			this.restartCount += 1;
			void this.ensureStarted()
				.then(() => this.options.onRestarted())
				.catch((error) => {
					errorLog("plugin-worker", "Failed to restart plugin worker", error);
				});
		}, delay);
	}

	private startHeartbeat(): void {
		if (this.heartbeatIntervalMs <= 0) {
			return;
		}
		if (this.heartbeatTimer !== undefined) {
			clearInterval(this.heartbeatTimer);
		}
		this.heartbeatTimer = setInterval(() => {
			if (this.state !== "ready" || this.rpc === undefined || this.child === undefined) {
				return;
			}
			const sentAt = Date.now();
			const targetChild = this.child;
			void this.rpc
				.request<{ rssBytes?: number }>("worker.ping", undefined, this.heartbeatTimeoutMs)
				.then((res) => {
					if (this.child !== targetChild) {
						return;
					}
					this.missedHeartbeats = 0;
					this.lastLagMs = Date.now() - sentAt;
					if (typeof res?.rssBytes === "number") {
						this.rssBytes = res.rssBytes;
					}
				})
				.catch(() => {
					if (this.child !== targetChild || this.state !== "ready") {
						return;
					}
					this.missedHeartbeats += 1;
					warnLog("plugin-worker", "Plugin worker heartbeat missed", {
						missed: this.missedHeartbeats,
						limit: this.maxMissedHeartbeats,
					});
					if (this.missedHeartbeats >= this.maxMissedHeartbeats) {
						errorLog("plugin-worker", "Plugin worker unresponsive; killing for restart");
						targetChild.kill("SIGKILL");
					}
				});
		}, this.heartbeatIntervalMs);
	}

	private clearTimers(): void {
		if (this.heartbeatTimer !== undefined) {
			clearInterval(this.heartbeatTimer);
			this.heartbeatTimer = undefined;
		}
		if (this.restartTimer !== undefined) {
			clearTimeout(this.restartTimer);
			this.restartTimer = undefined;
		}
	}

	private async waitForExitOrKill(child: ChildProcess): Promise<void> {
		if (child.exitCode !== null || child.signalCode !== null) {
			return;
		}
		await new Promise<void>((resolveExit) => {
			let done = false;
			const finish = (): void => {
				if (done) return;
				done = true;
				clearTimeout(termTimer);
				clearTimeout(killTimer);
				resolveExit();
			};
			child.once("exit", finish);
			const termTimer = setTimeout(
				() => {
					try {
						child.kill("SIGTERM");
					} catch {
						finish();
					}
				},
				Math.min(1000, this.shutdownGraceMs),
			);
			const killTimer = setTimeout(() => {
				try {
					child.kill("SIGKILL");
				} finally {
					finish();
				}
			}, this.shutdownGraceMs);
		});
	}
}
