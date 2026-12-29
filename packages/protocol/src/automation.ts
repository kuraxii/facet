/**
 * 自动化（定时任务）的定义、运行记录与日程解析。
 *
 * 本模块是纯逻辑：日程解析、规范化与下一次触发时刻求值都不依赖 Node、DOM 或 React，
 * 主机与端点共用同一份实现。日程只按主机本机时区求值，不存时区字段。
 */
import type { Message } from "./message.ts";
import type { ModelRef, ThinkingLevel } from "./model.ts";

/** 默认 tick 间隔（毫秒）。 */
export const AUTOMATION_TICK_MS = 60_000;
/** 超时这么久还没起跑即视为错过（覆盖 Facet 关着与系统休眠唤醒）。 */
export const AUTOMATION_MISSED_GRACE_MS = 120_000;
/** 单次运行的最长时长（毫秒），超时中止回合并记失败。 */
export const AUTOMATION_RUN_TIMEOUT_MS = 30 * 60 * 1000;
/** 运行结果快照最多保留的字符数。 */
export const AUTOMATION_OUTPUT_MAX_CHARS = 4000;
/** 同时处于 running 的运行数上限缺省值。 */
export const AUTOMATION_MAX_CONCURRENT = 4;
/** 可配置的全局并发上限最小值。 */
export const AUTOMATION_MIN_CONCURRENT = 1;
/** 可配置的全局并发上限最大值。 */
export const AUTOMATION_MAX_CONCURRENT_LIMIT = 16;
/** 本地事件触发的轮询间隔（毫秒）。 */
export const AUTOMATION_EVENT_POLL_MS = 15_000;
/** 运行前校验命令的超时（毫秒），超时视为校验未通过。 */
export const AUTOMATION_PRECHECK_TIMEOUT_MS = 60_000;
/** 运行前校验失败时保留的输出尾部字符数。 */
export const AUTOMATION_PRECHECK_OUTPUT_MAX_CHARS = 1000;

/** 自动化任务的日程：规范化后的 RRULE 表达式与起算时刻。 */
export interface AutomationSchedule {
	/** 规范化日程表达式：RRULE（如 `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0`）或完整 5 段 cron */
	rrule: string;
	/** 日程起算时刻（epoch ms）；早于它的时刻不算触发点 */
	dtstart: number;
}

/** 本地事件触发源。 */
export type AutomationEventTrigger =
	/** 任务目录所在仓库的 HEAD 变化（新提交或切换分支）时触发 */
	| { kind: "git-commit" }
	/** 相对 cwd 的路径（缺省 cwd 顶层目录项）发生变化时触发；只看一层，不递归 */
	| { kind: "file-change"; path?: string }
	/** 每隔事件轮询在 cwd 里跑这条命令，由成功变为失败时触发一次 */
	| { kind: "command-failed"; command: string };

/** 一条自动化任务的定义。 */
export interface AutomationDefinition {
	/** 任务标识 */
	id: string;
	/** 展示名 */
	name: string;
	/** 每次运行发给会话的提示词 */
	prompt: string;
	/** 定时日程 */
	schedule: AutomationSchedule;
	/** 是否启用；停用的任务不接受定时触发，仍可手动运行 */
	enabled: boolean;
	/** 下一次定时运行的时刻（epoch ms）；停用任务也维护 */
	nextRunAt: number;
	/** 目标目录（主机上的绝对路径，空串表示无目录，运行时落入主机 `scratchDir`） */
	cwd: string;
	/** 运行前校验命令（shell）；退出码非 0 时跳过本次运行，不建会话 */
	precheckCommand?: string;
	/** 是否复用上一次运行的会话继续跑；第一次运行或上次会话不可用时新建会话 */
	reuseSession?: boolean;
	/** 是否每次运行（新建会话时）为项目新建一条 worktree 并在其中运行；缺省在目标目录直接运行 */
	worktree?: boolean;
	/** 本地事件触发源；缺省只在日程与手动运行时触发 */
	event?: AutomationEventTrigger;
	/** 代理后端标识；缺省为内置 Pi */
	agentId?: string;
	/** 模型；缺省走主机默认配置 */
	model?: ModelRef;
	/** 思考档位；缺省走主机默认配置 */
	thinkingLevel?: ThinkingLevel;
	/** 最近一次运行（任意终态或未终态）的时刻，从未运行过则缺省 */
	lastRunAt?: number;
	/** 创建时刻 */
	createdAt: number;
	/** 最近一次修改时刻 */
	updatedAt: number;
}

