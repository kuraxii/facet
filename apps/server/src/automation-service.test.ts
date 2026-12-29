// @vitest-environment node
/**
 * 调度服务的用例：用假时钟与假启动器覆盖到期触发、容差窗口、单飞、并发上限、保存与删除
 * 边界、手动运行、取消、超时与启动清理。
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	AUTOMATION_MISSED_GRACE_MS,
	type AutomationDefinition,
	type AutomationRun,
	automationsChannelFor,
} from "@facet/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutomationEventProbe } from "./automation-events.ts";
import type {
	AutomationLauncher,
	AutomationLaunchInput,
	AutomationRunResult,
	RunningAutomation,
} from "./automation-launch.ts";
import { AutomationService, AutomationServiceError, type PrecheckRunner } from "./automation-service.ts";
import { AutomationStore } from "./automation-store.ts";
import { AutomationsChannel } from "./automations-channel.ts";

interface FakeLaunch {
	readonly input: AutomationLaunchInput;
	abortCalls: number;
	finish(result: AutomationRunResult): void;
}

class FakeLauncher implements AutomationLauncher {
	readonly launches: FakeLaunch[] = [];

	async launch(input: AutomationLaunchInput): Promise<RunningAutomation> {
		let resolveDone!: (result: AutomationRunResult) => void;
		const done = new Promise<AutomationRunResult>((resolve) => {
			resolveDone = resolve;
		});
		const record: FakeLaunch = { input, abortCalls: 0, finish: (result) => resolveDone(result) };
		this.launches.push(record);
		return {
			sessionFile: `/sessions/${input.run.id}.jsonl`,
			done,
			abort: async () => {
				record.abortCalls += 1;
				resolveDone({ status: "cancelled" });
			},
		};
	}
}

function flush(): Promise<void> {
	return new Promise((resolve) => setImmediate(resolve));
}

/** 2026-01-05 10:30（本机时区）——固定起点，具体时区不影响断言。 */
const START = new Date(2026, 0, 5, 10, 30, 0, 0).getTime();

let dir = "";
let store: AutomationStore | undefined;
let service: AutomationService | undefined;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "facet-automation-service-"));
});

afterEach(async () => {
	service?.stop();
	await flush();
	service = undefined;
	store?.close();
	store = undefined;
	await rm(dir, { recursive: true, force: true });
});

interface Harness {
	readonly service: AutomationService;
	readonly store: AutomationStore;
	readonly launcher: FakeLauncher;
	setNow(value: number): void;
	now(): number;
}

async function createHarness(
	options: {
		graceMs?: number;
		maxConcurrent?: number;
		runTimeoutMs?: number;
		precheck?: PrecheckRunner;
		eventProbe?: AutomationEventProbe;
		deleteAutomationSessions?: (automationId: string) => void | Promise<void>;
	} = {},
): Promise<Harness> {
	let now = START;
	const opened = await AutomationStore.open({ file: join(dir, "automations.db") });
	store = opened;
	const launcher = new FakeLauncher();
	const channel = new AutomationsChannel(100);
	const created = new AutomationService({
		store: opened,
		launcher,
		channel,
		channelUri: automationsChannelFor("host-1"),
		now: () => now,
		tickMs: 60_000_000,
		graceMs: options.graceMs ?? AUTOMATION_MISSED_GRACE_MS,
		maxConcurrent: options.maxConcurrent ?? 4,
		runTimeoutMs: options.runTimeoutMs ?? 60_000,
		...(options.precheck === undefined ? {} : { precheck: options.precheck }),
		...(options.eventProbe === undefined ? {} : { eventProbe: options.eventProbe }),
		...(options.deleteAutomationSessions === undefined
			? {}
			: { deleteAutomationSessions: options.deleteAutomationSessions }),
	});
	service = created;
	return {
		service: created,
		store: opened,
		launcher,
		setNow: (value) => {
			now = value;
		},
		now: () => now,
	};
}

