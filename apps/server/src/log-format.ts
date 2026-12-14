/**
 * 日志分级、错误安全序列化与敏感字段脱敏。
 *
 * 纯函数模块，无 I/O 副作用：负责把任意异常与上下文对象收拢成单行可落盘的文本，
 * 避免日志记录自身因 Proxy 异常、循环引用或过大对象引发二次故障，并拦截凭证与消息正文。
 */

/** 支持的日志级别，数值越大优先级越高。 */
export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_PRIORITY: Readonly<Record<LogLevel, number>> = {
	debug: 10,
	info: 20,
	warn: 30,
	error: 40,
};

const LEVEL_LABEL: Readonly<Record<LogLevel, string>> = {
	debug: "DEBUG",
	info: "INFO",
	warn: "WARN",
	error: "ERROR",
};

const REDACTED_VALUE = "[REDACTED]";
const MAX_DEPTH = 5;
const MAX_ARRAY_ITEMS = 20;
const MAX_OBJECT_KEYS = 40;
const MAX_STRING_CHARS = 1_000;
const MAX_ERROR_MESSAGE_CHARS = 500;
const MAX_STACK_LINES = 10;
const MAX_STACK_CHARS = 2_000;

/** 规范化后按精确名拦截的字段（多为请求正文与用户提示词）。 */
const REDACTED_EXACT_KEYS = new Set(["prompt", "content", "messages", "body"]);

/** 规范化后按子串拦截的凭证类字段片段。 */
const REDACTED_KEY_FRAGMENTS = [
	"token",
	"apikey",
	"secret",
	"password",
	"passwd",
	"authorization",
	"cookie",
	"credential",
	"privatekey",
] as const;

/** 解析环境变量中的日志级别，非法值返回 `undefined`。 */
export function parseLogLevel(raw: string | undefined): LogLevel | undefined {
	const normalized = raw?.trim().toLowerCase();
	if (normalized === "debug" || normalized === "info" || normalized === "warn" || normalized === "error") {
		return normalized;
	}
	return undefined;
}

/** 结合 `FACET_LOG_LEVEL` 与开发调试开关推导当前生效级别。 */
export function resolveLogLevel(
	env: Readonly<Record<string, string | undefined>> = process.env,
	debugEnabled = false,
): LogLevel {
	const explicit = parseLogLevel(env.FACET_LOG_LEVEL);
	if (explicit !== undefined) {
		return explicit;
	}
	return debugEnabled ? "debug" : "info";
}

/** 判断某条级别在当前阈值下是否需要输出。 */
export function shouldLogLevel(level: LogLevel, minimum: LogLevel): boolean {
	return LEVEL_PRIORITY[level] >= LEVEL_PRIORITY[minimum];
}

function isSensitiveKey(key: string): boolean {
	const normalized = key.replace(/[-_]/g, "").toLowerCase();
	if (REDACTED_EXACT_KEYS.has(normalized)) {
		return true;
	}
	return REDACTED_KEY_FRAGMENTS.some((fragment) => normalized.includes(fragment));
}

function redactString(value: string): string {
	const sanitized = value.replace(/^(Bearer|Basic)\s+\S+/i, `$1 ${REDACTED_VALUE}`);
	return sanitized.length > MAX_STRING_CHARS
		? `${sanitized.slice(0, MAX_STRING_CHARS)}...(truncated)`
		: sanitized;
}

function readPropertySafe(target: unknown, key: string): unknown {
	try {
		return target !== null && (typeof target === "object" || typeof target === "function")
			? (target as Record<string, unknown>)[key]
			: undefined;
	} catch {
		return undefined;
	}
}

function toStringSafe(value: unknown, fallback = "[unprintable]"): string {
	try {
		return String(value);
	} catch {
		return fallback;
	}
}

function isErrorSafe(value: unknown): value is Error {
	try {
		return value instanceof Error;
	} catch {
		return false;
	}
}