/** 保存任务时提交的字段；缺 `id` 表示新建。 */
export interface AutomationDraft {
	/** 已有任务标识；新建时缺省 */
	id?: string;
	/** 展示名 */
	name: string;
	/** 提示词 */
	prompt: string;
	/** 规范化日程表达式（由 `parseScheduleExpression` 或 preset 生成，RRULE 或完整 5 段 cron） */
	rrule: string;
	/** 日程起算时刻（epoch ms） */
	dtstart: number;
	/** 是否启用 */
	enabled: boolean;
	/** 目标目录（主机上的绝对路径，空串表示无目录，运行时落入主机 `scratchDir`） */
	cwd: string;
	/** 运行前校验命令（shell）；缺省或空串表示不校验 */
	precheckCommand?: string;
	/** 是否复用上一次运行的会话继续跑；缺省为否 */
	reuseSession?: boolean;
	/** 是否每次运行（新建会话时）新建一条 worktree；缺省为否 */
	worktree?: boolean;
	/** 本地事件触发源；缺省不启用事件触发 */
	event?: AutomationEventTrigger;
	/** 代理后端标识；缺省为内置 Pi */
	agentId?: string;
	/** 模型；缺省走主机默认配置 */
	model?: ModelRef;
	/** 思考档位；缺省走主机默认配置 */
	thinkingLevel?: ThinkingLevel;
}

/** 运行的触发来源。 */
export type AutomationRunTrigger =
	/** 日程到点 */
	| "scheduled"
	/** 手动 Run now */
	| "manual"
	/** 本地事件触发（git 提交 / 文件变更 / 命令失败） */
	| "event";

/** 一次运行的状态。 */
export type AutomationRunStatus =
	/** 已落盘、等待启动会话 */
	| "pending"
	/** 会话已建好、提示词已发出，正在跑 */
	| "running"
	/** 正常收尾 */
	| "completed"
	/** 启动失败或回合报错 */
	| "failed"
	/** 用户取消 */
	| "cancelled"
	/** 到点时 Facet 没开着，错过未跑 */
	| "skipped_missed"
	/** 运行前校验命令退出码非 0 或超时，未建会话 */
	| "skipped_precheck";

/** 一次运行的记录。 */
export interface AutomationRun {
	/** 运行标识 */
	id: string;
	/** 所属任务 */
	automationId: string;
	/** 触发来源 */
	trigger: AutomationRunTrigger;
	/** 运行状态 */
	status: AutomationRunStatus;
	/** 本次运行对应的定时时刻；手动运行为发起时刻 */
	scheduledFor: number;
	/** 实际开始时刻（会话建好之后） */
	startedAt?: number;
	/** 结束时刻 */
	finishedAt?: number;
	/** 本次运行新建的会话文件；启动前缺省 */
	sessionFile?: string;
	/** 失败原话或取消原因 */
	error?: string;
	/** 结束时抓的末条助手文本快照（截断保留） */
	output?: string;
	/** 行创建时刻 */
	createdAt: number;
}

/** 自动化调度设置。 */
export interface AutomationSettings {
	/** 同时处于运行中的自动化条数上限（1..AUTOMATION_MAX_CONCURRENT_LIMIT） */
	maxConcurrent: number;
}

/** 列表里的一行：任务定义与它最近一次运行。 */
export interface AutomationSummary {
	/** 任务定义 */
	automation: AutomationDefinition;
	/** 最近一次运行；从未运行过则缺省 */
	lastRun?: AutomationRun;
}

/**
 * 取一条助手消息里的文本块拼成文本；没有文本块（只有工具调用块等）时返回 undefined。
 */
export function assistantTextOf(message: Message): string | undefined {
	if (message.role !== "assistant") {
		return undefined;
	}
	const parts: string[] = [];
	for (const block of message.content) {
		if (block.type === "text" && block.text.length > 0) {
			parts.push(block.text);
		}
	}
	const text = parts.join("\n").trim();
	return text.length === 0 ? undefined : text;
}

/** 把运行输出快照截断到上限字符数。 */
export function clipRunOutput(text: string, max = AUTOMATION_OUTPUT_MAX_CHARS): string {
	return text.length <= max ? text : `${text.slice(0, max)}…`;
}

/** 日程被拒绝的原因码；界面据此本地化说明。 */
export type ScheduleRefusalCode =
	/** 表达式为空 */
	| "empty"
	/** 出现不受支持的 RRULE 字段（如 INTERVAL、COUNT、UNTIL） */
	| "unsupported-field"
	/** FREQ 缺失或不在 HOURLY / DAILY / WEEKLY 里 */
	| "bad-frequency"
	/** BYDAY 缺失、格式不对或出现在非 WEEKLY 日程里 */
	| "bad-byday"
	/** BYHOUR 缺失、越界或出现在 HOURLY 日程里 */
	| "bad-byhour"
	/** BYMINUTE 越界或不是单个整数 */
	| "bad-byminute"
	/** cron 不是 5 段 */
	| "bad-cron-shape"
	/** cron 的分钟段不是合法的取值、列表、范围或步长 */
	| "bad-cron-minute"
	/** cron 的小时段不是合法的取值、列表、范围或步长 */
	| "bad-cron-hour"
	/** cron 的日段不是合法的取值、列表、范围或步长 */
	| "bad-cron-dom"
	/** cron 的月段不是合法的取值、列表、范围、步长或月份名 */
	| "bad-cron-month"
	/** cron 的星期段不是合法的取值、列表、范围、步长或星期名 */
	| "bad-cron-dow"
	/** 表达式合法但求不出未来时刻 */
	| "no-occurrence";

