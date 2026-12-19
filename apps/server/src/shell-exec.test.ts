// @vitest-environment node
/**
 * shell 命令出口的用例：归类退出码、只留输出尾部、超时杀进程树、工作目录不存在时起不来。
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runShellCommand } from "./shell-exec.ts";

const dirs: string[] = [];

async function tempDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "facet-shell-"));
	dirs.push(dir);
	return dir;
}

afterEach(async () => {
	for (const dir of dirs.splice(0)) {
		await rm(dir, { recursive: true, force: true });
	}
});

describe("runShellCommand", () => {
	it("退出码 0 时给出合并输出，超出上限只留尾部", async () => {
		const cwd = await tempDir();
		const result = await runShellCommand("echo hello", { cwd, timeoutMs: 5_000, maxOutputChars: 100 });
		expect(result.exitCode).toBe(0);
		expect(result.timedOut).toBe(false);
		expect(result.output.trim()).toBe("hello");

		await writeFile(join(cwd, "print.js"), "process.stdout.write('0123456789');", "utf8");
		const clipped = await runShellCommand("node print.js", { cwd, timeoutMs: 5_000, maxOutputChars: 4 });
		expect(clipped.output).toBe("6789");
	});

	it("非零退出码原样给出，不抛错", async () => {
		const cwd = await tempDir();
		const result = await runShellCommand("exit 3", { cwd, timeoutMs: 5_000, maxOutputChars: 100 });
		expect(result.exitCode).toBe(3);
		expect(result.timedOut).toBe(false);
	});

	it("超时杀进程树并标记 timedOut", async () => {
		const cwd = await tempDir();
		const started = Date.now();
		await writeFile(join(cwd, "wait.js"), "setTimeout(() => {}, 60000);", "utf8");
		const result = await runShellCommand("node wait.js", { cwd, timeoutMs: 200, maxOutputChars: 100 });
		expect(result.timedOut).toBe(true);
		expect(result.exitCode).not.toBe(0);
		expect(Date.now() - started).toBeLessThan(10_000);
	});

	it("工作目录不存在时拒绝", async () => {
		await expect(
			runShellCommand("echo hi", {
				cwd: join(tmpdir(), "facet-shell-missing-dir"),
				timeoutMs: 5_000,
				maxOutputChars: 100,
			}),
		).rejects.toThrow();
	});
});
