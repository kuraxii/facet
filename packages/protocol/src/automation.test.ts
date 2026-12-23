// @vitest-environment node
/**
 * 自动化日程纯函数的用例。
 *
 * 全部按本机时区构造本地时刻（`new Date(y, m, d, h, min)`），不依赖运行环境所在的时区。
 */
import { describe, expect, it } from "vitest";
import {
	buildRrule,
	firstOccurrenceAtOrAfter,
	nextOccurrenceAfter,
	parseScheduleExpression,
	scheduleShape,
	validateRrule,
} from "./automation.ts";

describe("自动化日程解析", () => {
	it("RRULE 子集规范化为固定字段顺序，可省略 BYMINUTE 与对 BYDAY 重排", () => {
		expect(parseScheduleExpression("FREQ=WEEKLY;BYDAY=FR,MO;BYHOUR=9,18;BYMINUTE=30")).toEqual({
			ok: true,
			rrule: "FREQ=WEEKLY;BYDAY=MO,FR;BYHOUR=9,18;BYMINUTE=30",
		});
		expect(parseScheduleExpression("rrule:freq=daily;byhour=9")).toEqual({
			ok: true,
			rrule: "FREQ=DAILY;BYHOUR=9;BYMINUTE=0",
		});
		expect(parseScheduleExpression("FREQ=HOURLY;BYMINUTE=15")).toEqual({
			ok: true,
			rrule: "FREQ=HOURLY;BYMINUTE=15",
		});
	});

	it("cron 子集映射到 RRULE：每小时、每天、工作日、指定星期（0 与 7 都是周日）", () => {
		expect(parseScheduleExpression("30 * * * *")).toEqual({ ok: true, rrule: "FREQ=HOURLY;BYMINUTE=30" });
		expect(parseScheduleExpression("0 9 * * *")).toEqual({
			ok: true,
			rrule: "FREQ=DAILY;BYHOUR=9;BYMINUTE=0",
		});
		expect(parseScheduleExpression("15 9,18 * * *")).toEqual({
			ok: true,
			rrule: "FREQ=DAILY;BYHOUR=9,18;BYMINUTE=15",
		});
		expect(parseScheduleExpression("0 9 * * 1-5")).toEqual({
			ok: true,
			rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0",
		});
		// 0 与 7 同为周日，归一去重后只剩 SU
		expect(parseScheduleExpression("0 9 * * 0,7")).toEqual({
			ok: true,
			rrule: "FREQ=WEEKLY;BYDAY=SU;BYHOUR=9;BYMINUTE=0",
		});
	});

	it("完整 cron：范围、列表、步长、名称与日字段；无法映射 RRULE 的原样存 cron", () => {
		expect(parseScheduleExpression("*/15 * * * *")).toEqual({
			ok: true,
			rrule: "*/15 * * * *",
		});
		expect(parseScheduleExpression("0 9 1 * *")).toEqual({ ok: true, rrule: "0 9 1 * *" });
		expect(parseScheduleExpression("0 9 1 * 1")).toEqual({ ok: true, rrule: "0 9 1 * 1" });
		expect(parseScheduleExpression("0 9 * 3 *")).toEqual({ ok: true, rrule: "0 9 * 3 *" });
		expect(parseScheduleExpression("0 9 * * mon-fri")).toEqual({
			ok: true,
			rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0",
		});
		expect(parseScheduleExpression("0 9 * jan,mar *")).toEqual({ ok: true, rrule: "0 9 * JAN,MAR *" });
		expect(parseScheduleExpression("15 8-10 * * *")).toEqual({
			ok: true,
			rrule: "FREQ=DAILY;BYHOUR=8,9,10;BYMINUTE=15",
		});
		expect(parseScheduleExpression("0 */2 * * *")).toEqual({
			ok: true,
			rrule: "FREQ=DAILY;BYHOUR=0,2,4,6,8,10,12,14,16,18,20,22;BYMINUTE=0",
		});
		// 1-7 覆盖整周：等价于每天
		expect(parseScheduleExpression("0 9 * * 1-7")).toEqual({
			ok: true,
			rrule: "FREQ=DAILY;BYHOUR=9;BYMINUTE=0",
		});
		// 整周小时 + 星期限制保留为 cron
		expect(parseScheduleExpression("0 * * * 1")).toEqual({ ok: true, rrule: "0 * * * 1" });
		// N/step 是 N-max/step
		expect(parseScheduleExpression("5/20 * * * *")).toEqual({ ok: true, rrule: "5/20 * * * *" });
	});

	it("拒绝原因码覆盖空串、不支持字段、越界与无法表达的形态", () => {
		const reasonOf = (text: string): string | undefined => {
			const parsed = parseScheduleExpression(text);
			return parsed.ok ? undefined : parsed.reason;
		};
		expect(reasonOf("   ")).toBe("empty");
		expect(reasonOf("FREQ=DAILY;INTERVAL=2;BYHOUR=9")).toBe("unsupported-field");
		expect(reasonOf("FREQ=DAILY;COUNT=3;BYHOUR=9")).toBe("unsupported-field");
		expect(reasonOf("FREQ=MINUTELY;BYMINUTE=0")).toBe("bad-frequency");
		expect(reasonOf("FREQ=HOURLY;BYHOUR=9")).toBe("bad-byhour");
		expect(reasonOf("FREQ=HOURLY;BYDAY=MO")).toBe("bad-byday");
		expect(reasonOf("FREQ=DAILY")).toBe("bad-byhour");
		expect(reasonOf("FREQ=DAILY;BYHOUR=24")).toBe("bad-byhour");
		expect(reasonOf("FREQ=DAILY;BYDAY=MO;BYHOUR=9")).toBe("bad-byday");
		expect(reasonOf("FREQ=WEEKLY;BYHOUR=9")).toBe("bad-byday");
		expect(reasonOf("FREQ=WEEKLY;BYDAY=XX;BYHOUR=9")).toBe("bad-byday");
		expect(reasonOf("FREQ=DAILY;BYHOUR=9;BYMINUTE=1,2")).toBe("bad-byminute");
		expect(reasonOf("0 9 * *")).toBe("bad-cron-shape");
		expect(reasonOf("0 9 * * * *")).toBe("bad-cron-shape");
		expect(reasonOf("60 9 * * *")).toBe("bad-cron-minute");
		expect(reasonOf("*/0 * * * *")).toBe("bad-cron-minute");
		expect(reasonOf("*/61 * * * *")).toBe("bad-cron-minute");
		expect(reasonOf("0 24 * * *")).toBe("bad-cron-hour");
		expect(reasonOf("0 9 32 * *")).toBe("bad-cron-dom");
		expect(reasonOf("0 9 0 * *")).toBe("bad-cron-dom");
		expect(reasonOf("0 9 * 13 *")).toBe("bad-cron-month");
		expect(reasonOf("0 9 * * 8")).toBe("bad-cron-dow");
		expect(reasonOf("0 9 * * FOO")).toBe("bad-cron-dow");
		expect(reasonOf("0 9 * 3-1 *")).toBe("bad-cron-month");
	});

	it("preset 生成与校验", () => {
		expect(buildRrule({ kind: "hourly", minute: 5 })).toBe("FREQ=HOURLY;BYMINUTE=5");
		expect(buildRrule({ kind: "daily", hours: [18, 9], minute: 0 })).toBe(
			"FREQ=DAILY;BYHOUR=9,18;BYMINUTE=0",
		);
		expect(buildRrule({ kind: "weekly", days: [5, 1, 2, 3, 4], hours: [9], minute: 30 })).toBe(
			"FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=30",
		);
		expect(buildRrule({ kind: "hourly", minute: 60 })).toBeUndefined();
		expect(buildRrule({ kind: "daily", hours: [], minute: 0 })).toBeUndefined();
		expect(buildRrule({ kind: "weekly", days: [7], hours: [9], minute: 0 })).toBeUndefined();
		expect(validateRrule("FREQ=DAILY;BYHOUR=9;BYMINUTE=0")).toBeUndefined();
		expect(validateRrule("FREQ=DAILY;INTERVAL=2;BYHOUR=9")).toBe("unsupported-field");
	});

	it("日程形状供界面拼文案；非法表达式返回 invalid", () => {
		expect(scheduleShape("FREQ=HOURLY;BYMINUTE=5")).toEqual({ kind: "hourly", minute: 5 });
		expect(scheduleShape("FREQ=DAILY;BYHOUR=9,18;BYMINUTE=30")).toEqual({
			kind: "daily",
			hours: [9, 18],
			minute: 30,
			times: [
				{ hour: 9, minute: 30 },
				{ hour: 18, minute: 30 },
			],
		});
		expect(scheduleShape("0 9 * * 1-5")).toEqual({
			kind: "weekly",
			days: [1, 2, 3, 4, 5],
			hours: [9],
			minute: 0,
			times: [{ hour: 9, minute: 0 }],
		});
		expect(scheduleShape("FREQ=NOPE")).toEqual({ kind: "invalid" });
	});
});

