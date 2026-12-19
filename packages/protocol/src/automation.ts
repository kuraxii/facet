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
/** 每个任务保留的终态运行条数。 */
export const AUTOMATION_RUN_RETENTION = 50;
/** 本地事件触发的轮询间隔（毫秒）。 */
export const AUTOMATION_EVENT_POLL_MS = 15_000;
/** 运行前校验命令的超时（毫秒），超时视为校验未通过。 */
export const AUTOMATION_PRECHECK_TIMEOUT_MS = 60_000;
/** 运行前校验失败时保留的输出尾部字符数。 */
export const AUTOMATION_PRECHECK_OUTPUT_MAX_CHARS = 1000;

/** 自动化任务的日程：规范化后的 RRULE 表达式与起算时刻。 */
export interface AutomationSchedule {
	/** 规范化 RRULE，例如 `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0` */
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
	/** 目标目录（主机上的绝对路径，已通过主机磁盘校验） */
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
	/** 规范化的 RRULE 表达式（由 `parseScheduleExpression` 或 preset 生成） */
	rrule: string;
	/** 日程起算时刻（epoch ms） */
	dtstart: number;
	/** 是否启用 */
	enabled: boolean;
	/** 目标目录（主机上的绝对路径） */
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
	/** cron 的分钟段只接受单个整数 */
	| "bad-cron-minute"
	/** cron 的小时段格式不对 */
	| "bad-cron-hour"
	/** cron 的日段只接受 `*` */
	| "bad-cron-dom"
	/** cron 的月段只接受 `*` */
	| "bad-cron-month"
	/** cron 的星期段格式不对，或与 `*` 小时组合无法表达 */
	| "bad-cron-dow"
	/** 表达式合法但求不出未来时刻 */
	| "no-occurrence";

/** 日程解析结果。 */
export type ScheduleParseResult = { ok: true; rrule: string } | { ok: false; reason: ScheduleRefusalCode };

/** 日程形状，供界面按本地语言拼描述文案。 */
export type AutomationScheduleShape =
	/** 每小时的第 minute 分 */
	| { kind: "hourly"; minute: number }
	/** 每天的这些小时的第 minute 分 */
	| { kind: "daily"; hours: number[]; minute: number }
	/** 每周这些星期几（0 为周日，1 为周一）的这些小时的第 minute 分 */
	| { kind: "weekly"; days: number[]; hours: number[]; minute: number }
	/** 求不出形状（表达式非法） */
	| { kind: "invalid" };

/** 解析后的日程。 */
interface ParsedSchedule {
	/** 频率 */
	freq: "HOURLY" | "DAILY" | "WEEKLY";
	/** 星期集合（0 为周日，升序去重）；只有 WEEKLY 有 */
	days?: number[];
	/** 小时集合（升序去重）；HOURLY 没有 */
	hours?: number[];
	/** 分钟（单个） */
	minute: number;
}

/** RRULE 里 BYDAY 的取值与星期的对应（0 为周日）。 */
const WEEKDAY_CODES: readonly string[] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** RRULE 规范化时 BYDAY 的书写顺序：周一起头，与界面文案一致。 */
const WEEKDAY_ORDER: readonly number[] = [1, 2, 3, 4, 5, 6, 0];

/** 求下一次触发时刻时最多向后找多少天，超过即视为无触发点。 */
const MAX_SEARCH_DAYS = 400;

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

/** 解析 cron 的小时段：接受 `*`、单值、列表与 `a-b` 范围，不接受步长。 */
function parseCronHourField(raw: string): number[] | "*" | undefined {
	if (raw === "*") {
		return "*";
	}
	const values: number[] = [];
	for (const part of raw.split(",")) {
		if (part.includes("-")) {
			const bounds = part.split("-");
			if (bounds.length !== 2) {
				return undefined;
			}
			const from = parseIntInRange(bounds[0] ?? "", 0, 23);
			const to = parseIntInRange(bounds[1] ?? "", 0, 23);
			if (from === undefined || to === undefined || from > to) {
				return undefined;
			}
			for (let hour = from; hour <= to; hour += 1) {
				values.push(hour);
			}
			continue;
		}
		const value = parseIntInRange(part, 0, 23);
		if (value === undefined) {
			return undefined;
		}
		values.push(value);
	}
	return values.length === 0 ? undefined : [...new Set(values)].sort((a, b) => a - b);
}

/** 解析 cron 的星期段：接受 `*`、单值、列表与 `a-b` 范围；`7` 视作周日。 */
function parseCronDayOfWeekField(raw: string): number[] | "*" | undefined {
	if (raw === "*") {
		return "*";
	}
	const values: number[] = [];
	for (const part of raw.split(",")) {
		if (part.includes("-")) {
			const bounds = part.split("-");
			if (bounds.length !== 2) {
				return undefined;
			}
			const from = parseIntInRange(bounds[0] ?? "", 0, 7);
			const to = parseIntInRange(bounds[1] ?? "", 0, 7);
			if (from === undefined || to === undefined || from > to) {
				return undefined;
			}
			for (let day = from; day <= to; day += 1) {
				values.push(day % 7);
			}
			continue;
		}
		const value = parseIntInRange(part, 0, 7);
		if (value === undefined) {
			return undefined;
		}
		values.push(value % 7);
	}
	return values.length === 0 ? undefined : [...new Set(values)].sort((a, b) => a - b);
}

/** 把 5 段 cron 转成解析后的日程；不在子集里的形态返回拒绝码。 */
function parseCron(expression: string): ParsedSchedule | ScheduleRefusalCode {
	const fields = expression.split(/\s+/).filter((field) => field.length > 0);
	if (fields.length !== 5) {
		return "bad-cron-shape";
	}
	const [minuteField = "", hourField = "", domField = "", monthField = "", dowField = ""] = fields;
	const minute = parseIntInRange(minuteField, 0, 59);
	if (minute === undefined) {
		return "bad-cron-minute";
	}
	if (domField !== "*") {
		return "bad-cron-dom";
	}
	if (monthField !== "*") {
		return "bad-cron-month";
	}
	const hours = parseCronHourField(hourField);
	if (hours === undefined) {
		return "bad-cron-hour";
	}
	const days = parseCronDayOfWeekField(dowField);
	if (days === undefined) {
		return "bad-cron-dow";
	}
	if (hours === "*") {
		// 每小时触发无法带星期限制：HOURLY 日程没有 BYDAY
		if (days !== "*") {
			return "bad-cron-dow";
		}
		return { freq: "HOURLY", minute };
	}
	if (days === "*") {
		return { freq: "DAILY", hours, minute };
	}
	return { freq: "WEEKLY", days, hours, minute };
}

/** 解析 RRULE 子集；不在子集里的字段与取值返回拒绝码。 */
function parseRrule(expression: string): ParsedSchedule | ScheduleRefusalCode {
	const body = expression.toUpperCase().replace(/^RRULE:/, "");
	const fields = new Map<string, string>();
	for (const token of body.split(";")) {
		if (token.length === 0) {
			continue;
		}
		const eq = token.indexOf("=");
		if (eq <= 0 || eq === token.length - 1) {
			return "unsupported-field";
		}
		const key = token.slice(0, eq);
		if (fields.has(key)) {
			return "unsupported-field";
		}
		fields.set(key, token.slice(eq + 1));
	}
	for (const key of fields.keys()) {
		if (key !== "FREQ" && key !== "BYDAY" && key !== "BYHOUR" && key !== "BYMINUTE") {
			return "unsupported-field";
		}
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
		return { freq, minute };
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
		return { freq, hours, minute };
	}
	const days = dayRaw === undefined ? undefined : parseDayCodes(dayRaw);
	if (days === undefined) {
		return "bad-byday";
	}
	return { freq, days, hours, minute };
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

/** 把解析后的日程写成规范 RRULE。 */
function canonicalRrule(parsed: ParsedSchedule): string {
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

/** 解析日程文本（RRULE 子集或 5 段 cron），成功时返回规范化 RRULE。 */
export function parseScheduleExpression(expression: string): ScheduleParseResult {
	const text = expression.trim();
	if (text.length === 0) {
		return { ok: false, reason: "empty" };
	}
	const parsed = text.includes("=") ? parseRrule(text) : parseCron(text);
	if (typeof parsed === "string") {
		return { ok: false, reason: parsed };
	}
	return { ok: true, rrule: canonicalRrule(parsed) };
}

/** 校验一条规范化 RRULE；非法时返回拒绝码。 */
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
	let parsed: ParsedSchedule;
	if (preset.kind === "hourly") {
		if (!Number.isInteger(preset.minute) || preset.minute < 0 || preset.minute > 59) {
			return undefined;
		}
		parsed = { freq: "HOURLY", minute: preset.minute };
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
			parsed = { freq: "DAILY", hours, minute: preset.minute };
		} else {
			const days = [...new Set(preset.days)].sort((a, b) => a - b);
			if (days.length === 0 || days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
				return undefined;
			}
			parsed = { freq: "WEEKLY", days, hours, minute: preset.minute };
		}
	}
	return canonicalRrule(parsed);
}

/** 取日程形状供界面拼文案；表达式非法时返回 `invalid`。 */
export function scheduleShape(rrule: string): AutomationScheduleShape {
	const result = parseScheduleExpression(rrule);
	if (!result.ok) {
		return { kind: "invalid" };
	}
	const parsed = parseRrule(result.rrule);
	if (typeof parsed === "string") {
		return { kind: "invalid" };
	}
	if (parsed.freq === "HOURLY") {
		return { kind: "hourly", minute: parsed.minute };
	}
	const hours = parsed.hours ?? [];
	if (parsed.freq === "DAILY") {
		return { kind: "daily", hours, minute: parsed.minute };
	}
	return { kind: "weekly", days: parsed.days ?? [], hours, minute: parsed.minute };
}

/** 构造本地时刻；该本地时刻在夏令时里不存在时返回 undefined。 */
function localDate(year: number, month: number, day: number, hour: number, minute: number): Date | undefined {
	const date = new Date(year, month, day, hour, minute, 0, 0);
	if (date.getHours() !== hour || date.getMinutes() !== minute) {
		return undefined;
	}
	return date;
}

/**
 * 求严格晚于 `after`、且不早于 `dtstart` 的下一次触发时刻（epoch ms）。
 *
 * 按本机时区求值；夏令时跳过的本地时刻直接跳过。表达式非法或在 `MAX_SEARCH_DAYS` 内
 * 求不出触发点时返回 undefined。
 */
export function nextOccurrenceAfter(rrule: string, dtstart: number, after: number): number | undefined {
	const result = parseScheduleExpression(rrule);
	if (!result.ok) {
		return undefined;
	}
	const parsed = parseRrule(result.rrule);
	if (typeof parsed === "string") {
		return undefined;
	}
	const floor = Math.max(after, dtstart - 1);
	const origin = new Date(floor);
	const startYear = origin.getFullYear();
	const startMonth = origin.getMonth();
	const startDay = origin.getDate();

	if (parsed.freq === "HOURLY") {
		for (let dayOffset = 0; dayOffset <= MAX_SEARCH_DAYS; dayOffset += 1) {
			const dayAnchor = new Date(startYear, startMonth, startDay + dayOffset);
			const year = dayAnchor.getFullYear();
			const month = dayAnchor.getMonth();
			const date = dayAnchor.getDate();
			for (let hour = 0; hour < 24; hour += 1) {
				const candidate = localDate(year, month, date, hour, parsed.minute);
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
		const month = dayAnchor.getMonth();
		const date = dayAnchor.getDate();
		for (const hour of hours) {
			const candidate = localDate(year, month, date, hour, parsed.minute);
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

/** 求不早于 `from`、且不早于 `dtstart` 的下一次触发时刻；没有触发点时返回 undefined。 */
export function firstOccurrenceAtOrAfter(rrule: string, dtstart: number, from: number): number | undefined {
	return nextOccurrenceAfter(rrule, dtstart, from - 1);
}
