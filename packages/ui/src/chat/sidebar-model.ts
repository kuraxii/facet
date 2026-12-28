/**
 * 侧栏与会话行的共用模型。
 *
 * 只留各处都要用的纯函数：目录末段、目录比较、scratch 判定、会话标题、相对时间，以及从会话
 * 清单里现算「打开过的目录」。分组与项目过滤已经退役——侧栏按会话生命周期组织，见
 * `docs/session-lifecycle.md`。
 */

import type { SupportedLanguage } from "@facet/i18n";
import type { SessionStatusBucket } from "./session-status.ts";

/** 一条会话在会话菜单里的展示数据。 */
export interface SidebarSession {
	/** 会话文件路径，选中时原样回传 */
	path: string;
	/** 标题，会话名为空时取首条消息 */
	title: string;
	/** 最后活动时间，Unix 毫秒 */
	modified: number;
	/** 行尾的相对时间文案 */
	timeText: string;
	/** 是否正在运行 */
	isRunning: boolean;
	/** 行首状态点，由主机状态与已读水位推出来 */
	bucket: SessionStatusBucket;
	/** 所属项目名，即目录末段 */
	project: string;
	/** 所属项目目录 */
	cwd: string;
	/** 是否置顶，菜单按它显示「置顶」或「取消置顶」 */
	isPinned: boolean;
	/** 所属主机名，本机为空 */
	host: string | undefined;
	/** 占位数据，接入真实来源前不可选中 */
	isPlaceholder?: boolean;
}

/** 取路径末段作名称（兼容 `/` 与 `\`），末段为空时回退成原值。 */
export function baseName(path: string): string {
	const segments = path.split(/[/\\]/).filter((segment) => segment.length > 0);
	return segments[segments.length - 1] ?? path;
}

/** 目录的比较键，忽略末尾斜杠（兼容 `/` 与 `\`）。 */
function pathKey(path: string): string {
	return path.replace(/[/\\]+$/, "");
}

/** 两个目录是否指向同一处,忽略末尾斜杠。 */
export function samePath(left: string, right: string): boolean {
	return pathKey(left) === pathKey(right);
}

/** 判断工作目录是否属于无项目会话的 scratch 目录（兼容历史按日拆分的子目录）。 */
export function isScratchCwd(cwd: string): boolean {
	return /[\\/]\.facet(?:-dev)?[\\/]scratch(?:[\\/]|$)/i.test(cwd);
}

/**
 * 打开过的目录，最近在前。
 *
 * 会话目录里出现过的 cwd 就是「打开过的目录」：不再有单独的项目清单，也不区分手动添加与
 * 自动登记。scratch 目录不算——它本来就不是一个项目；同一处只留一条，按该目录下最近一次
 * 会话活动时间排序，同时刻按路径稳定排列。
 */
export function recentSessionCwds(
	sessions: readonly { cwd: string; projectPath?: string; modified: number }[],
	isScratch: (cwd: string) => boolean = isScratchCwd,
): string[] {
	const byDir = new Map<string, { cwd: string; modified: number }>();
	for (const session of sessions) {
		const targetCwd = session.projectPath ?? session.cwd;
		if (targetCwd.length === 0 || isScratch(targetCwd)) {
			continue;
		}
		const key = pathKey(targetCwd);
		const known = byDir.get(key);
		if (known === undefined) {
			byDir.set(key, { cwd: targetCwd, modified: session.modified });
			continue;
		}
		known.modified = Math.max(known.modified, session.modified);
	}
	return [...byDir.values()]
		.sort((left, right) => right.modified - left.modified || left.cwd.localeCompare(right.cwd))
		.map((entry) => entry.cwd);
}

/** 首条消息生成的标题上限；显示宽度交给 CSS 省略，不在数据层按窄列表硬截断。 */
const MAX_TITLE_LENGTH = 50;

/** 去掉截断后残留的标点，避免标题以顿号或冒号结尾。 */
function trimTitlePunctuation(text: string): string {
	return text.replace(/[、，,：:；;]+$/u, "").trim();
}

/** 会话标题：优先会话名，其次首条消息摘要，都为空时给占位名。 */
export function sessionTitle(
	name: string | undefined,
	firstMessage: string,
	untitled = "Untitled session",
): string {
	const trimmed = name?.trim() ?? "";
	if (trimmed.length > 0) {
		return trimmed;
	}
	const first = firstMessage.trim();
	if (first.length === 0) {
		return untitled;
	}
	return trimTitlePunctuation(first.length > MAX_TITLE_LENGTH ? first.slice(0, MAX_TITLE_LENGTH) : first);
}

/** 昨天档用具体时刻，便于区分不同时段。 */
function clockTime(date: Date): string {
	return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/**
 * 按 locale 与选项缓存 formatter。
 *
 * 侧栏每行每帧都要算一次时间，`new Intl.DateTimeFormat` 是整个调用里最贵的一步；
 * 同一台机器上 locale 与选项就那么几种，缓存之后它退化成一次查表。
 */
const dateFormatters = new Map<string, Intl.DateTimeFormat>();

function dateFormatter(locale: SupportedLanguage, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
	const key = `${locale}:${JSON.stringify(options)}`;
	const cached = dateFormatters.get(key);
	if (cached !== undefined) {
		return cached;
	}
	const created = new Intl.DateTimeFormat(locale, options);
	dateFormatters.set(key, created);
	return created;
}

/**
 * 相对时间的短写法。
 *
 * 今天用相对时长，昨天用 HH:mm，更早用星期或日期；`scale` 决定用哪一档，缺省按距离选。
 */
export function shortTime(
	value: number,
	now: number = Date.now(),
	scale?: "today" | "yesterday" | "earlier",
	locale: SupportedLanguage = "en",
): string {
	const date = new Date(value);
	if (scale === "yesterday") {
		return clockTime(date);
	}
	const diff = Math.max(0, now - value);
	const isChinese = locale === "zh-CN";
	if (diff < 60_000) {
		return isChinese ? "刚刚" : "now";
	}
	if (diff < 3_600_000) {
		const minutes = Math.floor(diff / 60_000);
		return isChinese ? `${minutes} 分钟` : `${minutes}m`;
	}
	if (date.toDateString() === new Date(now).toDateString()) {
		const hours = Math.floor(diff / 3_600_000);
		return isChinese ? `${hours} 小时` : `${hours}h`;
	}
	const yesterday = new Date(now - 86_400_000);
	if (date.toDateString() === yesterday.toDateString()) {
		return isChinese ? "昨天" : "Yesterday";
	}
	if (diff < 6 * 86_400_000) {
		return dateFormatter(locale, { weekday: "short" }).format(date);
	}
	return dateFormatter(locale, { month: "short", day: "numeric" }).format(date);
}

/**
 * 侧栏会话行使用的极简相对时间。
 *
 * 与界面语言无关，统一输出 `now` / `5m` / `2h` / `3d` / `26d` / `1mo` / `1y`，
 * 节省横向空间并便于同列数字对齐。
 */
export function compactRelativeTime(modified: number, now: number = Date.now()): string {
	const diff = now - modified;
	if (!Number.isFinite(diff) || diff < 60_000) {
		return "now";
	}
	if (diff < 3_600_000) {
		return `${Math.floor(diff / 60_000)}m`;
	}
	if (diff < 86_400_000) {
		return `${Math.floor(diff / 3_600_000)}h`;
	}
	const days = Math.floor(diff / 86_400_000);
	if (days < 30) {
		return `${days}d`;
	}
	if (days < 365) {
		return `${Math.min(11, Math.floor(days / 30))}mo`;
	}
	return `${Math.floor(days / 365)}y`;
}