describe("下一次触发时刻", () => {
	it("每小时日程：严格晚于 after，且不早于 dtstart", () => {
		const dtstart = new Date(2026, 0, 5, 10, 20, 0, 0).getTime();
		const rrule = "FREQ=HOURLY;BYMINUTE=15";
		// dtstart 早于当日 09:15 的下一档：第一次是 11:15
		expect(nextOccurrenceAfter(rrule, dtstart, dtstart)).toBe(new Date(2026, 0, 5, 11, 15, 0, 0).getTime());
		// 正好落在触发点上时取下一次
		const exact = new Date(2026, 0, 5, 11, 15, 0, 0).getTime();
		expect(nextOccurrenceAfter(rrule, dtstart, exact)).toBe(new Date(2026, 0, 5, 12, 15, 0, 0).getTime());
		// 早于 dtstart 的触发点不算
		const lateStart = new Date(2026, 0, 5, 10, 50, 0, 0).getTime();
		expect(nextOccurrenceAfter(rrule, lateStart, new Date(2026, 0, 5, 10, 0, 0, 0).getTime())).toBe(
			new Date(2026, 0, 5, 11, 15, 0, 0).getTime(),
		);
	});

	it("每天多个小时：按升序取当天更晚的一档，否则跨天", () => {
		const rrule = "FREQ=DAILY;BYHOUR=9,18;BYMINUTE=30";
		const dtstart = new Date(2026, 0, 5, 0, 0, 0, 0).getTime();
		expect(firstOccurrenceAtOrAfter(rrule, dtstart, new Date(2026, 0, 5, 9, 0, 0, 0).getTime())).toBe(
			new Date(2026, 0, 5, 9, 30, 0, 0).getTime(),
		);
		expect(nextOccurrenceAfter(rrule, dtstart, new Date(2026, 0, 5, 9, 30, 0, 0).getTime())).toBe(
			new Date(2026, 0, 5, 18, 30, 0, 0).getTime(),
		);
		expect(nextOccurrenceAfter(rrule, dtstart, new Date(2026, 0, 5, 18, 30, 0, 0).getTime())).toBe(
			new Date(2026, 0, 6, 9, 30, 0, 0).getTime(),
		);
	});

	it("工作日日程从周五跳到周一", () => {
		const rrule = "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0";
		const dtstart = new Date(2026, 0, 1, 0, 0, 0, 0).getTime();
		// 2026-01-09 是周五
		const friday = new Date(2026, 0, 9, 9, 0, 0, 0).getTime();
		expect(new Date(friday).getDay()).toBe(5);
		expect(nextOccurrenceAfter(rrule, dtstart, friday)).toBe(new Date(2026, 0, 12, 9, 0, 0, 0).getTime());
	});

	it("跨夏令时也能给出本地日历上的下一次；非法表达式返回 undefined", () => {
		const rrule = "FREQ=DAILY;BYHOUR=9;BYMINUTE=0";
		const dtstart = new Date(2026, 2, 1, 0, 0, 0, 0).getTime();
		const next = nextOccurrenceAfter(rrule, dtstart, new Date(2026, 2, 7, 10, 0, 0, 0).getTime());
		expect(next).toBe(new Date(2026, 2, 8, 9, 0, 0, 0).getTime());
		expect(nextOccurrenceAfter("FREQ=NOPE", dtstart, dtstart)).toBeUndefined();
		expect(firstOccurrenceAtOrAfter("0 9 1 * *", dtstart, dtstart)).toBe(
			new Date(2026, 2, 1, 9, 0, 0, 0).getTime(),
		);
	});
});