/** 日程解析结果；`rrule` 是规范化表达式（RRULE，或无法映射成 RRULE 的完整 5 段 cron）。 */
export type ScheduleParseResult = { ok: true; rrule: string } | { ok: false; reason: ScheduleRefusalCode };

/** 单个「时:分」时间点（24 小时制）。 */
export interface ScheduleTime {
	/** 小时（0–23） */
	readonly hour: number;
	/** 分钟（0–59） */
	readonly minute: number;
}

/** 日程形状，供界面按本地语言拼描述文案。 */
export type AutomationScheduleShape =
	/** 每小时的第 minute 分 */
	| { kind: "hourly"; minute: number }
	/** 每天的这些时间点（`times` 覆盖多分钟组合，`hours`/`minute` 保留单分钟兼容） */
	| { kind: "daily"; hours: number[]; minute: number; times: ScheduleTime[] }
	/** 每周这些星期几（0 为周日，1 为周一）的这些时间点 */
	| { kind: "weekly"; days: number[]; hours: number[]; minute: number; times: ScheduleTime[] }
	/** 无法归入上述形状的合法 cron 或复合表达式（例如按月、日与星期同时受限、或跨频率组合） */
	| { kind: "custom" }
	/** 求不出形状（表达式非法） */
	| { kind: "invalid" };

/** 解析后的日程：RRULE 子集或完整 5 段 cron。 */
type ParsedSchedule = ParsedRrule | ParsedCron;

/** 解析后的 RRULE。 */
interface ParsedRrule {
	/** 判别标记 */
	kind: "rrule";
	/** 频率 */
	freq: "HOURLY" | "DAILY" | "WEEKLY";
	/** 星期集合（0 为周日，升序去重）；只有 WEEKLY 有 */
	days?: number[];
	/** 小时集合（升序去重）；HOURLY 没有 */
	hours?: number[];
	/** 分钟（单个） */
	minute: number;
}

/** 解析后的完整 5 段 cron；日与星期同时受限时按 vixie / Orca 的 OR 语义匹配。 */
interface ParsedCron {
	/** 判别标记 */
	kind: "cron";
	/** 分钟集合（升序去重） */
	minutes: number[];
	/** 小时集合（升序去重） */
	hours: number[];
	/** 日（几号）集合（升序去重） */
	daysOfMonth: number[];
	/** 月集合（升序去重） */
	months: number[];
	/** 星期集合（0 为周日，升序去重） */
	daysOfWeek: number[];
	/** 日字段是否按词法受限（不含以 `*` 起头的项）；与星期同时受限时按 OR 匹配 */
	dayOfMonthRestricted: boolean;
	/** 星期字段是否按词法受限 */
	dayOfWeekRestricted: boolean;
	/** 规范化后的 cron 文本（字段大写、空白归一） */
	canonical: string;
}

/** RRULE 里 BYDAY 的取值与星期的对应（0 为周日）。 */
const WEEKDAY_CODES: readonly string[] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** RRULE 规范化时 BYDAY 的书写顺序：周一起头，与界面文案一致。 */
const WEEKDAY_ORDER: readonly number[] = [1, 2, 3, 4, 5, 6, 0];

/** cron 的月份名与数字对应。 */
const CRON_MONTH_NAMES: Record<string, number> = {
	JAN: 1,
	FEB: 2,
	MAR: 3,
	APR: 4,
	MAY: 5,
	JUN: 6,
	JUL: 7,
	AUG: 8,
	SEP: 9,
	OCT: 10,
	NOV: 11,
	DEC: 12,
};

/** cron 的星期名与数字对应（0 为周日，7 也归到周日）。 */
const CRON_DAY_NAMES: Record<string, number> = {
	SU: 0,
	SUN: 0,
	MO: 1,
	MON: 1,
	TU: 2,
	TUE: 2,
	WE: 3,
	WED: 3,
	TH: 4,
	THU: 4,
	FR: 5,
	FRI: 5,
	SA: 6,
	SAT: 6,
};

/** 求下一次触发时刻时最多向后找多少天，覆盖含 2 月 29 日的闰年周期。 */
const MAX_SEARCH_DAYS = 366 * 8;

