/**
 * 服务端统一日志系统。
 *
 * 支持 `debug` / `info` / `warn` / `error` 四级输出、敏感字段脱敏、有界轮转落盘（`server.log`）
 * 与崩溃时同步刷盘。未显式调用 `configureLog` 时（如单元测试）不写磁盘，保持轻量无副作用。
 */
import { formatLogLine, type LogLevel, resolveLogLevel, shouldLogLevel } from "./log-format.ts";
import { createRotatingLogWriter, type RotatingLogWriter } from "./log-writer.ts";

export type { LogLevel } from "./log-format.ts";

/** 日志系统配置项。 */
export interface ConfigureLogOptions {
	/** 轮转日志文件路径；不传时不写文件 */
	readonly file?: string;
	/** 最低日志级别；缺省由 `FACET_LOG_LEVEL` 与 `debug` 共同决定 */
	readonly level?: LogLevel;
	/** 是否打开调试开关（`FACET_LOG_LEVEL` 未指定时将阈值降到 `debug`） */
	readonly debug?: boolean;
	/** 是否镜像输出到控制台，缺省在调试态或交互 TTY 下开启 */
	readonly console?: boolean;
	/** 单文件字节上限 */
	readonly maxBytes?: number;
	/** 轮转保留份数 */
	readonly maxFiles?: number;
}

const REJECTION_WINDOW_MS = 60_000;
const REJECTION_WINDOW_MAX = 20;

let minimumLevel: LogLevel = resolveLogLevel(process.env, false);
let debugFlag = false;
let consoleOutput: boolean | undefined;
let writer: RotatingLogWriter | undefined;

/** 配置服务端日志落盘文件、阈值与控制台镜像。 */
export function configureLog(options: ConfigureLogOptions = {}): void {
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
		writer = createRotatingLogWriter({
			filePath: options.file,
			maxBytes: options.maxBytes,
			maxFiles: options.maxFiles,
		});
	}
}

/** 打开或关闭开发期调试日志。 */
export function setDebugLog(value: boolean): void {
	debugFlag = value;
	minimumLevel = resolveLogLevel(process.env, debugFlag);
}

/** 是否已打开开发期调试日志。 */
export function isDebugLogEnabled(): boolean {
	return minimumLevel === "debug";
}

/** 当前配置的日志文件路径（未配置落盘时为空）。 */
export function getLogFilePath(): string | undefined {
	return writer?.filePath;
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

/** 输出调试日志：仅在 `debug` 级别启用时记录。 */
export function debugLog(scope: string, message: string, detail?: unknown): void {
	emit("debug", scope, message, detail);
}

/** 输出关键节点信息日志：打包态默认落盘。 */
export function infoLog(scope: string, message: string, detail?: unknown): void {
	emit("info", scope, message, detail);
}

/** 输出告警日志（非致命降级、重试或可恢复异常）：打包态默认落盘。 */
export function warnLog(scope: string, message: string, detail?: unknown): void {
	emit("warn", scope, message, detail);
}

/** 输出错误日志（带堆栈与上下文）：打包态默认落盘。 */
export function errorLog(scope: string, message: string, detail?: unknown): void {
	emit("error", scope, message, detail);
}

/** 等待已入队日志全部写入磁盘。 */
export async function flushLog(): Promise<void> {
	await writer?.flush();
}

/** 同步刷出队列中的日志，供崩溃与退出路径调用。 */
export function flushLogSync(): void {
	writer?.flushSync();
}

/** 关闭日志写入器并同步刷出剩余日志。 */
export function closeLog(): void {
	writer?.close();
	writer = undefined;
}

/**
 * 挂载进程级未捕获异常与未处理 Promise 拒绝日志守卫。
 *
 * 对 `unhandledRejection` 做每分钟 20 条的窗口限流，防止拒绝风暴反复同步刷盘卡死事件循环；
 * `uncaughtException` 永远不限流并立即同步刷盘，然后按原进程约定退出。
 */
export function installProcessErrorGuards(
	options: { scope?: string; onFatal?: (error: unknown) => void } = {},
): () => void {
	const scope = options.scope ?? "process";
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
			scope,
			"Unhandled promise rejection",
			skipped > 0 ? { error: reason, suppressed: skipped } : reason,
		);
		flushLogSync();
	};

	const onUncaught = (error: unknown): void => {
		errorLog(scope, "Uncaught exception", error);
		flushLogSync();
		options.onFatal?.(error);
	};

	process.on("unhandledRejection", onRejection);
	process.on("uncaughtException", onUncaught);

	return () => {
		process.off("unhandledRejection", onRejection);
		process.off("uncaughtException", onUncaught);
	};
}