function hourly(overrides: Partial<AutomationDefinition> = {}): AutomationDefinition {
	return {
		id: "a1",
		name: "Hourly",
		prompt: "Check things",
		schedule: { rrule: "FREQ=HOURLY;BYMINUTE=0", dtstart: new Date(2026, 0, 5, 0, 0, 0, 0).getTime() },
		enabled: true,
		nextRunAt: START,
		cwd: "/work",
		createdAt: START - 1_000,
		updatedAt: START - 1_000,
		...overrides,
	};
}

describe("AutomationService 调度", () => {
	it("到期触发：落运行、推进日程、启动后转 running，结束时落终态", async () => {
		const harness = await createHarness();
		const automation = hourly();
		harness.store.saveAutomation(automation);
		await harness.service.runTick();
		await flush();

		expect(harness.launcher.launches).toHaveLength(1);
		const runs = harness.store.listRuns("a1", 10);
		expect(runs).toHaveLength(1);
		expect(runs[0]).toMatchObject({ trigger: "scheduled", status: "running", scheduledFor: START });
		expect(runs[0]?.sessionFile).toBe(`/sessions/${runs[0]?.id}.jsonl`);
		expect(harness.store.getAutomation("a1")?.nextRunAt).toBe(new Date(2026, 0, 5, 11, 0, 0, 0).getTime());

		harness.launcher.launches[0]?.finish({ status: "completed", output: "all good" });
		await flush();
		const done = harness.store.getRun(runs[0]?.id ?? "");
		expect(done).toMatchObject({ status: "completed", output: "all good" });
		expect(done?.finishedAt).toBe(START);
	});

	it("容差窗口内照常执行，超过后记一条 skipped_missed 且 scheduledFor 取最近一次错过", async () => {
		const harness = await createHarness();
		// 09:00 起连续错过 09:00 与 10:00，10:30 时已超容差
		harness.store.saveAutomation(hourly({ nextRunAt: new Date(2026, 0, 5, 9, 0, 0, 0).getTime() }));
		await harness.service.runTick();
		await flush();
		expect(harness.launcher.launches).toEqual([]);
		const runs = harness.store.listRuns("a1", 10);
		expect(runs).toHaveLength(1);
		expect(runs[0]).toMatchObject({
			status: "skipped_missed",
			scheduledFor: new Date(2026, 0, 5, 10, 0, 0, 0).getTime(),
		});
		expect(harness.store.getAutomation("a1")?.nextRunAt).toBe(new Date(2026, 0, 5, 11, 0, 0, 0).getTime());
	});

	it("容差窗口内（120s 内）的迟到仍会执行", async () => {
		const harness = await createHarness();
		const late = START - 60_000;
		harness.store.saveAutomation(hourly({ nextRunAt: late }));
		await harness.service.runTick();
		await flush();
		expect(harness.launcher.launches).toHaveLength(1);
		expect(harness.store.listRuns("a1", 10)[0]).toMatchObject({ status: "running", scheduledFor: late });
	});

	it("单飞：同一任务有未终态运行时不重复触发，结束后下一轮才再触发", async () => {
		const harness = await createHarness();
		harness.store.saveAutomation(hourly());
		await harness.service.runTick();
		await flush();
		expect(harness.launcher.launches).toHaveLength(1);

		// 到下一个整点，但上一轮还没结束
		harness.setNow(new Date(2026, 0, 5, 11, 0, 0, 0).getTime());
		await harness.service.runTick();
		await flush();
		expect(harness.launcher.launches).toHaveLength(1);
		expect(harness.store.listRuns("a1", 10)).toHaveLength(1);

		harness.launcher.launches[0]?.finish({ status: "completed" });
		await flush();
		await harness.service.runTick();
		await flush();
		expect(harness.launcher.launches).toHaveLength(2);
	});

	it("全局并发上限 4：第五个到期任务本轮不落运行、不推进日程，腾出槽位后再跑", async () => {
		const harness = await createHarness({ maxConcurrent: 4 });
		for (let index = 0; index < 5; index += 1) {
			harness.store.saveAutomation(hourly({ id: `a${index}`, name: `Task ${index}` }));
		}
		await harness.service.runTick();
		await flush();
		expect(harness.launcher.launches).toHaveLength(4);
		const pendingFifth = harness.store.listRuns("a4", 10);
		expect(pendingFifth).toEqual([]);
		expect(harness.store.getAutomation("a4")?.nextRunAt).toBe(START);

		harness.launcher.launches[0]?.finish({ status: "completed" });
		await flush();
		await harness.service.runTick();
		await flush();
		expect(harness.launcher.launches).toHaveLength(5);
		expect(harness.store.listRuns("a4", 10)[0]).toMatchObject({ status: "running" });
	});
});