/** 单个整数段解析，越界返回 undefined。 */
function parseIntInRange(raw: string, min: number, max: number): number | undefined {
	if (!/^\d+$/.test(raw)) {
		return undefined;
	}
	const value = Number(raw);
	return value >= min && value <= max ? value : undefined;
}

/** 解析分钟 / 小时间隔的逗号列表（不支持范围与步长）。返回升序去重数组。 */
function parseValueList(raw: string, min: number, max: number): number[] | undefined {
	if (raw.length === 0) {
		return undefined;
	}
	const values: number[] = [];
	for (const part of raw.split(",")) {
		const value = parseIntInRange(part, min, max);
		if (value === undefined) {
			return undefined;
		}
		values.push(value);
	}
	return [...new Set(values)].sort((a, b) => a - b);
}

/** 解析 cron 字段里的单个取值：数字或名称（大小写不敏感）。 */
function parseCronToken(raw: string, names?: Record<string, number>): number | undefined {
	const upper = raw.trim().toUpperCase();
	const named = names?.[upper];
	if (named !== undefined) {
		return named;
	}
	return /^\d+$/.test(raw) ? Number(raw) : undefined;
}

/** cron 字段的解析规格。 */
interface CronFieldSpec {
	/** 原始字段文本 */
	raw: string;
	/** 允许的最小值 */
	min: number;
	/** 允许的最大值 */
	max: number;
	/** 可选的名称表（月份 / 星期） */
	names?: Record<string, number>;
	/** 取值归一（星期把 7 归到 0） */
	normalize?: (value: number) => number;
	/** 域的独立取值个数（星期 0-7 归一后只有 7 个） */
	distinctValueCount?: number;
}

/**
 * 解析一段 cron 字段（vixie 方言）：`*`、单值、列表、`a-b` 范围与 `/step` 步长。
 *
 * `N/step` 视作 `N-max/step`；步长上限为域的独立取值个数；空项、越界、倒序都拒绝。
 */
function parseCronField(spec: CronFieldSpec): number[] | undefined {
	const result = new Set<number>();
	for (const rawPart of spec.raw.split(",")) {
		const part = rawPart.trim();
		if (part.length === 0) {
			return undefined;
		}
		const stepParts = part.split("/");
		if (stepParts.length > 2) {
			return undefined;
		}
		const rangePart = stepParts[0] ?? "";
		const stepPart = stepParts[1];
		if (rangePart.length === 0) {
			return undefined;
		}
		let step = 1;
		if (stepPart !== undefined) {
			if (!/^\d+$/.test(stepPart)) {
				return undefined;
			}
			step = Number(stepPart);
		}
		if (!Number.isInteger(step) || step < 1) {
			return undefined;
		}
		const domainSize = spec.distinctValueCount ?? spec.max - spec.min + 1;
		if (step > domainSize) {
			return undefined;
		}
		let start: number;
		let end: number;
		if (rangePart === "*") {
			start = spec.min;
			end = spec.max;
		} else if (rangePart.includes("-")) {
			const bounds = rangePart.split("-");
			if (bounds.length !== 2 || bounds[0] === undefined || bounds[1] === undefined) {
				return undefined;
			}
			const from = parseCronToken(bounds[0], spec.names);
			const to = parseCronToken(bounds[1], spec.names);
			if (from === undefined || to === undefined) {
				return undefined;
			}
			start = from;
			end = to;
		} else {
			const value = parseCronToken(rangePart, spec.names);
			if (value === undefined) {
				return undefined;
			}
			start = value;
			end = stepPart === undefined ? value : spec.max;
		}
		const normalizedStart = spec.normalize?.(start) ?? start;
		const normalizedEnd = spec.normalize?.(end) ?? end;
		if (
			start < spec.min ||
			start > spec.max ||
			end < spec.min ||
			end > spec.max ||
			normalizedStart < spec.min ||
			normalizedStart > spec.max ||
			normalizedEnd < spec.min ||
			normalizedEnd > spec.max ||
			start > end
		) {
			return undefined;
		}
		for (let value = start; value <= end; value += step) {
			result.add(spec.normalize?.(value) ?? value);
		}
	}
	return result.size === 0 ? undefined : [...result].sort((a, b) => a - b);
}

/** 字段是否按词法受限：没有任何以 `*` 起头的项（`*` 后在 `/` 前无空白也算不受限，同 vixie / Orca）。 */
function isCronFieldRestricted(field: string): boolean {
	return !field.split(",").some((term) => term.split("/")[0]?.trim() === "*");
}

