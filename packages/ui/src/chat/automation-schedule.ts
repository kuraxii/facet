/**
 * 自动化日程在界面上的纯逻辑：编辑草稿与表达式互转、日程文案、时间显示与运行状态映射。
 *
 * 不依赖 React 或 DOM；组件只做状态编排与渲染。
 */
import type { TranslationKey } from "@facet/i18n";
import {
	type AutomationRunStatus,
	type AutomationScheduleShape,
	buildRrule,
	parseScheduleExpression,
	type ScheduleTime,
	scheduleShape,
} from "@facet/protocol";

/** 翻译函数的形状；只用到键与插值，测试可传自己的实现。 */
export type AutomationTranslate = (key: TranslationKey, options?: Record<string, unknown>) => string;

/** 编辑器里日程的下拉档位。 */
export type ScheduleMode = "hourly" | "daily" | "weekdays" | "weekly" | "custom";

/** 编辑器里的日程草稿。 */
export interface ScheduleDraft {
	/** 预设档位或自定义表达式 */
	readonly mode: ScheduleMode;
	/** 分钟（0-59）；预设多时间点时同步为首项分钟 */
	readonly minute: number;
	/** 小时（0-23）；预设多时间点时同步为首项小时 */
	readonly hour: number;
	/** 每日 / 工作日 / 每周模式下的多个时间点；缺省时退回单点 `{ hour, minute }` */
	readonly times?: readonly ScheduleTime[];
	/** 星期几（0 为周日，1 为周一） */
	readonly dayOfWeek: number;
	/** 自定义 cron / RRULE 文本（支持多行复合日程） */
	readonly custom: string;
}

/** 取出草稿中的有效时间点列表，至少保留一项。 */
export function draftTimesOf(draft: ScheduleDraft): readonly ScheduleTime[] {
	if (draft.times !== undefined && draft.times.length > 0) {
		return draft.times;
	}
	return [{ hour: draft.hour, minute: draft.minute }];
}

/** 新建自动化时的默认日程：每天 09:00。 */
export const DEFAULT_SCHEDULE_DRAFT: ScheduleDraft = {
	mode: "daily",
	minute: 0,
	hour: 9,
	dayOfWeek: 1,
	custom: "",
};

/** 两段式数字格式。 */
function pad2(value: number): string {
	return String(value).padStart(2, "0");
}

/** 把小时与分钟拼成 `HH:mm`。 */
export function formatTimeOfDay(hour: number, minute: number): string {
	return `${pad2(hour)}:${pad2(minute)}`;
}