describe("AutomationService 保存与运行控制", () => {
	it("新建时 dtstart 取保存时刻并算出 nextRunAt；改非日程字段不重算，改日程或停用转启用才重算", async () => {
		const harness = await createHarness();
		const created = harness.service.save({
			name: "Daily",
			prompt: "Check",
			rrule: "FREQ=DAILY;BYHOUR=9;BYMINUTE=0",
			dtstart: 1,
			enabled: true,
			cwd: "/work",
		});
		expect(created.schedule.dtstart).toBe(START);
		expect(created.nextRunAt).toBe(new Date(2026, 0, 6, 9, 0, 0, 0).getTime());

		// 只改名字：nextRunAt 不动
		const renamed = harness.service.save({
			id: created.id,
			name: "Renamed",
			prompt: "Check",
			rrule: created.schedule.rrule,
			dtstart: created.schedule.dtstart,
			enabled: true,
			cwd: "/work",
		});
		expect(renamed.nextRunAt).toBe(created.nextRunAt);
		expect(renamed.createdAt).toBe(created.createdAt);

		// 改日程：从 now 重算
		const rescheduled = harness.service.save({
			id: created.id,
			name: "Renamed",
			prompt: "Check",
			rrule: "FREQ=DAILY;BYHOUR=12;BYMINUTE=0",
			dtstart: created.schedule.dtstart,
			enabled: true,
			cwd: "/work",
		});
		expect(rescheduled.nextRunAt).toBe(new Date(2026, 0, 5, 12, 0, 0, 0).getTime());

		// 停用后重新启用：从 now 重算而不是留着停用期间的时刻
		const disabled = harness.service.save({
			id: created.id,
			name: "Renamed",
			prompt: "Check",
			rrule: rescheduled.schedule.rrule,
			dtstart: rescheduled.schedule.dtstart,
			enabled: false,
			cwd: "/work",
		});
		expect(disabled.nextRunAt).toBe(rescheduled.nextRunAt);
		harness.setNow(new Date(2026, 0, 5, 13, 30, 0, 0).getTime());
		const enabled = harness.service.save({
			id: created.id,
			name: "Renamed",
			prompt: "Check",
			rrule: disabled.schedule.rrule,
			dtstart: disabled.schedule.dtstart,
			enabled: true,
			cwd: "/work",
		});
		expect(enabled.nextRunAt).toBe(new Date(2026, 0, 6, 12, 0, 0, 0).getTime());
	});

	it("非法日程与空字段被拒绝", async () => {
		const harness = await createHarness();
		expect(() =>
			harness.service.save({
				name: "x",
				prompt: "y",
				rrule: "FREQ=DAILY;INTERVAL=2;BYHOUR=9",
				dtstart: 0,
				enabled: true,
				cwd: "/work",
			}),
		).toThrow(AutomationServiceError);
		expect(() =>
			harness.service.save({
				name: " ",
				prompt: "y",
				rrule: "FREQ=HOURLY;BYMINUTE=0",
				dtstart: 0,
				enabled: true,
				cwd: "/work",
			}),
		).toThrow(AutomationServiceError);
	});

	it("手动运行：trigger 为 manual、scheduledFor 取发起时刻、不改 nextRunAt、更新 lastRunAt，受单飞约束", async () => {
		const harness = await createHarness();
		const automation = hourly({ nextRunAt: new Date(2026, 0, 5, 11, 0, 0, 0).getTime() });
		harness.store.saveAutomation(automation);
		const run = harness.service.runNow("a1");
		await flush();
		expect(run).toMatchObject({ trigger: "manual", scheduledFor: START, status: "pending" });
		expect(harness.store.getRun(run.id)?.status).toBe("running");
		expect(harness.store.getAutomation("a1")).toMatchObject({
			nextRunAt: automation.nextRunAt,
			lastRunAt: START,
		});
		expect(() => harness.service.runNow("a1")).toThrow(/already has a run in progress/);
	});

	it("取消运行会中止回合并落 cancelled；终态运行再取消返回 false", async () => {
		const harness = await createHarness();
		harness.store.saveAutomation(hourly());
		const run = harness.service.runNow("a1");
		await flush();
		expect(harness.service.cancelRun(run.id)).toBe(true);
		await flush();
		expect(harness.launcher.launches[0]?.abortCalls).toBe(1);
		expect(harness.store.getRun(run.id)?.status).toBe("cancelled");
		expect(harness.service.cancelRun(run.id)).toBe(false);
	});

	it("超时：中止回合并记 failed（Run timed out）", async () => {
		const harness = await createHarness({ runTimeoutMs: 20 });
		harness.store.saveAutomation(hourly());
		const run = harness.service.runNow("a1");
		await flush();
		await new Promise((resolve) => setTimeout(resolve, 60));
		await flush();
		expect(harness.launcher.launches[0]?.abortCalls).toBe(1);
		expect(harness.store.getRun(run.id)).toMatchObject({ status: "failed", error: "Run timed out" });
	});

	it("删除任务：先中止在飞运行，再删库级联删历史，迟到回调不再复活记录", async () => {
		const harness = await createHarness();
		harness.store.saveAutomation(hourly());
		const run = harness.service.runNow("a1");
		await flush();
		const launch = harness.launcher.launches[0];
		await harness.service.remove("a1");
		await flush();
		expect(launch?.abortCalls).toBe(1);
		expect(harness.store.getAutomation("a1")).toBeUndefined();
		expect(harness.store.listRuns("a1", 10)).toEqual([]);
		launch?.finish({ status: "completed" });
		await flush();
		expect(harness.store.getRun(run.id)).toBeUndefined();
	});

	it("删除任务时把任务标识交给会话删除回调", async () => {
		const deleted: string[] = [];
		const harness = await createHarness({
			deleteAutomationSessions: async (automationId) => {
				deleted.push(automationId);
			},
		});
		harness.store.saveAutomation(hourly());
		await harness.service.remove("a1");
		expect(deleted).toEqual(["a1"]);
	});

	it("前置命令退出码非 0 时记 skipped_precheck，不建会话，错误带上退出码与输出尾部", async () => {
		const calls: { command: string; cwd: string }[] = [];
		const harness = await createHarness({
			precheck: async (command, cwd) => {
				calls.push({ command, cwd });
				return { exitCode: 2, output: "tests failed\n", timedOut: false };
			},
		});
		const saved = harness.service.save({
			name: "Guarded",
			prompt: "Check",
			rrule: "FREQ=HOURLY;BYMINUTE=0",
			dtstart: START,
			enabled: true,
			cwd: "/work",
			precheckCommand: "  npm test  ",
		});
		expect(saved.precheckCommand).toBe("npm test");
		const run = harness.service.runNow(saved.id);
		await flush();
		expect(calls).toEqual([{ command: "npm test", cwd: "/work" }]);
		expect(harness.launcher.launches).toEqual([]);
		expect(harness.store.getRun(run.id)).toMatchObject({
			status: "skipped_precheck",
			error: "Precheck exited with code 2: tests failed",
		});
		expect(harness.store.getRun(run.id)?.finishedAt).toBe(START);
	});

	it("前置命令通过后照常建会话并转 running", async () => {
		const harness = await createHarness({
			precheck: async () => ({ exitCode: 0, output: "ok", timedOut: false }),
		});
		const saved = harness.service.save({
			name: "Guarded",
			prompt: "Check",
			rrule: "FREQ=HOURLY;BYMINUTE=0",
			dtstart: START,
			enabled: true,
			cwd: "/work",
			precheckCommand: "npm test",
		});
		const run = harness.service.runNow(saved.id);
		await flush();
		expect(harness.launcher.launches).toHaveLength(1);
		expect(harness.store.getRun(run.id)?.status).toBe("running");
	});

	it("前置命令超时记 skipped_precheck", async () => {
		const harness = await createHarness({
			precheck: async () => ({ exitCode: null, output: "", timedOut: true }),
		});
		harness.store.saveAutomation(hourly({ precheckCommand: "sleep 999" }));
		const run = harness.service.runNow("a1");
		await flush();
		expect(harness.launcher.launches).toEqual([]);
		expect(harness.store.getRun(run.id)).toMatchObject({
			status: "skipped_precheck",
			error: "Precheck timed out",
		});
	});

	it("校验执行器抛错记 failed", async () => {
		const harness = await createHarness({
			precheck: async () => {
				throw new Error("spawn ENOENT");
			},
		});
		harness.store.saveAutomation(hourly({ precheckCommand: "missing" }));
		const run = harness.service.runNow("a1");
		await flush();
		expect(harness.store.getRun(run.id)).toMatchObject({ status: "failed", error: "spawn ENOENT" });
	});

	it("校验期间取消记 cancelled，不建会话", async () => {
		let finishPrecheck!: (outcome: { exitCode: number | null; output: string; timedOut: boolean }) => void;
		const harness = await createHarness({
			precheck: () =>
				new Promise((resolve) => {
					finishPrecheck = resolve;
				}),
		});
		harness.store.saveAutomation(hourly({ precheckCommand: "slow" }));
		const run = harness.service.runNow("a1");
		await flush();
		expect(harness.service.cancelRun(run.id)).toBe(true);
		finishPrecheck({ exitCode: 0, output: "", timedOut: false });
		await flush();
		expect(harness.launcher.launches).toEqual([]);
		expect(harness.store.getRun(run.id)).toMatchObject({ status: "cancelled" });
	});

	it("复用会话：保存复用开关，运行时把上次运行留下的会话文件交给启动器", async () => {
		const harness = await createHarness();
		const saved = harness.service.save({
			name: "Reuse",
			prompt: "Check",
			rrule: "FREQ=HOURLY;BYMINUTE=0",
			dtstart: START,
			enabled: true,
			cwd: "/work",
			reuseSession: true,
		});
		expect(saved.reuseSession).toBe(true);
		const first = harness.service.runNow(saved.id);
		await flush();
		expect(harness.launcher.launches[0]?.input.previousSessionFile).toBeUndefined();
		harness.launcher.launches[0]?.finish({ status: "completed" });
		await flush();
		expect(harness.store.getRun(first.id)?.sessionFile).toBe(`/sessions/${first.id}.jsonl`);

		harness.service.runNow(saved.id);
		await flush();
		expect(harness.launcher.launches[1]?.input.previousSessionFile).toBe(`/sessions/${first.id}.jsonl`);
	});

	it("允许保存无目录任务（cwd 为空串）", async () => {
		const harness = await createHarness();
		const saved = harness.service.save({
			name: "NoDir",
			prompt: "Check news",
			rrule: "FREQ=HOURLY;BYMINUTE=0",
			dtstart: START,
			enabled: true,
			cwd: "   ",
		});
		expect(saved.cwd).toBe("");
		expect(harness.store.getAutomation(saved.id)?.cwd).toBe("");
	});

	it("并发上限可配置：保存立即生效并写库，范围外或非整数被拒绝", async () => {
		const harness = await createHarness();
		expect(harness.service.getSettings()).toEqual({ maxConcurrent: 4 });
		expect(harness.service.saveSettings({ maxConcurrent: 2 })).toEqual({ maxConcurrent: 2 });
		expect(harness.store.readMaxConcurrent()).toBe(2);
		expect(() => harness.service.saveSettings({ maxConcurrent: 0 })).toThrow(AutomationServiceError);
		expect(() => harness.service.saveSettings({ maxConcurrent: 17 })).toThrow(AutomationServiceError);
		expect(() => harness.service.saveSettings({ maxConcurrent: 1.5 })).toThrow(AutomationServiceError);
		expect(harness.service.getSettings()).toEqual({ maxConcurrent: 2 });

		for (let index = 0; index < 3; index += 1) {
			harness.store.saveAutomation(hourly({ id: `c${index}`, name: `Task ${index}` }));
		}
		await harness.service.runTick();
		await flush();
		expect(harness.launcher.launches).toHaveLength(2);
	});

	it("导出全部任务为 JSON，导入按新建各自落库并重算日程", async () => {
		const harness = await createHarness();
		harness.service.save({
			name: "Guarded",
			prompt: "Check",
			rrule: "FREQ=DAILY;BYHOUR=9;BYMINUTE=0",
			dtstart: START,
			enabled: true,
			cwd: "/work",
			precheckCommand: "npm test",
			reuseSession: true,
			worktree: true,
		});
		const json = harness.service.exportAutomations();
		expect(json).not.toContain('"id"');
		const originalId = harness.store.listAutomations()[0]?.id ?? "";
		harness.store.removeAutomation(originalId);

		const parsed = JSON.parse(json) as { automations: unknown[] };
		expect(parsed.automations).toHaveLength(1);
		harness.setNow(new Date(2026, 0, 5, 12, 0, 0, 0).getTime());
		const imported = harness.service.importAutomations([
			{
				name: "Guarded",
				prompt: "Check",
				rrule: "FREQ=DAILY;BYHOUR=9;BYMINUTE=0",
				dtstart: 0,
				enabled: true,
				cwd: "/work",
				precheckCommand: "npm test",
				reuseSession: true,
				worktree: true,
			},
		]);
		expect(imported).toHaveLength(1);
		expect(imported[0]?.id).not.toBe(originalId);
		expect(imported[0]).toMatchObject({
			name: "Guarded",
			precheckCommand: "npm test",
			reuseSession: true,
			worktree: true,
			nextRunAt: new Date(2026, 0, 6, 9, 0, 0, 0).getTime(),
		});
		expect(harness.store.listAutomations()).toHaveLength(1);
	});

	it("本地事件：首轮立基线不触发，变化后触发一条 event 运行且不动日程，在跑时事件丢掉", async () => {
		let currentKey = "k1";
		const observe = vi.fn(async (_automation: unknown, previousKey: string | undefined) => ({
			key: currentKey,
			trigger: previousKey !== undefined && previousKey !== currentKey,
		}));
		const harness = await createHarness({ eventProbe: { observe } });
		const automation = hourly({
			nextRunAt: START + 3_600_000,
			event: { kind: "git-commit" },
		});
		harness.store.saveAutomation(automation);
		harness.store.saveAutomation(
			hourly({ id: "disabled", name: "Disabled", enabled: false, event: { kind: "file-change" } }),
		);
		await harness.service.pollEvents();
		await flush();
		expect(harness.launcher.launches).toEqual([]);
		expect(observe).toHaveBeenCalledTimes(1);

		currentKey = "k2";
		await harness.service.pollEvents();
		await flush();
		expect(harness.launcher.launches).toHaveLength(1);
		const runs = harness.store.listRuns("a1", 10);
		expect(runs).toHaveLength(1);
		expect(runs[0]).toMatchObject({ trigger: "event", scheduledFor: START, status: "running" });
		expect(harness.store.getAutomation("a1")?.nextRunAt).toBe(automation.nextRunAt);

		// 同任务还在跑时又来一次事件：不排队、不记运行
		currentKey = "k3";
		await harness.service.pollEvents();
		await flush();
		expect(harness.launcher.launches).toHaveLength(1);
		expect(harness.store.listRuns("a1", 10)).toHaveLength(1);

		harness.launcher.launches[0]?.finish({ status: "completed" });
		await flush();
		await harness.service.pollEvents();
		await flush();
		expect(harness.launcher.launches).toHaveLength(1);
	});

	it("事件命令为空时保存被拒绝；保存落事件触发源", async () => {
		const harness = await createHarness();
		expect(() =>
			harness.service.save({
				name: "Bad",
				prompt: "Check",
				rrule: "FREQ=HOURLY;BYMINUTE=0",
				dtstart: START,
				enabled: true,
				cwd: "/work",
				event: { kind: "command-failed", command: "  " },
			}),
		).toThrow(AutomationServiceError);
		const saved = harness.service.save({
			name: "Hooked",
			prompt: "Check",
			rrule: "FREQ=HOURLY;BYMINUTE=0",
			dtstart: START,
			enabled: true,
			cwd: "/work",
			event: { kind: "file-change", path: "  " },
		});
		expect(saved.event).toEqual({ kind: "file-change" });
	});

	it("代理后端：Pi 不落字段，其它 Agent 原样保存", async () => {
		const harness = await createHarness();
		const pi = harness.service.save({
			name: "Pi",
			prompt: "Check",
			rrule: "FREQ=HOURLY;BYMINUTE=0",
			dtstart: START,
			enabled: true,
			cwd: "/work",
			agentId: " pi ",
		});
		expect(pi.agentId).toBeUndefined();
		const acp = harness.service.save({
			name: "ACP",
			prompt: "Check",
			rrule: "FREQ=HOURLY;BYMINUTE=0",
			dtstart: START,
			enabled: true,
			cwd: "/work",
			agentId: " claude-code ",
		});
		expect(acp.agentId).toBe("claude-code");
	});

	it("保存时前置命令为空白字符串按未填处理，不落字段", async () => {
		const harness = await createHarness();
		const saved = harness.service.save({
			name: "Plain",
			prompt: "Check",
			rrule: "FREQ=HOURLY;BYMINUTE=0",
			dtstart: START,
			enabled: true,
			cwd: "/work",
			precheckCommand: "   ",
		});
		expect(saved.precheckCommand).toBeUndefined();
	});

	it("启动清理：库内残留的 pending 与 running 被改成 failed", async () => {
		const harness = await createHarness();
		harness.store.saveAutomation(hourly({ nextRunAt: START + 3_600_000 }));
		const pending: AutomationRun = {
			id: "left-pending",
			automationId: "a1",
			trigger: "scheduled",
			status: "pending",
			scheduledFor: START - 3_600_000,
			createdAt: START - 3_600_000,
		};
		const running: AutomationRun = {
			id: "left-running",
			automationId: "a1",
			trigger: "scheduled",
			status: "running",
			scheduledFor: START - 3_600_000,
			createdAt: START - 3_600_000,
		};
		harness.store.insertRun(pending);
		harness.store.insertRun(running);
		harness.service.start();
		await flush();
		harness.service.stop();
		expect(harness.store.getRun("left-pending")).toMatchObject({
			status: "failed",
			error: "Interrupted by host restart",
		});
		expect(harness.store.getRun("left-running")?.status).toBe("failed");
	});
});