/** 解析 RRULE 子集；不在子集里的字段与取值返回拒绝码。 */
function parseRrule(expression: string): ParsedRrule | ScheduleRefusalCode {
	const body = expression.toUpperCase().replace(/^RRULE:/, "");
	const fields = new Map<string, string>();
	for (const part of body.split(";")) {
		if (part.length === 0) {
			continue;
		}
		const pieces = part.split("=");
		if (pieces.length !== 2) {
			return "unsupported-field";
		}
		const key = pieces[0] ?? "";
		const value = pieces[1] ?? "";
		if (!["FREQ", "BYDAY", "BYHOUR", "BYMINUTE"].includes(key)) {
			return "unsupported-field";
		}
		fields.set(key, value);
	}
	const freq = fields.get("FREQ");
	if (freq !== "HOURLY" && freq !== "DAILY" && freq !== "WEEKLY") {
		return "bad-frequency";
	}
	const minuteRaw = fields.get("BYMINUTE");
	const minute = minuteRaw === undefined ? 0 : parseIntInRange(minuteRaw, 0, 59);
	if (minute === undefined) {
		return "bad-byminute";
	}
	const hourRaw = fields.get("BYHOUR");
	if (freq === "HOURLY") {
		if (hourRaw !== undefined) {
			return "bad-byhour";
		}
		if (fields.has("BYDAY")) {
			return "bad-byday";
		}
		return { kind: "rrule", freq, minute };
	}
	const hours = hourRaw === undefined ? undefined : parseValueList(hourRaw, 0, 23);
	if (hours === undefined) {
		return "bad-byhour";
	}
	const dayRaw = fields.get("BYDAY");
	if (freq === "DAILY") {
		if (dayRaw !== undefined) {
			return "bad-byday";
		}
		return { kind: "rrule", freq, hours, minute };
	}
	const days = dayRaw === undefined ? undefined : parseDayCodes(dayRaw);
	if (days === undefined) {
		return "bad-byday";
	}
	return { kind: "rrule", freq, days, hours, minute };
}

/** 解析 BYDAY 的星期码列表；空列表或未知码返回 undefined。 */
function parseDayCodes(raw: string): number[] | undefined {
	const days: number[] = [];
	for (const part of raw.split(",")) {
		const index = WEEKDAY_CODES.indexOf(part);
		if (index < 0) {
			return undefined;
		}
		days.push(index);
	}
	return days.length === 0 ? undefined : [...new Set(days)].sort((a, b) => a - b);
}

/** 解析完整 5 段 cron；非法时返回对应字段的拒绝码。 */
function parseCron(expression: string): ParsedCron | ScheduleRefusalCode {
	const fields = expression.split(/\s+/).filter((field) => field.length > 0);
	if (fields.length !== 5) {
		return "bad-cron-shape";
	}
	const [minuteField = "", hourField = "", domField = "", monthField = "", dowField = ""] = fields;
	const minutes = parseCronField({ raw: minuteField, min: 0, max: 59 });
	if (minutes === undefined) {
		return "bad-cron-minute";
	}
	const hours = parseCronField({ raw: hourField, min: 0, max: 23 });
	if (hours === undefined) {
		return "bad-cron-hour";
	}
	const daysOfMonth = parseCronField({ raw: domField, min: 1, max: 31 });
	if (daysOfMonth === undefined) {
		return "bad-cron-dom";
	}
	const months = parseCronField({ raw: monthField, min: 1, max: 12, names: CRON_MONTH_NAMES });
	if (months === undefined) {
		return "bad-cron-month";
	}
	const daysOfWeek = parseCronField({
		raw: dowField,
		min: 0,
		max: 7,
		names: CRON_DAY_NAMES,
		normalize: (value) => (value === 7 ? 0 : value),
		distinctValueCount: 7,
	});
	if (daysOfWeek === undefined) {
		return "bad-cron-dow";
	}
	return {
		kind: "cron",
		minutes,
		hours,
		daysOfMonth,
		months,
		daysOfWeek,
		dayOfMonthRestricted: isCronFieldRestricted(domField),
		dayOfWeekRestricted: isCronFieldRestricted(dowField),
		canonical: fields.map((field) => field.toUpperCase()).join(" "),
	};
}

/** 把解析后的 RRULE 写成规范文本。 */
function canonicalRrule(parsed: ParsedRrule): string {
	const parts = [`FREQ=${parsed.freq}`];
	if (parsed.days !== undefined) {
		const ordered = WEEKDAY_ORDER.filter((day) => parsed.days?.includes(day) === true);
		parts.push(`BYDAY=${ordered.map((day) => WEEKDAY_CODES[day]).join(",")}`);
	}
	if (parsed.hours !== undefined) {
		parts.push(`BYHOUR=${parsed.hours.join(",")}`);
	}
	parts.push(`BYMINUTE=${parsed.minute}`);
	return parts.join(";");
}