describe("完整 cron 的下一次触发时刻（日与星期同时受限按 OR）", () => {
	it("按月几号：0 9 1 * * 每月 1 号 9:00", () => {
		const dtstart = new Date(2026, 0, 5, 0, 0, 0, 0).getTime();
		expect(firstOccurrenceAtOrAfter("0 9 1 * *", dtstart, dtstart)).toBe(
			new Date(2026, 1, 1, 9, 0, 0, 0).getTime(),
		);
	});

	it("日与星期同时受限时按 OR：0 9 1 * 1 在每月 1 号或每个周一触发", () => {
		const dtstart = new Date(2026, 0, 1, 0, 0, 0, 0).getTime();
		// 2026-01-01 周四，但它是 1 号：命中
		expect(firstOccurrenceAtOrAfter("0 9 1 * 1", dtstart, dtstart)).toBe(
			new Date(2026, 0, 1, 9, 0, 0, 0).getTime(),
		);
		// 下一次是 2026-01-05（周一）
		expect(nextOccurrenceAfter("0 9 1 * 1", dtstart, new Date(2026, 0, 1, 9, 0, 0, 0).getTime())).toBe(
			new Date(2026, 0, 5, 9, 0, 0, 0).getTime(),
		);
		// 再下一次是 2026-01-12（周一）
		expect(nextOccurrenceAfter("0 9 1 * 1", dtstart, new Date(2026, 0, 5, 9, 0, 0, 0).getTime())).toBe(
			new Date(2026, 0, 12, 9, 0, 0, 0).getTime(),
		);
	});

	it("步长分钟 */15 按 15 分钟递进；月份限制生效", () => {
		const dtstart = new Date(2026, 0, 5, 10, 1, 0, 0).getTime();
		expect(nextOccurrenceAfter("*/15 * * * *", dtstart, dtstart)).toBe(
			new Date(2026, 0, 5, 10, 15, 0, 0).getTime(),
		);
		expect(firstOccurrenceAtOrAfter("0 9 15 3 *", dtstart, dtstart)).toBe(
			new Date(2026, 2, 15, 9, 0, 0, 0).getTime(),
		);
	});

	it("闰年 2 月 29 日能跨年找到", () => {
		const dtstart = new Date(2026, 0, 1, 0, 0, 0, 0).getTime();
		expect(firstOccurrenceAtOrAfter("0 0 29 2 *", dtstart, dtstart)).toBe(
			new Date(2028, 1, 29, 0, 0, 0, 0).getTime(),
		);
	});

	it("形状：无法归入预设的合法 cron 返回 custom", () => {
		expect(scheduleShape("0 9 1 * *")).toEqual({ kind: "custom" });
		expect(scheduleShape("0 9 * * 1-7")).toMatchObject({ kind: "daily" });
	});
});

