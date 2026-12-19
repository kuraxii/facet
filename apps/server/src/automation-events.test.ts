// @vitest-environment node
/**
 * 本地事件探测器的用例：文件变更签名、命令失败的上升沿、首轮只立基线、非仓库读不到签名。
 */
import { mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AutomationDefinition } from "@facet/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultEventProbe } from "./automation-events.ts";

let dir = "";

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "facet-automation-events-"));
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

function automation(overrides: Partial<AutomationDefinition> = {}): AutomationDefinition {
	return {
		id: "a1",
		name: "Watch",
		prompt: "Check",
		schedule: { rrule: "FREQ=DAILY;BYHOUR=9;BYMINUTE=0", dtstart: 1_000 },
		enabled: true,
		nextRunAt: 5_000,
		cwd: dir,
		createdAt: 1_000,
		updatedAt: 1_000,
		...overrides,
	};
}

describe("defaultEventProbe", () => {
	it("文件变更：首轮立基线不触发，文件变化后触发一次，再不变不重复触发", async () => {
		const target = join(dir, "note.txt");
		await writeFile(target, "one", "utf8");
		const item = automation({ event: { kind: "file-change", path: "note.txt" } });
		const baseline = await defaultEventProbe.observe(item, undefined);
		expect(baseline?.trigger).toBe(false);
		expect(baseline?.key).toBeDefined();

		await writeFile(target, "two-longer", "utf8");
		const changed = await defaultEventProbe.observe(item, baseline?.key);
		expect(changed?.trigger).toBe(true);
		expect(changed?.key).not.toBe(baseline?.key);

		const again = await defaultEventProbe.observe(item, changed?.key);
		expect(again?.trigger).toBe(false);
	});

	it("命令失败：首轮失败不算触发，由成功转失败触发一次，持续失败不重复，恢复后再失败再触发", async () => {
		await writeFile(
			join(dir, "check.js"),
			"const fs = require('node:fs'); process.exit(fs.existsSync('fail.flag') ? 1 : 0);",
			"utf8",
		);
		const item = automation({ event: { kind: "command-failed", command: "node check.js" } });
		const baseline = await defaultEventProbe.observe(item, undefined);
		expect(baseline).toEqual({ key: "ok", trigger: false });

		await writeFile(join(dir, "fail.flag"), "x", "utf8");
		const failed = await defaultEventProbe.observe(item, "ok");
		expect(failed).toEqual({ key: "failed", trigger: true });

		expect(await defaultEventProbe.observe(item, "failed")).toEqual({ key: "failed", trigger: false });

		await unlink(join(dir, "fail.flag"));
		expect(await defaultEventProbe.observe(item, "failed")).toEqual({ key: "ok", trigger: false });
	});

	it("不是 Git 仓库时 git-commit 读不到签名，返回 undefined", async () => {
		const item = automation({ event: { kind: "git-commit" }, cwd: join(dir, "no-such-dir") });
		expect(await defaultEventProbe.observe(item, undefined)).toBeUndefined();
	});
});