/**
 * 把能等价表达的 cron 映射回 RRULE 子集；表达不了时返回 undefined（原样存 cron）。
 *
 * 能映射的情形：月不受限、分钟是单值、且日条件等价于「每天」或「每周的若干天」
 * （日字段覆盖整月、星期字段覆盖整周都算不受限）；日与星期同时收窄、按月限制、分钟
 * 多值或步长等保留为 cron。
 */
function cronToRrule(parsed: ParsedCron): ParsedRrule | undefined {
	if (parsed.minutes.length !== 1) {
		return undefined;
	}
	const minute = parsed.minutes[0];
	if (minute === undefined) {
		return undefined;
	}
	if (parsed.months.length !== 12) {
		return undefined;
	}
	const allDaysOfMonth = parsed.daysOfMonth.length === 31;
	const allDaysOfWeek = parsed.daysOfWeek.length === 7;
	let dayMode: "every" | { days: number[] } | undefined;
	if (parsed.dayOfMonthRestricted && parsed.dayOfWeekRestricted) {
		// OR 语义：任一边覆盖整域时每天都命中；否则两边都收窄，表达不了，保留 cron
		dayMode = allDaysOfMonth || allDaysOfWeek ? "every" : undefined;
	} else if (parsed.dayOfMonthRestricted) {
		dayMode = allDaysOfMonth ? "every" : undefined;
	} else if (parsed.dayOfWeekRestricted) {
		dayMode = allDaysOfWeek ? "every" : { days: parsed.daysOfWeek };
	} else {
		dayMode = "every";
	}
	if (dayMode === undefined) {
		return undefined;
	}
	if (dayMode === "every") {
		if (parsed.hours.length === 24) {
			return { kind: "rrule", freq: "HOURLY", minute };
		}
		return { kind: "rrule", freq: "DAILY", hours: parsed.hours, minute };
	}
	if (parsed.hours.length === 24) {
		// 全小时 + 限定星期保留为 cron，免得展开成 24 项的 BYHOUR
		return undefined;
	}
	return { kind: "rrule", freq: "WEEKLY", days: dayMode.days, hours: parsed.hours, minute };
}

/** 解析单条日程文本（RRULE 子集或完整 5 段 cron），成功时返回规范化表达式。 */
function parseSingleScheduleExpression(text: string): ScheduleParseResult {
	if (text.length === 0) {
		return { ok: false, reason: "empty" };
	}
	if (text.includes("=")) {
		const parsed = parseRrule(text);
		if (typeof parsed === "string") {
			return { ok: false, reason: parsed };
		}
		return { ok: true, rrule: canonicalRrule(parsed) };
	}
	const cron = parseCron(text);
	if (typeof cron === "string") {
		return { ok: false, reason: cron };
	}
	const mapped = cronToRrule(cron);
	return { ok: true, rrule: mapped === undefined ? cron.canonical : canonicalRrule(mapped) };
}

/**
 * 解析日程文本（单条或多行复合表达式，每行为 RRULE 子集或完整 5 段 cron）。
 *
 * 多行表达式取各子日程的触发并集，用于精确表达分钟与小时都不同的多个时间点（如 `09:10` 与 `13:30`）；
 * 成功时逐行规范化、去重并用 `\n` 连接。
 */
export function parseScheduleExpression(expression: string): ScheduleParseResult {
	const lines = expression
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line.length > 0);
	if (lines.length === 0) {
		return { ok: false, reason: "empty" };
	}
	const canonicalLines: string[] = [];
	const seen = new Set<string>();
	for (const line of lines) {
		const parsed = parseSingleScheduleExpression(line);
		if (!parsed.ok) {
			return parsed;
		}
		if (!seen.has(parsed.rrule)) {
			seen.add(parsed.rrule);
			canonicalLines.push(parsed.rrule);
		}
	}
	return { ok: true, rrule: canonicalLines.join("\n") };
}

/** 从规范化表达式重新解析出所有子日程结构；任一条非法时返回 undefined。 */
function parseCanonicalList(text: string): ParsedSchedule[] | undefined {
	const lines = text
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line.length > 0);
	if (lines.length === 0) {
		return undefined;
	}
	const list: ParsedSchedule[] = [];
	for (const line of lines) {
		const parsed = line.includes("=") ? parseRrule(line) : parseCron(line);
		if (typeof parsed === "string") {
			return undefined;
		}
		list.push(parsed);
	}
	return list;
}

/** 将 `(hour, minute)` 列表按时间先后升序去重。 */
function sortUniqueTimes(items: readonly ScheduleTime[]): ScheduleTime[] {
	const byKey = new Map<number, ScheduleTime>();
	for (const item of items) {
		byKey.set(item.hour * 60 + item.minute, { hour: item.hour, minute: item.minute });
	}
	return [...byKey.entries()].sort((a, b) => a[0] - b[0]).map(([, time]) => time);
}

