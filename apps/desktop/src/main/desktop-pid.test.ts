import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { desktopPidPath, removeDesktopPid, writeDesktopPid } from "./desktop-pid.ts";

const tempDirs: string[] = [];

afterEach(async () => {
	await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("desktop-pid", () => {
	it("writes and removes the PID file only when the recorded PID matches", async () => {
		const dir = await mkdtemp(join(tmpdir(), "facet-desktop-pid-"));
		tempDirs.push(dir);

		await writeDesktopPid(dir, 12345);
		expect((await readFile(desktopPidPath(dir), "utf8")).trim()).toBe("12345");

		// 不同 PID 不会误删当前实例写下的文件
		await removeDesktopPid(dir, 99999);
		expect((await readFile(desktopPidPath(dir), "utf8")).trim()).toBe("12345");

		await removeDesktopPid(dir, 12345);
		await expect(readFile(desktopPidPath(dir), "utf8")).rejects.toThrow();
	});
});