/**
 * 安全提取异常对象的可读结构，避免 Proxy 或自定义 getter 在日志阶段抛错。
 *
 * 仅在需要堆栈时（通常为 `error` 级）保留精简后的前若干行 `stack`。
 */
export function serializeError(error: unknown, includeStack: boolean): Record<string, unknown> {
	if (!isErrorSafe(error)) {
		return { message: redactString(toStringSafe(error).slice(0, MAX_ERROR_MESSAGE_CHARS)) };
	}
	const name = toStringSafe(readPropertySafe(error, "name") ?? "Error", "Error").slice(0, 100);
	const message = redactString(
		toStringSafe(readPropertySafe(error, "message") ?? "").slice(0, MAX_ERROR_MESSAGE_CHARS),
	);
	const code = readPropertySafe(error, "code");
	const result: Record<string, unknown> = { name, message };
	if (typeof code === "string" || typeof code === "number") {
		result.code = code;
	}
	if (includeStack) {
		const rawStack = readPropertySafe(error, "stack");
		if (typeof rawStack === "string" && rawStack.length > 0) {
			result.stack = redactString(
				rawStack.slice(0, MAX_STACK_CHARS).split("\n").slice(0, MAX_STACK_LINES).join("\n"),
			);
		}
	}
	return result;
}

/** 递归脱敏并裁剪任意上下文值，保证结果可安全 `JSON.stringify`。 */
export function sanitizeLogValue(
	value: unknown,
	includeStack = false,
	depth = 0,
	seen: WeakSet<object> = new WeakSet(),
): unknown {
	if (value === null || value === undefined || typeof value === "boolean" || typeof value === "number") {
		return typeof value === "number" && !Number.isFinite(value) ? String(value) : value;
	}
	if (typeof value === "string") {
		return redactString(value);
	}
	if (typeof value === "bigint") {
		return value.toString();
	}
	if (typeof value === "symbol" || typeof value === "function") {
		return `[${typeof value}]`;
	}
	if (isErrorSafe(value)) {
		return serializeError(value, includeStack);
	}
	if (depth >= MAX_DEPTH) {
		return "[max-depth]";
	}
	if (typeof value === "object") {
		if (seen.has(value)) {
			return "[circular]";
		}
		seen.add(value);
		try {
			if (Array.isArray(value)) {
				const items = value
					.slice(0, MAX_ARRAY_ITEMS)
					.map((item) => sanitizeLogValue(item, includeStack, depth + 1, seen));
				if (value.length > MAX_ARRAY_ITEMS) {
					items.push(`...(${value.length - MAX_ARRAY_ITEMS} more)`);
				}
				return items;
			}
			const entries = Object.entries(value as Record<string, unknown>);
			const output: Record<string, unknown> = {};
			for (const [key, entryValue] of entries.slice(0, MAX_OBJECT_KEYS)) {
				output[key] = isSensitiveKey(key)
					? REDACTED_VALUE
					: sanitizeLogValue(entryValue, includeStack, depth + 1, seen);
			}
			if (entries.length > MAX_OBJECT_KEYS) {
				output.__truncatedKeys = entries.length - MAX_OBJECT_KEYS;
			}
			return output;
		} catch {
			return "[unserializable]";
		}
	}
	return toStringSafe(value);
}

/** 格式化单条日志为单行文本（含末尾换行符）。 */
export function formatLogLine(
	level: LogLevel,
	scope: string,
	message: string,
	detail?: unknown,
	at: Date = new Date(),
): string {
	const header = `${at.toISOString()} [${LEVEL_LABEL[level]}] [${scope}] ${redactString(message)}`;
	if (detail === undefined) {
		return `${header}\n`;
	}
	let serialized: string;
	try {
		serialized = JSON.stringify(sanitizeLogValue(detail, level === "error"));
	} catch {
		serialized = JSON.stringify("[unserializable]");
	}
	return serialized === undefined ? `${header}\n` : `${header} ${serialized}\n`;
}