function sameNumberSet(a: readonly number[], b: readonly number[]): boolean {
	return a.length === b.length && a.every((value, index) => value === b[index]);
}

/** 校验一条日程表达式；非法时返回拒绝码。 */
export function validateRrule(rrule: string): ScheduleRefusalCode | undefined {
	const result = parseScheduleExpression(rrule);
	return result.ok ? undefined : result.reason;
}

/** 由 preset 生成规范化 RRULE。 */
export type SchedulePreset =
	/** 每小时的第 minute 分 */
	| { kind: "hourly"; minute: number }
	/** 每天的这些小时的第 minute 分 */
	| { kind: "daily"; hours: readonly number[]; minute: number }
	/** 每周这些星期几（0 为周日）的这些小时的第 minute 分 */
	| { kind: "weekly"; days: readonly number[]; hours: readonly number[]; minute: number };

/** 由 preset 生成规范化 RRULE；取值非法或为空时返回 undefined。 */
export function buildRrule(preset: SchedulePreset): string | undefined {
	let parsed: ParsedRrule;
	if (preset.kind === "hourly") {
		if (!Number.isInteger(preset.minute) || preset.minute < 0 || preset.minute > 59) {
			return undefined;
		}
		parsed = { kind: "rrule", freq: "HOURLY", minute: preset.minute };
	} else {
		const hours = [...new Set(preset.hours)].sort((a, b) => a - b);
		if (
			hours.length === 0 ||
			hours.some((hour) => !Number.isInteger(hour) || hour < 0 || hour > 23) ||
			!Number.isInteger(preset.minute) ||
			preset.minute < 0 ||
			preset.minute > 59
		) {
			return undefined;
		}
		if (preset.kind === "daily") {
			parsed = { kind: "rrule", freq: "DAILY", hours, minute: preset.minute };
		} else {
			const days = [...new Set(preset.days)].sort((a, b) => a - b);
			if (days.length === 0 || days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
				return undefined;
			}
			parsed = { kind: "rrule", freq: "WEEKLY", days, hours, minute: preset.minute };
		}
	}
	return canonicalRrule(parsed);
}

/** 取日程形状供界面拼文案；表达式非法时返回 `invalid`。 */
export function scheduleShape(rrule: string): AutomationScheduleShape {
	const normalized = parseScheduleExpression(rrule);
	if (!normalized.ok) {
		return { kind: "invalid" };
	}
	const list = parseCanonicalList(normalized.rrule);
	if (list === undefined || list.length === 0) {
		return { kind: "invalid" };
	}
	if (list.length === 1) {
		const single = list[0];
		if (single === undefined || single.kind === "cron") {
			return { kind: "custom" };
		}
		if (single.freq === "HOURLY") {
			return { kind: "hourly", minute: single.minute };
		}
		const hours = single.hours ?? [];
		const times = sortUniqueTimes(hours.map((hour) => ({ hour, minute: single.minute })));
		if (single.freq === "DAILY") {
			return { kind: "daily", hours, minute: single.minute, times };
		}
		return { kind: "weekly", days: single.days ?? [], hours, minute: single.minute, times };
	}
	// 多条子日程均为同频 DAILY 或同星期集合 WEEKLY 时，合并为多时间点形状供界面直接编辑与展示
	if (list.every((item): item is ParsedRrule => item.kind === "rrule" && item.freq === "DAILY")) {
		const times = sortUniqueTimes(
			list.flatMap((item) => (item.hours ?? []).map((hour) => ({ hour, minute: item.minute }))),
		);
		const first = times[0];
		if (first === undefined) {
			return { kind: "custom" };
		}
		return {
			kind: "daily",
			hours: [...new Set(times.map((item) => item.hour))],
			minute: first.minute,
			times,
		};
	}
	if (list.every((item): item is ParsedRrule => item.kind === "rrule" && item.freq === "WEEKLY")) {
		const baseDays = list[0]?.days ?? [];
		if (list.every((item) => sameNumberSet(item.days ?? [], baseDays))) {
			const times = sortUniqueTimes(
				list.flatMap((item) => (item.hours ?? []).map((hour) => ({ hour, minute: item.minute }))),
			);
			const first = times[0];
			if (first === undefined) {
				return { kind: "custom" };
			}
			return {
				kind: "weekly",
				days: baseDays,
				hours: [...new Set(times.map((item) => item.hour))],
				minute: first.minute,
				times,
			};
		}
	}
	return { kind: "custom" };
}

/** 构造本地时刻；该本地时刻在夏令时里不存在时返回 undefined。 */
function localDate(year: number, month: number, day: number, hour: number, minute: number): Date | undefined {
	const date = new Date(year, month, day, hour, minute, 0, 0);
	if (date.getHours() !== hour || date.getMinutes() !== minute) {
		return undefined;
	}
	return date;
}

