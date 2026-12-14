/**
 * 桌面主进程轮转日志器（`<dataDir>/desktop.log`）。
 *
 * 采用有界异步批量写盘与 5MB × 3 轮转策略，避免阻塞 Electron 主进程事件循环；
 * 退出与未捕获异常边界支持同步刷盘。
 */
import { appendFileSync, chmodSync, mkdirSync } from "node:fs";
import { open, rename, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { formatLogLine, type LogLevel, resolveLogLevel, shouldLogLevel } from "./log-core.ts";

/** 默认单文件上限：5 MB。 */
export const DEFAULT_LOG_MAX_BYTES = 5 * 1024 * 1024;

/** 默认保留份数（含当前活跃文件）：3 份。 */
export const DEFAULT_LOG_MAX_FILES = 3;

const DEFAULT_BATCH_WINDOW_MS = 80;
const DEFAULT_MAX_QUEUED_CHARS = 1024 * 1024;
const PRIVATE_DIR_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
const REJECTION_WINDOW_MS = 60_000;
const REJECTION_WINDOW_MAX = 20;

/** 桌面端日志配置。 */
export interface ConfigureDesktopLogOptions {
	/** 日志文件路径；未传时不写盘 */
	readonly file?: string;
	/** 最低级别；缺省从环境变量与 `debug` 推导 */
	readonly level?: LogLevel;
	/** 是否处于开发调试态 */
	readonly debug?: boolean;
	/** 是否镜像输出到控制台 */
	readonly console?: boolean;
	/** 单文件字节上限 */
	readonly maxBytes?: number;
	/** 保留轮转份数 */
	readonly maxFiles?: number;
	/** 异步批量写入窗口，毫秒 */
	readonly batchWindowMs?: number;
	/** 内存队列上限（字符数） */
	readonly maxQueuedChars?: number;
}

type QueueItem = string | number;

interface WriterHandle {
	readonly filePath: string;
	write(line: string): void;
	flush(): Promise<void>;
	flushSync(): void;
	close(): void;
}

function tightenPermissions(dir: string, filePath: string, maxFiles: number): void {
	try {
		mkdirSync(dir, { recursive: true, mode: PRIVATE_DIR_MODE });
		chmodSync(dir, PRIVATE_DIR_MODE);
		for (let index = 0; index < maxFiles; index += 1) {
			const candidate = index === 0 ? filePath : `${filePath}.${index}`;
			try {
				chmodSync(candidate, PRIVATE_FILE_MODE);
			} catch {
				// 忽略尚不存在的文件
			}
		}
	} catch {
		// 权限设置失败不阻断应用启动
	}
}

function createWriter(options: {
	filePath: string;
	maxBytes: number;
	maxFiles: number;
	batchWindowMs: number;
	maxQueuedChars: number;
}): WriterHandle {
	const { filePath, maxBytes, maxFiles, batchWindowMs, maxQueuedChars } = options;
	tightenPermissions(dirname(filePath), filePath, maxFiles);

	const queue: QueueItem[] = [];
	let headIndex = 0;
	let queuedChars = 0;
	let droppedEntries = 0;
	let inFlight: { start: number; done: Promise<void> } | undefined;
	let timer: NodeJS.Timeout | undefined;
	let closed = false;

	function renderBatch(items: readonly QueueItem[]): string {
		return items
			.map((item) =>
				typeof item === "number"
					? `${new Date().toISOString()} [WARN] [log] Dropped ${item} log entries due to backpressure or write failure\n`
					: item,
			)
			.join("");
	}

	function queueDroppedMarker(): void {
		if (droppedEntries > 0) {
			queue.push(droppedEntries);
			droppedEntries = 0;
		}
	}

	function evictOldestFor(incomingChars: number): void {
		let evicted = 0;
		while (queue.length > 0 && queuedChars + incomingChars > maxQueuedChars) {
			const item = queue.shift();
			if (item === undefined) break;
			headIndex += 1;
			evicted += typeof item === "number" ? item : 1;
			queuedChars -= typeof item === "number" ? 0 : item.length;
		}
		if (evicted > 0) {
			headIndex -= 1;
			queue.unshift(evicted);
		}
	}

	async function rotateFiles(): Promise<void> {
		for (let index = maxFiles - 1; index >= 1; index -= 1) {
			const source = index === 1 ? filePath : `${filePath}.${index - 1}`;
			await rename(source, `${filePath}.${index}`).catch(() => undefined);
		}
	}

	async function writeBatch(items: readonly QueueItem[]): Promise<void> {
		let succeeded = true;
		try {
			const text = renderBatch(items);
			const size = await stat(filePath).then(
				(info) => info.size,
				() => 0,
			);
			if (maxFiles > 1 && size > 0 && size + Buffer.byteLength(text, "utf8") > maxBytes) {
				await rotateFiles();
			}
			if (text.length > 0) {
				const handle = await open(filePath, "a", PRIVATE_FILE_MODE);
				try {
					const data = Buffer.from(text, "utf8");
					let offset = 0;
					while (offset < data.length) {
						offset += (await handle.write(data, offset)).bytesWritten;
					}
				} finally {
					await handle.close();
				}
			}
		} catch {
			succeeded = false;
		}
		inFlight = undefined;
		if (!succeeded) {
			for (const item of items) {
				droppedEntries += typeof item === "number" ? item : 1;
			}
		} else if (!closed) {
			queueDroppedMarker();
		}
		if (queue.length > 0) {
			scheduleDrain();
		}
	}

	function startDrain(): Promise<void> {
		if (timer !== undefined) {
			clearTimeout(timer);
			timer = undefined;
		}
		if (inFlight !== undefined) {
			return inFlight.done;
		}
		headIndex += queue.length;
		queuedChars = 0;
		const start = headIndex - queue.length;
		inFlight = { start, done: writeBatch(queue.splice(0)) };
		return inFlight.done;
	}

	function scheduleDrain(): void {
		if (timer !== undefined || inFlight !== undefined || closed) {
			return;
		}
		timer = setTimeout(() => {
			void startDrain();
		}, batchWindowMs);
		timer.unref?.();
	}

	function flushSync(): void {
		queueDroppedMarker();
		if (queue.length === 0) {
			return;
		}
		headIndex += queue.length;
		queuedChars = 0;
		const items = queue.splice(0);
		try {
			mkdirSync(dirname(filePath), { recursive: true, mode: PRIVATE_DIR_MODE });
			appendFileSync(filePath, renderBatch(items), { encoding: "utf8", mode: PRIVATE_FILE_MODE });
		} catch {
			for (const item of items) {
				droppedEntries += typeof item === "number" ? item : 1;
			}
		}
	}

	return {
		filePath,
		write(line: string): void {
			if (closed) return;
			if (line.length > maxQueuedChars) {
				droppedEntries += 1;
				return;
			}
			queueDroppedMarker();
			evictOldestFor(line.length);
			queue.push(line);
			queuedChars += line.length;
			scheduleDrain();
		},
		async flush(): Promise<void> {
			queueDroppedMarker();
			const target = headIndex + queue.length;
			while ((inFlight?.start ?? (queue.length > 0 ? headIndex : Number.POSITIVE_INFINITY)) < target) {
				await startDrain();
			}
		},
		flushSync,
		close(): void {
			if (closed) return;
			closed = true;
			if (timer !== undefined) {
				clearTimeout(timer);
				timer = undefined;
			}
			flushSync();
		},
	};
}

let minimumLevel: LogLevel = resolveLogLevel(process.env, false);
let debugFlag = false;
let consoleOutput: boolean | undefined;
let writer: WriterHandle | undefined;

/** 配置桌面主进程日志文件路径、级别与控制台镜像。 */
export function configureDesktopLog(options: ConfigureDesktopLogOptions = {}): void {
	if (writer !== undefined && writer.filePath !== options.file) {
		writer.close();
		writer = undefined;
	}
	if (options.debug !== undefined) {
		debugFlag = options.debug;
	}
	minimumLevel = options.level ?? resolveLogLevel(process.env, debugFlag);
	consoleOutput = options.console;
	if (options.file !== undefined && writer === undefined) {
		writer = createWriter({
			filePath: options.file,
			maxBytes: options.maxBytes ?? DEFAULT_LOG_MAX_BYTES,
			maxFiles: Math.max(1, options.maxFiles ?? DEFAULT_LOG_MAX_FILES),
			batchWindowMs: options.batchWindowMs ?? DEFAULT_BATCH_WINDOW_MS,
			maxQueuedChars: options.maxQueuedChars ?? DEFAULT_MAX_QUEUED_CHARS,
		});
	}
}

function shouldWriteConsole(level: LogLevel): boolean {
	if (consoleOutput !== undefined) {
		return consoleOutput;
	}
	if (writer === undefined) {
		return level === "error" || debugFlag;
	}
	return debugFlag || Boolean(process.stdout.isTTY);
}

function emit(level: LogLevel, scope: string, message: string, detail?: unknown): void {
	if (!shouldLogLevel(level, minimumLevel)) {
		return;
	}
	const line = formatLogLine(level, scope, message, detail);
	writer?.write(line);
	if (!shouldWriteConsole(level)) {
		return;
	}
	const trimmed = line.endsWith("\n") ? line.slice(0, -1) : line;
	if (level === "error") {
		console.error(trimmed);
	} else if (level === "warn") {
		console.warn(trimmed);
	} else {
		console.log(trimmed);
	}
}

/** 调试日志，仅在 `debug` 级别启用时记录。 */
export function debugLog(scope: string, message: string, detail?: unknown): void {
	emit("debug", scope, message, detail);
}

/** 关键节点日志，打包态默认落盘。 */
export function infoLog(scope: string, message: string, detail?: unknown): void {
	emit("info", scope, message, detail);
}

/** 告警日志，打包态默认落盘。 */
export function warnLog(scope: string, message: string, detail?: unknown): void {
	emit("warn", scope, message, detail);
}

/** 错误日志，带脱敏上下文与精简堆栈。 */
export function errorLog(scope: string, message: string, detail?: unknown): void {
	emit("error", scope, message, detail);
}

/** 等待已入队日志落盘。 */
export async function flushDesktopLog(): Promise<void> {
	await writer?.flush();
}

/** 同步刷出队列中的日志，用于崩溃或退出边界。 */
export function flushDesktopLogSync(): void {
	writer?.flushSync();
}

/** 关闭并同步刷出桌面日志写入器。 */
export function closeDesktopLog(): void {
	writer?.close();
	writer = undefined;
}

/** 挂载桌面主进程未捕获异常与 Promise 拒绝守卫（含拒绝风暴限流）。 */
export function installDesktopProcessErrorGuards(): () => void {
	let windowStartedAt = 0;
	let windowCount = 0;
	let suppressed = 0;

	const onRejection = (reason: unknown): void => {
		const now = Date.now();
		if (now < windowStartedAt || now - windowStartedAt >= REJECTION_WINDOW_MS) {
			windowStartedAt = now;
			windowCount = 0;
		}
		if (windowCount >= REJECTION_WINDOW_MAX) {
			suppressed += 1;
			return;
		}
		windowCount += 1;
		const skipped = suppressed;
		suppressed = 0;
		errorLog(
			"main",
			"Unhandled promise rejection",
			skipped > 0 ? { error: reason, suppressed: skipped } : reason,
		);
		flushDesktopLogSync();
	};

	const onUncaught = (error: unknown): void => {
		errorLog("main", "Uncaught exception", error);
		flushDesktopLogSync();
	};

	process.on("unhandledRejection", onRejection);
	process.on("uncaughtException", onUncaught);

	return () => {
		process.off("unhandledRejection", onRejection);
		process.off("uncaughtException", onUncaught);
	};
}
