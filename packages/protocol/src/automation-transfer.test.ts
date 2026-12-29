/**
 * 自动化导入导出的纯逻辑用例：导出剥掉运行时字段、序列化与解析往返、各类拒绝原因。
 */

import { describe, expect, it } from "vitest";
import type { AutomationDefinition } from "./automation.ts";
import {
	AUTOMATION_TRANSFER_VERSION,
	exportAutomationTransfer,
	parseAutomationTransfer,
	serializeAutomationTransfer,
} from "./automation-transfer.ts";

function definition(overrides: Partial<AutomationDefinition> = {}): AutomationDefinition {
	return {
		id: "a1",
		name: "每晚巡检",
		prompt: "检查一下",
		schedule: { rrule: "FREQ=DAILY;BYHOUR=9;BYMINUTE=0", dtstart: 1_000 },
		enabled: true,
		nextRunAt: 5_000,
		cwd: "/work/app",
		precheckCommand: "npm test",
		reuseSession: true,
		worktree: true,
		event: { kind: "file-change", path: "src" },
		agentId: "claude-code",
		model: { provider: "openai", id: "gpt-5" },
		thinkingLevel: "high",
		lastRunAt: 4_000,
		createdAt: 1_000,
		updatedAt: 2_000,
		...overrides,
	};
}

describe("自动化导出导入", () => {
	it("导出剥掉 id、起算时刻与运行时刻，保留定义字段", () => {
		const transfer = exportAutomationTransfer([definition()]);
		expect(transfer).toEqual({
			version: AUTOMATION_TRANSFER_VERSION,
			automations: [
				{
					name: "每晚巡检",
					prompt: "检查一下",
					rrule: "FREQ=DAILY;BYHOUR=9;BYMINUTE=0",
					enabled: true,
					cwd: "/work/app",
					precheckCommand: "npm test",
					reuseSession: true,
					worktree: true,
					event: { kind: "file-change", path: "src" },
					agentId: "claude-code",
					model: { provider: "openai", id: "gpt-5" },
					thinkingLevel: "high",
				},
			],
		});
		expect(transfer.automations[0]).not.toHaveProperty("id");
		expect(transfer.automations[0]).not.toHaveProperty("nextRunAt");
	});

	it("序列化再解析原样回来，cron 表达式规范化成 RRULE", () => {
		const json = serializeAutomationTransfer([definition({ precheckCommand: undefined, model: undefined })]);
		const parsed = parseAutomationTransfer(json);
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) {
			return;
		}
		expect(parsed.transfer.automations).toHaveLength(1);
		expect(parsed.transfer.automations[0]).toMatchObject({
			name: "每晚巡检",
			rrule: "FREQ=DAILY;BYHOUR=9;BYMINUTE=0",
			cwd: "/work/app",
			reuseSession: true,
			worktree: true,
			event: { kind: "file-change", path: "src" },
			agentId: "claude-code",
		});
		expect(parsed.transfer.automations[0]).not.toHaveProperty("precheckCommand");

		const cron = parseAutomationTransfer(
			JSON.stringify({
				version: 1,
				automations: [{ name: "cron", prompt: "p", rrule: "30 8 * * 1-5", enabled: true, cwd: "/work" }],
			}),
		);
		expect(cron.ok && cron.transfer.automations[0]?.rrule).toBe(
			"FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=8;BYMINUTE=30",
		);
	});

	it("空清单是合法导入", () => {
		expect(parseAutomationTransfer(JSON.stringify({ version: 1, automations: [] }))).toEqual({
			ok: true,
			transfer: { version: 1, automations: [] },
		});
	});

	it("非法 JSON、版本不对、形状不对、日程非法分别给出拒绝原因与下标", () => {
		expect(parseAutomationTransfer("{")).toEqual({ ok: false, reason: "invalid-json" });
		expect(parseAutomationTransfer(JSON.stringify({ version: 2, automations: [] }))).toEqual({
			ok: false,
			reason: "unsupported-version",
		});
		expect(parseAutomationTransfer(JSON.stringify({ version: 1, automations: "x" }))).toEqual({
			ok: false,
			reason: "invalid-shape",
		});
		expect(
			parseAutomationTransfer(
				JSON.stringify({
					version: 1,
					automations: [{ name: " ", prompt: "p", rrule: "0 9 * * *", enabled: true, cwd: "/work" }],
				}),
			),
		).toEqual({ ok: false, reason: "invalid-shape", index: 0 });
		expect(
			parseAutomationTransfer(
				JSON.stringify({
					version: 1,
					automations: [
						{ name: "ok", prompt: "p", rrule: "0 9 * * *", enabled: true, cwd: "/work" },
						{ name: "bad", prompt: "p", rrule: "FREQ=DAILY;INTERVAL=2", enabled: true, cwd: "/work" },
					],
				}),
			),
		).toEqual({ ok: false, reason: "invalid-schedule", index: 1 });
		expect(
			parseAutomationTransfer(
				JSON.stringify({
					version: 1,
					automations: [{ name: "x", prompt: "p", rrule: "0 9 * * *", enabled: "yes", cwd: "/work" }],
				}),
			),
		).toEqual({ ok: false, reason: "invalid-shape", index: 0 });
		expect(
			parseAutomationTransfer(
				JSON.stringify({
					version: 1,
					automations: [
						{
							name: "x",
							prompt: "p",
							rrule: "0 9 * * *",
							enabled: true,
							cwd: "/work",
							thinkingLevel: "extreme",
						},
					],
				}),
			),
		).toEqual({ ok: false, reason: "invalid-shape", index: 0 });
	});

	it("允许导入留空或省略 cwd（无目录任务）", () => {
		const empty = parseAutomationTransfer(
			JSON.stringify({
				version: 1,
				automations: [{ name: "a", prompt: "p", rrule: "0 9 * * *", enabled: true, cwd: "" }],
			}),
		);
		expect(empty.ok && empty.transfer.automations[0]?.cwd).toBe("");

		const omitted = parseAutomationTransfer(
			JSON.stringify({
				version: 1,
				automations: [{ name: "b", prompt: "p", rrule: "0 9 * * *", enabled: true }],
			}),
		);
		expect(omitted.ok && omitted.transfer.automations[0]?.cwd).toBe("");

		const badType = parseAutomationTransfer(
			JSON.stringify({
				version: 1,
				automations: [{ name: "c", prompt: "p", rrule: "0 9 * * *", enabled: true, cwd: 123 }],
			}),
		);
		expect(badType).toEqual({ ok: false, reason: "invalid-shape", index: 0 });
	});
});
