import { describe, expect, it } from "vitest";
import {
	cronExpressionForDraft,
	cronFieldValues,
	DEFAULT_SCHEDULE_DRAFT,
	describeCronStatus,
	formatRunMoment,
	formatTimeOfDay,
	runStatusView,
	type ScheduleDraft,
	scheduleDraftExpression,
	scheduleDraftFrom,
	scheduleLabel,
	validateScheduleDraft,
} from "./automation-schedule.ts";

/** 只把键与插值拼出来的假翻译函数，用例不依赖真实文案。 */
const t = ((key: string, options?: Record<string, unknown>): string => {
	const values = Object.entries(options ?? {})
		.map(([name, value]) => `${name}=${String(value)}`)
		.join(";");
	return values.length === 0 ? key : `${key}(${values})`;
}) as Parameters<typeof scheduleLabel>[1];

describe("自动化日程草稿", () => {
	it("预设档位与 RRULE 互转", () => {
		const hourly: ScheduleDraft = { ...DEFAULT_SCHEDULE_DRAFT, mode: "hourly", minute: 5 };
		expect(scheduleDraftExpression(hourly)).toBe("FREQ=HOURLY;BYMINUTE=5");
		expect(scheduleDraftFrom("FREQ=HOURLY;BYMINUTE=5")).toMatchObject({ mode: "hourly", minute: 5 });

		const daily: ScheduleDraft = { ...DEFAULT_SCHEDULE_DRAFT, mode: "daily", hour: 18, minute: 30 };
		expect(scheduleDraftExpression(daily)).toBe("FREQ=DAILY;BYHOUR=18;BYMINUTE=30");
		expect(scheduleDraftFrom("FREQ=DAILY;BYHOUR=18;BYMINUTE=30")).toMatchObject({
			mode: "daily",
			hour: 18,
			minute: 30,
		});

		const weekdays: ScheduleDraft = { ...DEFAULT_SCHEDULE_DRAFT, mode: "weekdays", hour: 9, minute: 0 };
		expect(scheduleDraftExpression(weekdays)).toBe("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0");
		expect(scheduleDraftFrom("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0")).toMatchObject({
			mode: "weekdays",
			hour: 9,
		});

		const weekly: ScheduleDraft = {
			...DEFAULT_SCHEDULE_DRAFT,
			mode: "weekly",
			dayOfWeek: 5,
			hour: 8,
			minute: 15,
		};
		expect(scheduleDraftExpression(weekly)).toBe("FREQ=WEEKLY;BYDAY=FR;BYHOUR=8;BYMINUTE=15");
		expect(scheduleDraftFrom("FREQ=WEEKLY;BYDAY=FR;BYHOUR=8;BYMINUTE=15")).toMatchObject({
			mode: "weekly",
			dayOfWeek: 5,
		});
	});

	it("自定义 cron 的五段拆解、状态形状与切入时的 cron 初值", () => {
		expect(cronFieldValues("0 9 * * 1-5")).toEqual(["0", "9", "*", "*", "1-5"]);
		expect(cronFieldValues("")).toEqual(["...", "...", "...", "...", "..."]);
		expect(describeCronStatus("FREQ=HOURLY;BYMINUTE=5")).toEqual({ kind: "hourly", minute: 5 });
		expect(describeCronStatus("FREQ=DAILY;BYHOUR=9;BYMINUTE=0")).toEqual({
			kind: "daily",
			hour: 9,
			minute: 0,
		});
		expect(describeCronStatus("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0")).toEqual({
			kind: "weekdays",
			hour: 9,
			minute: 0,
		});
		expect(describeCronStatus("FREQ=WEEKLY;BYDAY=MO;BYHOUR=8;BYMINUTE=30")).toEqual({
			kind: "weekly",
			dayOfWeek: 1,
			hour: 8,
			minute: 30,
		});
		expect(describeCronStatus("FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=8;BYMINUTE=30")).toEqual({
			kind: "custom",
		});
		expect(cronExpressionForDraft({ ...DEFAULT_SCHEDULE_DRAFT, mode: "weekdays", hour: 9, minute: 0 })).toBe(
			"0 9 * * 1-5",
		);
		expect(cronExpressionForDraft({ ...DEFAULT_SCHEDULE_DRAFT, mode: "hourly", minute: 5 })).toBe(
			"5 * * * *",
		);
	});

	it("多时间点直接回到预设模式并支持不同分钟的精确组合；多天非工作日仍落到自定义", () => {
		expect(scheduleDraftFrom("0 9,18 * * 1-5")).toMatchObject({
			mode: "weekdays",
			times: [
				{ hour: 9, minute: 0 },
				{ hour: 18, minute: 0 },
			],
		});
		expect(scheduleDraftFrom("10 9 * * 1-5\n30 13 * * 1-5")).toMatchObject({
			mode: "weekdays",
			times: [
				{ hour: 9, minute: 10 },
				{ hour: 13, minute: 30 },
			],
		});
		expect(
			scheduleDraftExpression({
				...DEFAULT_SCHEDULE_DRAFT,
				mode: "weekdays",
				times: [
					{ hour: 9, minute: 10 },
					{ hour: 13, minute: 30 },
				],
			}),
		).toBe(
			"FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=10\nFREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=13;BYMINUTE=30",
		);
		expect(scheduleLabel("10 9 * * 1-5\n30 13 * * 1-5", t)).toBe(
			"settings.automationsPage.scheduleWeekdays(times=09:10, 13:30)",
		);
		expect(scheduleDraftFrom("FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=9;BYMINUTE=0")).toMatchObject({
			mode: "custom",
		});
		expect(
			scheduleDraftExpression({ ...DEFAULT_SCHEDULE_DRAFT, mode: "custom", custom: " 0 9 * * * " }),
		).toBe("0 9 * * *");
	});

	it("校验草稿：合法返回规范 RRULE，非法返回 ok=false", () => {
		expect(validateScheduleDraft({ ...DEFAULT_SCHEDULE_DRAFT, mode: "daily", hour: 9, minute: 0 })).toEqual({
			ok: true,
			rrule: "FREQ=DAILY;BYHOUR=9;BYMINUTE=0",
		});
		expect(
			validateScheduleDraft({ ...DEFAULT_SCHEDULE_DRAFT, mode: "custom", custom: "FREQ=DAILY;INTERVAL=2" }),
		).toEqual({ ok: false });
		expect(validateScheduleDraft({ ...DEFAULT_SCHEDULE_DRAFT, mode: "custom", custom: "  " })).toEqual({
			ok: false,
		});
	});

	it("日程文案按形状拼出本地化描述", () => {
		expect(scheduleLabel("FREQ=HOURLY;BYMINUTE=5", t)).toBe(
			"settings.automationsPage.scheduleHourly(minute=05)",
		);
		expect(scheduleLabel("FREQ=DAILY;BYHOUR=9,18;BYMINUTE=30", t)).toBe(
			"settings.automationsPage.scheduleDaily(times=09:30, 18:30)",
		);
		expect(scheduleLabel("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0", t)).toBe(
			"settings.automationsPage.scheduleWeekdays(times=09:00)",
		);
		expect(scheduleLabel("FREQ=WEEKLY;BYDAY=MO,FR;BYHOUR=9;BYMINUTE=0", t)).toBe(
			"settings.automationsPage.scheduleWeekly(days=settings.automationsPage.weekdayMon, settings.automationsPage.weekdayFri;times=09:00)",
		);
		expect(scheduleLabel("FREQ=NOPE", t)).toBe("FREQ=NOPE");
	});

	it("时刻与时间格式化", () => {
		expect(formatTimeOfDay(9, 5)).toBe("09:05");
		expect(formatRunMoment(new Date(2026, 0, 5, 9, 5, 0, 0).getTime())).toBe("01-05 09:05");
	});

	it("运行状态映射到色调与文案键", () => {
		expect(runStatusView("completed").tone).toBe("done");
		expect(runStatusView("failed").tone).toBe("failed");
		expect(runStatusView("cancelled").tone).toBe("cancelled");
		expect(runStatusView("skipped_missed").tone).toBe("skipped");
		expect(runStatusView("skipped_precheck")).toMatchObject({ tone: "skipped" });
		expect(runStatusView("running").tone).toBe("running");
		expect(runStatusView("pending").tone).toBe("pending");
	});
});
