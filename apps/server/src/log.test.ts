import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { closeLog, configureLog, debugLog, errorLog, flushLog, infoLog, warnLog } from "./log.ts";
import {
	formatLogLine,
	parseLogLevel,
	resolveLogLevel,
	sanitizeLogValue,
	serializeError,
} from "./log-format.ts";
import { createRotatingLogWriter } from "./log-writer.ts";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "facet-log-test-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(async () => {
	closeLog();
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir !== undefined) {
			await rm(dir, { recursive: true, force: true });
		}
	}
});

describe("log-format", () => {
	it("按 FACET_LOG_LEVEL 与调试标志解析日志级别", () => {
		expect(parseLogLevel("WARN")).toBe("warn");
		expect(parseLogLevel("invalid")).toBeUndefined();
		expect(resolveLogLevel({}, false)).toBe("info");
		expect(resolveLogLevel({}, true)).toBe("debug");
		expect(resolveLogLevel({ FACET_LOG_LEVEL: "warn" }, true)).toBe("warn");
	});

	it("对敏感字段、Bearer 字符串、循环引用与 Proxy 异常做安全脱敏与裁剪", () => {
		const circular: Record<string, unknown> = { ok: true };
		circular.self = circular;
		const proxyErr = new Proxy(new Error("Bearer secret-jwt-123"), {
			get(target, prop, receiver) {
				if (prop === "stack") {
					throw new Error("getter exploded");
				}
				return Reflect.get(target, prop, receiver);
			},
		});

		const sanitized = sanitizeLogValue(
			{
				apiKey: "sk-123456",
				access_token: "tok-abc",
				prompt: "user secret prompt",
				content: "message body",
				authorization: "Bearer abc.def",
				nested: { header: "Basic dXNlcjpwYXNz", cwd: "/tmp/proj" },
				circular,
				err: proxyErr,
			},
			true,
		) as Record<string, unknown>;

		expect(sanitized.apiKey).toBe("[REDACTED]");
		expect(sanitized.access_token).toBe("[REDACTED]");
		expect(sanitized.prompt).toBe("[REDACTED]");
		expect(sanitized.content).toBe("[REDACTED]");
		expect(sanitized.authorization).toBe("[REDACTED]");
		expect((sanitized.nested as Record<string, unknown>).header).toBe("Basic [REDACTED]");
		expect((sanitized.nested as Record<string, unknown>).cwd).toBe("/tmp/proj");
		expect((sanitized.circular as Record<string, unknown>).self).toBe("[circular]");
		expect((sanitized.err as Record<string, unknown>).message).toBe("Bearer [REDACTED]");
	});

	it("serializeError 仅在 includeStack 为真时保留精简堆栈", () => {
		const err = Object.assign(new Error("boom"), { code: "ENOENT" });
		const withoutStack = serializeError(err, false);
		expect(withoutStack.name).toBe("Error");
		expect(withoutStack.message).toBe("boom");
		expect(withoutStack.code).toBe("ENOENT");
		expect(withoutStack.stack).toBeUndefined();

		const withStack = serializeError(err, true);
		expect(typeof withStack.stack).toBe("string");
		expect(String(withStack.stack)).toContain("Error: boom");
	});

	it("formatLogLine 输出固定单行格式", () => {
		const at = new Date("2026-12-14T02:00:00.000Z");
		expect(formatLogLine("info", "server", "Ready", { port: 3000 }, at)).toBe(
			'2026-12-14T02:00:00.000Z [INFO] [server] Ready {"port":3000}\n',
		);
		expect(formatLogLine("warn", "shell-env", "Timeout", undefined, at)).toBe(
			"2026-12-14T02:00:00.000Z [WARN] [shell-env] Timeout\n",
		);
	});
});

describe("log-writer & configureLog", () => {
	it("按单文件字节上限自动轮转并保留指定份数", async () => {
		const dir = await makeTempDir();
		const filePath = join(dir, "server.log");
		const writer = createRotatingLogWriter({
			filePath,
			maxBytes: 120,
			maxFiles: 3,
			batchWindowMs: 10,
		});
		for (let index = 0; index < 8; index += 1) {
			writer.write(`2026-12-14T02:00:00.000Z [INFO] [test] entry-${index}-${"x".repeat(40)}\n`);
			await writer.flush();
		}
		writer.close();

		const active = await readFile(filePath, "utf8");
		const rot1 = await readFile(`${filePath}.1`, "utf8");
		const rot2 = await readFile(`${filePath}.2`, "utf8");
		expect(active).toContain("entry-7-");
		expect(rot1.length).toBeGreaterThan(0);
		expect(rot2.length).toBeGreaterThan(0);
		await expect(stat(`${filePath}.3`)).rejects.toThrow();
	});

	it("队列满时淘汰最旧行并写入丢弃计数标记", async () => {
		const dir = await makeTempDir();
		const filePath = join(dir, "bounded.log");
		const writer = createRotatingLogWriter({
			filePath,
			maxBytes: 1024 * 1024,
			maxFiles: 2,
			batchWindowMs: 500,
			maxQueuedChars: 100,
		});
		writer.write(`first-${"a".repeat(60)}\n`);
		writer.write(`second-${"b".repeat(60)}\n`);
		writer.write("latest-fatal\n");
		writer.close();

		const content = await readFile(filePath, "utf8");
		expect(content).toContain("Dropped 1 log entries");
		expect(content).toContain("latest-fatal");
		expect(content).not.toContain("first-");
	});

	it("configureLog 默认输出 info/warn/error 并过滤 debug，带敏感脱敏", async () => {
		const dir = await makeTempDir();
		const filePath = join(dir, "server.log");
		configureLog({ file: filePath, debug: false, console: false });

		debugLog("test", "hidden debug");
		infoLog("test", "visible info", { token: "secret-tok", port: 8080 });
		warnLog("test", "visible warn");
		errorLog("test", "visible error", new Error("disk full"));
		await flushLog();

		const content = await readFile(filePath, "utf8");
		expect(content).not.toContain("hidden debug");
		expect(content).toContain('[INFO] [test] visible info {"token":"[REDACTED]","port":8080}');
		expect(content).toContain("[WARN] [test] visible warn");
		expect(content).toContain("[ERROR] [test] visible error");
		expect(content).toContain('"message":"disk full"');
	});
});
