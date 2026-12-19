// @vitest-environment node
/**
 * 自动化存储的用例：往返读写、外键级联、启动清理与保留条数。
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { AutomationDefinition, AutomationRun } from "@facet/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AutomationStore } from "./automation-store.ts";

let dir = "";
let store: AutomationStore | undefined;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "facet-automation-store-"));
});

afterEach(async () => {
	store?.close();
	store = undefined;
	await rm(dir, { recursive: true, force: true });
});

function definition(overrides: Partial<AutomationDefinition> = {}): AutomationDefinition {
	return {
		id: "a1",
		name: "Nightly",
		prompt: "Check things",
		schedule: { rrule: "FREQ=DAILY;BYHOUR=9;BYMINUTE=0", dtstart: 1_000 },
		enabled: true,
		nextRunAt: 5_000,
		cwd: "/work",
		createdAt: 1_000,
		updatedAt: 1_000,
		...overrides,
	};
}

function run(overrides: Partial<AutomationRun> = {}): AutomationRun {
	return {
		id: "r1",
		automationId: "a1",
		trigger: "scheduled",
		status: "pending",
		scheduledFor: 5_000,
		createdAt: 5_000,
		...overrides,
	};
}

describe("AutomationStore", () => {
	it("任务与运行往返读写，可选字段缺省时不出空字段", async () => {
		store = await AutomationStore.open({ file: join(dir, "automations.db") });
		store.saveAutomation(
			definition({
				model: { provider: "openai", id: "gpt-5" },
				thinkingLevel: "high",
				precheckCommand: "npm test",
				reuseSession: true,
				worktree: true,
				event: { kind: "command-failed", command: "npm test" },
				agentId: "claude-code",
				lastRunAt: 2_000,
			}),
		);
		const loaded = store.getAutomation("a1");
		expect(loaded).toEqual(
			definition({
				model: { provider: "openai", id: "gpt-5" },
				thinkingLevel: "high",
				precheckCommand: "npm test",
				reuseSession: true,
				worktree: true,
				event: { kind: "command-failed", command: "npm test" },
				agentId: "claude-code",
				lastRunAt: 2_000,
			}),
		);

		store.insertRun(run({ status: "running", startedAt: 5_100, sessionFile: "/s/1.jsonl" }));
		const updated = store.updateRun("r1", {
			status: "completed",
			finishedAt: 5_900,
			output: "done",
		});
		expect(updated?.status).toBe("completed");
		expect(updated?.output).toBe("done");
		expect(store.lastRunOf("a1")?.id).toBe("r1");
		expect(store.listRuns("a1", 10)).toHaveLength(1);
	});

	it("v1 库升级到 v2 补出 precheck_command 列，旧行按无前置命令读出", async () => {
		const file = join(dir, "automations.db");
		const legacy = new DatabaseSync(file);
		legacy.exec(`
			CREATE TABLE automations (
				id TEXT PRIMARY KEY,
				name TEXT NOT NULL,
				prompt TEXT NOT NULL,
				rrule TEXT NOT NULL,
				dtstart INTEGER NOT NULL,
				enabled INTEGER NOT NULL,
				next_run_at INTEGER NOT NULL,
				cwd TEXT NOT NULL,
				model_provider TEXT,
				model_id TEXT,
				thinking_level TEXT,
				last_run_at INTEGER,
				created_at INTEGER NOT NULL,
				updated_at INTEGER NOT NULL
			);
			CREATE TABLE automation_runs (
				id TEXT PRIMARY KEY,
				automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
				trigger TEXT NOT NULL,
				status TEXT NOT NULL,
				scheduled_for INTEGER NOT NULL,
				started_at INTEGER,
				finished_at INTEGER,
				session_file TEXT,
				error TEXT,
				output TEXT,
				created_at INTEGER NOT NULL
			);
			INSERT INTO automations (
				id, name, prompt, rrule, dtstart, enabled, next_run_at, cwd, created_at, updated_at
			) VALUES ('a1', 'Nightly', 'Check things', 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0', 1000, 1, 5000, '/work', 1000, 1000);
			PRAGMA user_version = 1;
		`);
		legacy.close();

		store = await AutomationStore.open({ file });
		expect(store.getAutomation("a1")).toEqual(definition());
		store.saveAutomation(definition({ precheckCommand: "npm test" }));
		expect(store.getAutomation("a1")?.precheckCommand).toBe("npm test");
	});

	it("v2 库升级到最新结构补齐后加的各列，旧行按缺省值读出", async () => {
		const file = join(dir, "automations.db");
		const legacy = new DatabaseSync(file);
		legacy.exec(`
			CREATE TABLE automations (
				id TEXT PRIMARY KEY,
				name TEXT NOT NULL,
				prompt TEXT NOT NULL,
				rrule TEXT NOT NULL,
				dtstart INTEGER NOT NULL,
				enabled INTEGER NOT NULL,
				next_run_at INTEGER NOT NULL,
				cwd TEXT NOT NULL,
				precheck_command TEXT,
				model_provider TEXT,
				model_id TEXT,
				thinking_level TEXT,
				last_run_at INTEGER,
				created_at INTEGER NOT NULL,
				updated_at INTEGER NOT NULL
			);
			CREATE TABLE automation_runs (
				id TEXT PRIMARY KEY,
				automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
				trigger TEXT NOT NULL,
				status TEXT NOT NULL,
				scheduled_for INTEGER NOT NULL,
				started_at INTEGER,
				finished_at INTEGER,
				session_file TEXT,
				error TEXT,
				output TEXT,
				created_at INTEGER NOT NULL
			);
			INSERT INTO automations (
				id, name, prompt, rrule, dtstart, enabled, next_run_at, cwd, precheck_command, created_at, updated_at
			) VALUES ('a1', 'Nightly', 'Check things', 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0', 1000, 1, 5000, '/work', 'npm test', 1000, 1000);
			PRAGMA user_version = 2;
		`);
		legacy.close();

		store = await AutomationStore.open({ file });
		expect(store.getAutomation("a1")).toEqual(definition({ precheckCommand: "npm test" }));
		store.saveAutomation(
			definition({ precheckCommand: "npm test", reuseSession: true, worktree: true, agentId: "claude-code" }),
		);
		expect(store.getAutomation("a1")).toMatchObject({
			reuseSession: true,
			worktree: true,
			agentId: "claude-code",
		});
	});

	it("调度设置的并发上限落库，重启打开仍读得到", async () => {
		const file = join(dir, "automations.db");
		store = await AutomationStore.open({ file });
		expect(store.readMaxConcurrent()).toBeUndefined();
		store.writeMaxConcurrent(7);
		expect(store.readMaxConcurrent()).toBe(7);
		store.writeMaxConcurrent(2);
		expect(store.readMaxConcurrent()).toBe(2);
		store.close();
		store = await AutomationStore.open({ file });
		expect(store.readMaxConcurrent()).toBe(2);
	});

	it("listSessionOwners 去重列出全部运行留下的会话归属", async () => {
		store = await AutomationStore.open({ file: join(dir, "automations.db") });
		store.saveAutomation(definition());
		store.insertRun(run({ id: "r1", status: "running", sessionFile: "/sessions/one.jsonl" }));
		store.insertRun(run({ id: "r2", status: "running", sessionFile: "/sessions/two.jsonl" }));
		store.insertRun(
			run({ id: "r3", status: "running", sessionFile: "/sessions/one.jsonl", createdAt: 6_000 }),
		);
		store.insertRun(run({ id: "r4", status: "pending", createdAt: 7_000 }));
		expect(store.listSessionOwners()).toEqual(
			expect.arrayContaining([
				{ automationId: "a1", sessionFile: "/sessions/one.jsonl" },
				{ automationId: "a1", sessionFile: "/sessions/two.jsonl" },
			]),
		);
		expect(store.listSessionOwners()).toHaveLength(2);
	});

	it("lastSessionFile 取最近一条带会话文件的运行", async () => {
		store = await AutomationStore.open({ file: join(dir, "automations.db") });
		store.saveAutomation(definition());
		expect(store.lastSessionFile("a1")).toBeUndefined();
		store.insertRun(
			run({ id: "r1", status: "running", sessionFile: "/sessions/one.jsonl", createdAt: 5_000 }),
		);
		store.insertRun(
			run({ id: "r2", status: "running", sessionFile: "/sessions/two.jsonl", createdAt: 6_000 }),
		);
		store.insertRun(run({ id: "r3", status: "pending", createdAt: 7_000 }));
		expect(store.lastSessionFile("a1")).toBe("/sessions/two.jsonl");
	});

	it("启动清理把残留的 pending 与 running 改成失败", async () => {
		store = await AutomationStore.open({ file: join(dir, "automations.db") });
		store.saveAutomation(definition());
		store.insertRun(run({ id: "r1", status: "pending" }));
		store.insertRun(run({ id: "r2", status: "running", startedAt: 5_100 }));
		store.insertRun(run({ id: "r3", status: "completed", finishedAt: 5_200 }));
		expect(store.reconcileInterrupted(9_000, "Interrupted by host restart")).toBe(2);
		expect(store.getRun("r1")).toMatchObject({
			status: "failed",
			error: "Interrupted by host restart",
			finishedAt: 9_000,
		});
		expect(store.getRun("r2")?.status).toBe("failed");
		expect(store.getRun("r3")?.status).toBe("completed");
		expect(store.listUnfinishedRuns()).toEqual([]);
	});

	it("删除任务时外键级联删掉运行历史", async () => {
		store = await AutomationStore.open({ file: join(dir, "automations.db") });
		store.saveAutomation(definition());
		store.insertRun(run());
		store.removeAutomation("a1");
		expect(store.getAutomation("a1")).toBeUndefined();
		expect(store.getRun("r1")).toBeUndefined();
		expect(store.listRuns("a1", 10)).toEqual([]);
	});

	it("保留策略只删最旧的终态运行，未终态行不动", async () => {
		store = await AutomationStore.open({ file: join(dir, "automations.db") });
		store.saveAutomation(definition());
		for (let index = 0; index < 5; index += 1) {
			store.insertRun(
				run({
					id: `old-${index}`,
					status: "completed",
					createdAt: 1_000 + index,
					finishedAt: 1_100 + index,
				}),
			);
		}
		store.insertRun(run({ id: "pending", status: "pending", createdAt: 500 }));
		store.insertRun(run({ id: "running", status: "running", createdAt: 600 }));
		store.pruneRuns("a1", 2);
		const ids = store.listRuns("a1", 10).map((item) => item.id);
		expect(ids).toContain("old-4");
		expect(ids).toContain("old-3");
		expect(ids).toContain("pending");
		expect(ids).toContain("running");
		expect(ids).not.toContain("old-0");
	});

	it("记定时触发时在同一事务里写运行并推进 next_run_at 与 last_run_at", async () => {
		store = await AutomationStore.open({ file: join(dir, "automations.db") });
		store.saveAutomation(definition());
		store.recordScheduledTrigger("a1", run(), 90_000, 5_000);
		expect(store.getAutomation("a1")).toMatchObject({ nextRunAt: 90_000, lastRunAt: 5_000 });
		expect(store.getRun("r1")?.status).toBe("pending");

		// 错过不更新 last_run_at
		store.recordScheduledTrigger("a1", run({ id: "r2", status: "skipped_missed" }), 180_000);
		expect(store.getAutomation("a1")).toMatchObject({ nextRunAt: 180_000, lastRunAt: 5_000 });
	});
});
