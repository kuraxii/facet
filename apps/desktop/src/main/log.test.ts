import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	closeDesktopLog,
	configureDesktopLog,
	debugLog,
	errorLog,
	flushDesktopLog,
	infoLog,
	warnLog,
} from "./log.ts";
import { formatLogLine, resolveLogLevel, sanitizeLogValue } from "./log-core.ts";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "facet-desktop-log-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(async () => {
	closeDesktopLog();
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir !== undefined) {
			await rm(dir, { recursive: true, force: true });
		}
	}
});

describe("desktop log", () => {
	it("按开发标志与 FACET_LOG_LEVEL 解析阈值并脱敏敏感字段", () => {
		expect(resolveLogLevel({}, false)).toBe("info");
		expect(resolveLogLevel({}, true)).toBe("debug");
		expect(resolveLogLevel({ FACET_LOG_LEVEL: "error" }, true)).toBe("error");

		const sanitized = sanitizeLogValue({
			password: "p1",
			token: "t1",
			prompt: "hello",
			host: "devbox",
		}) as Record<string, unknown>;
		expect(sanitized.password).toBe("[REDACTED]");
		expect(sanitized.token).toBe("[REDACTED]");
		expect(sanitized.prompt).toBe("[REDACTED]");
		expect(sanitized.host).toBe("devbox");
		expect(formatLogLine("info", "main", "Boot", { pid: 1 }, new Date("2026-12-14T00:00:00.000Z"))).toBe(
			'2026-12-14T00:00:00.000Z [INFO] [main] Boot {"pid":1}\n',
		);
	});

	it("按文件上限自动轮转桌面日志并过滤未启用级别", async () => {
		const dir = await makeTempDir();
		const file = join(dir, "desktop.log");
		configureDesktopLog({
			file,
			debug: false,
			console: false,
			maxBytes: 120,
			maxFiles: 3,
			batchWindowMs: 10,
		});

		debugLog("main", "skip-debug");
		infoLog("main", "first-info", { idx: 0, pad: "x".repeat(50) });
		await flushDesktopLog();
		warnLog("main", "second-warn", { idx: 1, pad: "y".repeat(50) });
		await flushDesktopLog();
		errorLog("main", "third-error", new Error("failed"));
		await flushDesktopLog();

		const active = await readFile(file, "utf8");
		const rot1 = await readFile(`${file}.1`, "utf8");
		expect(active).toContain("[ERROR] [main] third-error");
		expect(active).not.toContain("skip-debug");
		expect(rot1.length).toBeGreaterThan(0);
		await expect(stat(`${file}.3`)).rejects.toThrow();
	});
});