describe("多行复合日程（任意分钟与小时组合，无笛卡尔积）", () => {
	it("工作日 09:10 与 13:30 精确触发，不产生 09:30 或 13:10", () => {
		const parsed = parseScheduleExpression("10 9 * * 1-5\n30 13 * * 1-5\n10 9 * * 1-5");
		expect(parsed).toEqual({
			ok: true,
			rrule:
				"FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=10\nFREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=13;BYMINUTE=30",
		});
		if (!parsed.ok) return;

		// 2026-01-05 是周一
		const dtstart = new Date(2026, 0, 5, 0, 0, 0, 0).getTime();
		const t1 = firstOccurrenceAtOrAfter(parsed.rrule, dtstart, dtstart);
		expect(t1).toBe(new Date(2026, 0, 5, 9, 10, 0, 0).getTime());

		const t2 = nextOccurrenceAfter(parsed.rrule, dtstart, t1 as number);
		expect(t2).toBe(new Date(2026, 0, 5, 13, 30, 0, 0).getTime());

		const t3 = nextOccurrenceAfter(parsed.rrule, dtstart, t2 as number);
		expect(t3).toBe(new Date(2026, 0, 6, 9, 10, 0, 0).getTime());

		expect(scheduleShape(parsed.rrule)).toEqual({
			kind: "weekly",
			days: [1, 2, 3, 4, 5],
			hours: [9, 13],
			minute: 10,
			times: [
				{ hour: 9, minute: 10 },
				{ hour: 13, minute: 30 },
			],
		});
	});

	it("多行复合日程里任一行非法则整条拒绝", () => {
		expect(parseScheduleExpression("10 9 * * 1-5\nnot-a-cron")).toEqual({
			ok: false,
			reason: "bad-cron-shape",
		});
	});
});