/** 判断某一天（本地日历）是否命中完整 cron：月、日、星期全部按 AND 相与。 */
function cronDayMatches(parsed: ParsedCron, month: number, day: number, weekday: number): boolean {
	if (!parsed.months.includes(month)) {
		return false;
	}
	const dayOfMonthMatches = parsed.daysOfMonth.includes(day);
	const dayOfWeekMatches = parsed.daysOfWeek.includes(weekday);
	if (parsed.dayOfMonthRestricted && parsed.dayOfWeekRestricted) {
		return dayOfMonthMatches || dayOfWeekMatches;
	}
	return dayOfMonthMatches && dayOfWeekMatches;
}

/** 求单条规范化子日程严格晚于 `after` 且不早于 `dtstart` 的下一次触发时刻。 */
function nextOccurrenceForSingle(parsed: ParsedSchedule, dtstart: number, after: number): number | undefined {
	const floor = Math.max(after, dtstart - 1);
	const origin = new Date(floor);
	const startYear = origin.getFullYear();
	const startMonth = origin.getMonth();
	const startDay = origin.getDate();

	if (parsed.kind === "cron") {
		for (let dayOffset = 0; dayOffset <= MAX_SEARCH_DAYS; dayOffset += 1) {
			const dayAnchor = new Date(startYear, startMonth, startDay + dayOffset);
			const year = dayAnchor.getFullYear();
			const monthIndex = dayAnchor.getMonth();
			const date = dayAnchor.getDate();
			if (!cronDayMatches(parsed, monthIndex + 1, date, dayAnchor.getDay())) {
				continue;
			}
			for (const hour of parsed.hours) {
				for (const minute of parsed.minutes) {
					const candidate = localDate(year, monthIndex, date, hour, minute);
					if (candidate === undefined) {
						continue;
					}
					const at = candidate.getTime();
					if (at > after && at >= dtstart) {
						return at;
					}
				}
			}
		}
		return undefined;
	}

	if (parsed.freq === "HOURLY") {
		for (let dayOffset = 0; dayOffset <= MAX_SEARCH_DAYS; dayOffset += 1) {
			const dayAnchor = new Date(startYear, startMonth, startDay + dayOffset);
			const year = dayAnchor.getFullYear();
			const monthIndex = dayAnchor.getMonth();
			const date = dayAnchor.getDate();
			for (let hour = 0; hour < 24; hour += 1) {
				const candidate = localDate(year, monthIndex, date, hour, parsed.minute);
				if (candidate === undefined) {
					continue;
				}
				const at = candidate.getTime();
				if (at > after && at >= dtstart) {
					return at;
				}
			}
		}
		return undefined;
	}

	const hours = parsed.hours ?? [];
	for (let dayOffset = 0; dayOffset <= MAX_SEARCH_DAYS; dayOffset += 1) {
		const dayAnchor = new Date(startYear, startMonth, startDay + dayOffset);
		if (parsed.days !== undefined && !parsed.days.includes(dayAnchor.getDay())) {
			continue;
		}
		const year = dayAnchor.getFullYear();
		const monthIndex = dayAnchor.getMonth();
		const date = dayAnchor.getDate();
		for (const hour of hours) {
			const candidate = localDate(year, monthIndex, date, hour, parsed.minute);
			if (candidate === undefined) {
				continue;
			}
			const at = candidate.getTime();
			if (at > after && at >= dtstart) {
				return at;
			}
		}
	}
	return undefined;
}

/**
 * 求严格晚于 `after`、且不早于 `dtstart` 的下一次触发时刻（epoch ms）。
 *
 * 按本机时区求值；夏令时跳过的本地时刻直接跳过。多行复合日程取各子日程最早的下一次触发时刻。
 * 表达式非法或在搜索范围内求不出触发点时返回 undefined。
 */
export function nextOccurrenceAfter(rrule: string, dtstart: number, after: number): number | undefined {
	const normalized = parseScheduleExpression(rrule);
	if (!normalized.ok) {
		return undefined;
	}
	const list = parseCanonicalList(normalized.rrule);
	if (list === undefined || list.length === 0) {
		return undefined;
	}
	let earliest: number | undefined;
	for (const parsed of list) {
		const at = nextOccurrenceForSingle(parsed, dtstart, after);
		if (at !== undefined && (earliest === undefined || at < earliest)) {
			earliest = at;
		}
	}
	return earliest;
}

/** 求不早于 `from`、且不早于 `dtstart` 的下一次触发时刻；没有触发点时返回 undefined。 */
export function firstOccurrenceAtOrAfter(rrule: string, dtstart: number, from: number): number | undefined {
	return nextOccurrenceAfter(rrule, dtstart, from - 1);
}