/** 把时刻（epoch ms）按本机时区显示为 `MM-DD HH:mm`。 */
export function formatRunMoment(at: number): string {
	const date = new Date(at);
	return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** 不带前导零的 `H:mm`，日程状态文案用（对齐 Orca 的 9:00 写法）。 */
export function formatLooseTime(hour: number, minute: number): string {
	return `${hour}:${pad2(minute)}`;
}

/** 自定义 cron 输入拆成的五个字段值；缺的位显示 `...`。 */
export function cronFieldValues(text: string): string[] {
	const tokens = text.trim().length === 0 ? [] : text.trim().split(/\s+/);
	return Array.from({ length: 5 }, (_, index) => tokens[index] ?? "...");
}

/** 自定义 cron 的合法描述形状。 */
export type CronStatusDescriptor =
	| { kind: "hourly"; minute: number }
	| { kind: "daily"; hour: number; minute: number }
	| { kind: "weekdays"; hour: number; minute: number }
	| { kind: "weekly"; dayOfWeek: number; hour: number; minute: number }
	| { kind: "custom" };

/** 把规范化后的日程归成自定义 cron 状态行要的形状；认不出的合法日程算 custom。 */
export function describeCronStatus(rrule: string): CronStatusDescriptor {
	const shape = scheduleShape(rrule);
	if (shape.kind === "hourly") {
		return { kind: "hourly", minute: shape.minute };
	}
	if (shape.kind === "daily" && shape.hours.length === 1) {
		return { kind: "daily", hour: shape.hours[0] ?? 9, minute: shape.minute };
	}
	if (shape.kind === "weekly" && shape.hours.length === 1) {
		const hour = shape.hours[0] ?? 9;
		if (isWeekdaySet(shape.days)) {
			return { kind: "weekdays", hour, minute: shape.minute };
		}
		if (shape.days.length === 1) {
			return { kind: "weekly", dayOfWeek: shape.days[0] ?? 1, hour, minute: shape.minute };
		}
	}
	return { kind: "custom" };
}

/** 判断星期集合是不是周一到周五。 */
function isWeekdaySet(days: readonly number[]): boolean {
	return days.length === 5 && [1, 2, 3, 4, 5].every((day) => days.includes(day));
}

/** 从 RRULE 反推编辑器草稿；认不出的形态落到自定义并保留原表达式。 */
export function scheduleDraftFrom(rrule: string): ScheduleDraft {
	const shape = scheduleShape(rrule);
	if (shape.kind === "hourly") {
		return { ...DEFAULT_SCHEDULE_DRAFT, mode: "hourly", minute: shape.minute };
	}
	if (shape.kind === "daily" && shape.times.length > 0) {
		const first = shape.times[0] ?? { hour: 9, minute: 0 };
		return {
			...DEFAULT_SCHEDULE_DRAFT,
			mode: "daily",
			hour: first.hour,
			minute: first.minute,
			times: shape.times,
		};
	}
	if (shape.kind === "weekly" && shape.times.length > 0) {
		const first = shape.times[0] ?? { hour: 9, minute: 0 };
		if (isWeekdaySet(shape.days)) {
			return {
				...DEFAULT_SCHEDULE_DRAFT,
				mode: "weekdays",
				hour: first.hour,
				minute: first.minute,
				times: shape.times,
			};
		}
		if (shape.days.length === 1) {
			return {
				...DEFAULT_SCHEDULE_DRAFT,
				mode: "weekly",
				hour: first.hour,
				minute: first.minute,
				times: shape.times,
				dayOfWeek: shape.days[0] ?? 1,
			};
		}
	}
	return { ...DEFAULT_SCHEDULE_DRAFT, mode: "custom", custom: rrule };
}

/** 从当前预设档位推一条或多条五字段 cron，切到「自定义 cron」时作初值。 */
export function cronExpressionForDraft(draft: ScheduleDraft): string {
	const times = draftTimesOf(draft);
	switch (draft.mode) {
		case "hourly":
			return `${draft.minute} * * * *`;
		case "daily":
			return times.map((item) => `${item.minute} ${item.hour} * * *`).join("\n");
		case "weekdays":
			return times.map((item) => `${item.minute} ${item.hour} * * 1-5`).join("\n");
		case "weekly":
			return times.map((item) => `${item.minute} ${item.hour} * * ${draft.dayOfWeek}`).join("\n");
		case "custom":
			return draft.custom;
	}
}

/** 按分钟分组生成规范化 RRULE 行（同分钟多小时合并，不同分钟独立成行，避免笛卡尔积）。 */
function buildGroupedRrules(
	kind: "daily" | "weekly",
	times: readonly ScheduleTime[],
	days?: readonly number[],
): string {
	const byMinute = new Map<number, number[]>();
	for (const item of times) {
		const bucket = byMinute.get(item.minute) ?? [];
		bucket.push(item.hour);
		byMinute.set(item.minute, bucket);
	}
	const lines: string[] = [];
	for (const [minute, hours] of byMinute.entries()) {
		const expr =
			kind === "daily"
				? buildRrule({ kind: "daily", hours, minute })
				: buildRrule({ kind: "weekly", days: days ?? [], hours, minute });
		if (expr !== undefined) {
			lines.push(expr);
		}
	}
	return lines.join("\n");
}

/** 把编辑器草稿写成表达式；预设档位由 `buildRrule` 生成规范化 RRULE（多分钟时输出多行复合日程）。 */
export function scheduleDraftExpression(draft: ScheduleDraft): string {
	const times = draftTimesOf(draft);
	switch (draft.mode) {
		case "hourly":
			return buildRrule({ kind: "hourly", minute: draft.minute }) ?? "";
		case "daily":
			return buildGroupedRrules("daily", times);
		case "weekdays":
			return buildGroupedRrules("weekly", times, [1, 2, 3, 4, 5]);
		case "weekly":
			return buildGroupedRrules("weekly", times, [draft.dayOfWeek]);
		case "custom":
			return draft.custom.trim();
	}
}

/** 校验日程草稿：表达式合法且能规范化时返回规范 RRULE。 */
export function validateScheduleDraft(draft: ScheduleDraft): { ok: true; rrule: string } | { ok: false } {
	const parsed = parseScheduleExpression(scheduleDraftExpression(draft));
	return parsed.ok ? { ok: true, rrule: parsed.rrule } : { ok: false };
}

/** 星期名称的文案键，下标 0 为周日。 */
const WEEKDAY_KEYS: readonly TranslationKey[] = [
	"settings.automationsPage.weekdaySun",
	"settings.automationsPage.weekdayMon",
	"settings.automationsPage.weekdayTue",
	"settings.automationsPage.weekdayWed",
	"settings.automationsPage.weekdayThu",
	"settings.automationsPage.weekdayFri",
	"settings.automationsPage.weekdaySat",
];

/** 把日程形状拼成一句本地化描述；认不出的形态直接回原表达式。 */
export function scheduleLabel(rrule: string, t: AutomationTranslate): string {
	const shape = scheduleShape(rrule);
	return describeShape(shape, rrule, t);
}

function describeShape(shape: AutomationScheduleShape, rrule: string, t: AutomationTranslate): string {
	if (shape.kind === "hourly") {
		return t("settings.automationsPage.scheduleHourly", { minute: pad2(shape.minute) });
	}
	if (shape.kind === "daily") {
		const times = shape.times.map((item) => formatTimeOfDay(item.hour, item.minute)).join(", ");
		return t("settings.automationsPage.scheduleDaily", { times });
	}
	if (shape.kind === "weekly") {
		const times = shape.times.map((item) => formatTimeOfDay(item.hour, item.minute)).join(", ");
		if (isWeekdaySet(shape.days)) {
			return t("settings.automationsPage.scheduleWeekdays", { times });
		}
		const days = shape.days
			.slice()
			.sort((left, right) => ((left + 6) % 7) - ((right + 6) % 7))
			.map((day) => t(WEEKDAY_KEYS[day] ?? "settings.automationsPage.weekdayMon"))
			.join(", ");
		return t("settings.automationsPage.scheduleWeekly", { days, times });
	}
	return rrule;
}

/** 运行状态在界面上的呈现方式：图标种类、色调类名与无障碍文案键。 */
export interface RunStatusView {
	/** 色调：完成 / 失败 / 取消 / 跳过 / 运行中 / 排队中 */
	readonly tone: "done" | "failed" | "cancelled" | "skipped" | "running" | "pending";
	/** 无障碍文案键 */
	readonly labelKey: TranslationKey;
}

/** 把运行状态映射成界面呈现。 */
export function runStatusView(status: AutomationRunStatus): RunStatusView {
	switch (status) {
		case "completed":
			return { tone: "done", labelKey: "settings.automationsPage.runDone" };
		case "failed":
			return { tone: "failed", labelKey: "settings.automationsPage.runFailed" };
		case "cancelled":
			return { tone: "cancelled", labelKey: "settings.automationsPage.runCancelled" };
		case "skipped_missed":
			return { tone: "skipped", labelKey: "settings.automationsPage.runSkipped" };
		case "skipped_precheck":
			return { tone: "skipped", labelKey: "settings.automationsPage.runSkippedPrecheck" };
		case "running":
			return { tone: "running", labelKey: "settings.automationsPage.runRunning" };
		case "pending":
			return { tone: "pending", labelKey: "settings.automationsPage.runPending" };
	}
}
