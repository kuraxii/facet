/**
 * 对话导航纯逻辑模块。
 *
 * 负责将服务端轻量大纲索引与内存中最新流式消息合并为统一轮次清单，按「最近 20 轮圆点、
 * 更早每 20 轮折成竖胶囊」分组，并提供二分定位、时间格式化与悬浮意图判定。
 */
import type { TranscriptItem } from "@facet/client-core";
import type { SessionOutlineTurn } from "@facet/protocol";

/** 导航条上的一项（兼容既有导出）。 */
export interface OutlinePrompt {
	/** 定位用的键，与正文行上的 data-outline-key 一致 */
	key: string;
	/** 悬浮预览里显示的文字 */
	preview: string;
}

/** 合并后的单轮大纲项。 */
export interface OutlineTurn {
	/** 定位键，与正文行上的 `data-outline-key` 一致 */
	readonly key: string;
	/** 从 1 开始的轮次序号 */
	readonly index: number;
	/** 用户提问摘要 */
	readonly prompt: string;
	/** 助手首条回复摘要 */
	readonly reply?: string;
	/** 该轮用户消息的时间戳（毫秒） */
	readonly timestamp?: number;
	/** 是否已装载在当前内存中 */
	readonly loaded: boolean;
}

/** 竖轨节点：单个圆点或折叠后的时段竖胶囊。 */
export type OutlineRailNode =
	| {
			readonly kind: "dot";
			readonly turn: OutlineTurn;
	  }
	| {
			readonly kind: "group";
			readonly id: string;
			readonly startIndex: number;
			readonly endIndex: number;
			readonly startTimestamp?: number;
			readonly endTimestamp?: number;
			readonly turns: readonly OutlineTurn[];
	  };

/** 至少几轮对话才展示竖轨。 */
export const OUTLINE_MIN_ITEMS = 2;

/** 竖轨底部保持独立圆点的最近轮次数。 */
export const OUTLINE_RECENT_LIMIT = 20;

/** 早期轮次折叠为竖胶囊时每组包含的轮次数。 */
export const OUTLINE_GROUP_SIZE = 20;

/** 预览里用户提问最多保留的字数。 */
const PROMPT_MAX_CHARS = 120;

/** 预览里助手回复最多保留的字数。 */
const REPLY_MAX_CHARS = 180;

/** 这份对话有没有要画的导航。 */
export function outlineIsActive(items: readonly { key: string }[]): boolean {
	return items.length >= OUTLINE_MIN_ITEMS;
}

/** 已提取过的用户提问摘要缓存（历史条目引用不变时直接命中）。 */
const promptTextCache = new WeakMap<TranscriptItem, string>();
/** 已提取过的助手回复摘要缓存（历史条目引用不变时直接命中）。 */
const replyTextCache = new WeakMap<TranscriptItem, string>();

/** 提取渲染条目中的纯文本并截断；达到 `maxChars + 1` 个非空折叠字符时立即中止，避免扫描整篇长文。 */
function textOfItem(item: TranscriptItem, maxChars: number): string {
	const cache =
		maxChars === PROMPT_MAX_CHARS
			? promptTextCache
			: maxChars === REPLY_MAX_CHARS
				? replyTextCache
				: undefined;
	const cached = cache?.get(item);
	if (cached !== undefined) {
		return cached;
	}
	let result = "";
	let pendingSpace = false;
	let truncated = false;
	outer: for (let partIndex = 0; partIndex < item.parts.length; partIndex += 1) {
		const part = item.parts[partIndex];
		if (part === undefined || part.kind !== "text") {
			continue;
		}
		if (result.length > 0) {
			pendingSpace = true;
		}
		const source = part.text;
		for (let i = 0; i < source.length; i += 1) {
			const code = source.charCodeAt(i);
			const isSpace =
				code === 32 ||
				code === 9 ||
				code === 10 ||
				code === 13 ||
				code === 11 ||
				code === 12 ||
				code === 160 ||
				(code > 127 && /\s/.test(source[i] ?? ""));
			if (isSpace) {
				if (result.length > 0) {
					pendingSpace = true;
				}
				continue;
			}
			if (pendingSpace) {
				if (result.length >= maxChars) {
					truncated = true;
					break outer;
				}
				result += " ";
				pendingSpace = false;
			}
			if (result.length >= maxChars) {
				truncated = true;
				break outer;
			}
			result += source[i] ?? "";
		}
	}
	const summary = truncated ? `${result}…` : result;
	cache?.set(item, summary);
	return summary;
}

/** 从渲染条目中提取兼容旧版的简化列表。 */
export function outlinePrompts(
	items: readonly TranscriptItem[],
	fallback: (index: number) => string = (index) => `第 ${index} 条消息`,
): OutlinePrompt[] {
	return extractOutlineTurnsFromItems(items, fallback).map((turn) => ({
		key: turn.key,
		preview: turn.prompt,
	}));
}

/** 从当前内存渲染条目中提取含助手回复摘要与时间戳的轮次列表。 */
export function extractOutlineTurnsFromItems(
	items: readonly TranscriptItem[],
	fallback: (index: number) => string = (index) => `第 ${index} 条消息`,
): OutlineTurn[] {
	const turns: {
		key: string;
		index: number;
		prompt: string;
		reply?: string;
		timestamp?: number;
		loaded: boolean;
	}[] = [];
	for (const item of items) {
		if (item.kind !== "message") {
			continue;
		}
		if (item.role === "user") {
			const key = item.entryId ?? item.id;
			const index = turns.length + 1;
			turns.push({
				key,
				index,
				prompt: textOfItem(item, PROMPT_MAX_CHARS) || fallback(index),
				...(item.startedAt === undefined ? {} : { timestamp: item.startedAt }),
				loaded: true,
			});
			continue;
		}
		if (item.role === "assistant" && turns.length > 0) {
			const current = turns[turns.length - 1];
			if (current !== undefined && current.reply === undefined) {
				const snippet = textOfItem(item, REPLY_MAX_CHARS);
				if (snippet.length > 0) {
					current.reply = snippet;
				}
			}
		}
	}
	return turns;
}

/**
 * 合并服务端轻量大纲与当前内存渲染条目。
 *
 * 有服务端大纲时以它为全量底座，标记每轮是否已在内存中，并补上尚未入大纲的尾部实时轮次；
 * 无服务端大纲时直接退回纯前端提取。
 */
export function mergeOutlineTurns(
	serverTurns: readonly SessionOutlineTurn[] | undefined,
	liveItems: readonly TranscriptItem[],
	fallback: (index: number) => string = (index) => `第 ${index} 条消息`,
): OutlineTurn[] {
	const liveTurns = extractOutlineTurnsFromItems(liveItems, fallback);
	if (serverTurns === undefined || serverTurns.length === 0) {
		return liveTurns;
	}
	const liveByKey = new Map<string, OutlineTurn>();
	for (const turn of liveTurns) {
		liveByKey.set(turn.key, turn);
	}
	const seenKeys = new Set<string>();
	const merged: OutlineTurn[] = serverTurns.map((turn, idx) => {
		seenKeys.add(turn.entryId);
		const live = liveByKey.get(turn.entryId);
		const prompt = turn.prompt || live?.prompt || fallback(idx + 1);
		const reply = turn.reply ?? live?.reply;
		const timestamp = turn.timestamp ?? live?.timestamp;
		return {
			key: turn.entryId,
			index: idx + 1,
			prompt,
			...(reply === undefined ? {} : { reply }),
			...(timestamp === undefined ? {} : { timestamp }),
			loaded: live !== undefined,
		};
	});
	for (const live of liveTurns) {
		if (seenKeys.has(live.key)) {
			continue;
		}
		merged.push({
			...live,
			index: merged.length + 1,
			loaded: true,
		});
	}
	return merged;
}

/**
 * 将轮次清单分组：最近 `recentLimit` 轮保持独立圆点，更早轮次按每 `groupSize` 轮折成竖胶囊。
 */
export function groupOutlineTurns(
	turns: readonly OutlineTurn[],
	recentLimit: number = OUTLINE_RECENT_LIMIT,
	groupSize: number = OUTLINE_GROUP_SIZE,
): OutlineRailNode[] {
	if (turns.length <= recentLimit) {
		return turns.map((turn) => ({ kind: "dot", turn }));
	}
	const splitAt = turns.length - recentLimit;
	const nodes: OutlineRailNode[] = [];
	const safeGroupSize = Math.max(1, Math.trunc(groupSize));
	for (let start = 0; start < splitAt; start += safeGroupSize) {
		const end = Math.min(splitAt, start + safeGroupSize);
		const slice = turns.slice(start, end);
		const first = slice[0];
		const last = slice[slice.length - 1];
		if (first === undefined || last === undefined) {
			continue;
		}
		const timestamps = slice.map((item) => item.timestamp).filter((ts): ts is number => ts !== undefined);
		nodes.push({
			kind: "group",
			id: `group:${first.index}-${last.index}`,
			startIndex: first.index,
			endIndex: last.index,
			...(timestamps.length > 0 ? { startTimestamp: timestamps[0], endTimestamp: timestamps.at(-1) } : {}),
			turns: slice,
		});
	}
	for (let index = splitAt; index < turns.length; index += 1) {
		const turn = turns[index];
		if (turn !== undefined) {
			nodes.push({ kind: "dot", turn });
		}
	}
	return nodes;
}

/** 把毫秒时间戳格式化为 `HH:mm`。 */
export function formatOutlineTime(timestamp?: number): string {
	if (timestamp === undefined || !Number.isFinite(timestamp)) {
		return "";
	}
	const date = new Date(timestamp);
	const hours = String(date.getHours()).padStart(2, "0");
	const minutes = String(date.getMinutes()).padStart(2, "0");
	return `${hours}:${minutes}`;
}

/** 把分组起止时间格式化为 Antigravity 风格的紧凑时段标题。 */
export function formatOutlineGroupRange(
	startTimestamp: number | undefined,
	endTimestamp: number | undefined,
	locale = "zh-CN",
): string {
	if (startTimestamp === undefined || !Number.isFinite(startTimestamp)) {
		return "";
	}
	const dateFormatter = new Intl.DateTimeFormat(locale, {
		month: "short",
		day: "numeric",
		weekday: "short",
	});
	const dateLabel = dateFormatter.format(new Date(startTimestamp));
	const startTime = formatOutlineTime(startTimestamp);
	const endTime = formatOutlineTime(endTimestamp);
	if (endTime.length === 0 || endTime === startTime) {
		return `${dateLabel}，${startTime}`;
	}
	return `${dateLabel}，${startTime} – ${endTime}`;
}

/**
 * 基于可见轮次集合判定当前高亮下标（对齐 Antigravity `IntersectionObserver` 模型）。
 *
 * - 若存在点选锁定 `pinnedIndex` 且仍在可见集合内，则保持锁定避免被底部钳位或微调覆盖；
 * - 贴底时取可见集合里最新的轮次；其余情况取最顶部的轮次。
 */
export function selectVisibleOutlineIndex(
	visibleIndices: Iterable<number>,
	options: { readonly isAtBottom: boolean; readonly pinnedIndex?: number | null },
): number | null {
	let min: number | null = null;
	let max: number | null = null;
	let hasPinned = false;
	const pinned = options.pinnedIndex;
	for (const index of visibleIndices) {
		if (!Number.isFinite(index) || index < 0) {
			continue;
		}
		if (pinned !== undefined && pinned !== null && index === pinned) {
			hasPinned = true;
		}
		if (min === null || index < min) {
			min = index;
		}
		if (max === null || index > max) {
			max = index;
		}
	}
	if (min === null || max === null) {
		return null;
	}
	if (hasPinned && pinned !== undefined && pinned !== null) {
		return pinned;
	}
	return options.isAtBottom ? max : min;
}

/** 竖轨高亮切换的边界滞回像素，避免滚动或布局微抖时在相邻两轮之间反复闪烁。 */
export const OUTLINE_ACTIVE_HYSTERESIS_PX = 24;

/**
 * 视口上沿所在的轮次（二分 + `hint` 命中 + 边界滞回）。
 */
export function activeOutlineIndex(
	count: number,
	topOf: (index: number) => number | undefined,
	viewportTop: number,
	hint?: number | null,
	hysteresis = 0,
): number | null {
	if (hint !== undefined && hint !== null && hint >= 0 && hint < count) {
		const here = topOf(hint);
		const next = hint + 1;
		const nextTop = next < count ? topOf(next) : undefined;
		const hereOk = here !== undefined && Number.isFinite(here) && here <= viewportTop + hysteresis;
		const nextOk = nextTop === undefined || !Number.isFinite(nextTop) || nextTop > viewportTop - hysteresis;
		if (hereOk && nextOk) {
			return hint;
		}
	}
	let end = count - 1;
	while (end >= 0) {
		const top = topOf(end);
		if (top !== undefined && Number.isFinite(top)) {
			break;
		}
		end -= 1;
	}
	if (end < 0) {
		return null;
	}
	let low = 0;
	let high = end;
	let active = -1;
	while (low <= high) {
		const middle = (low + high) >> 1;
		const top = topOf(middle);
		if (top === undefined || !Number.isFinite(top)) {
			return scanActiveOutlineIndex(end, topOf, viewportTop);
		}
		if (top <= viewportTop) {
			active = middle;
			low = middle + 1;
		} else {
			high = middle - 1;
		}
	}
	return Math.max(0, active);
}

function scanActiveOutlineIndex(
	end: number,
	topOf: (index: number) => number | undefined,
	viewportTop: number,
): number {
	let active = 0;
	let hasPosition = false;
	for (let index = 0; index <= end; index += 1) {
		const top = topOf(index);
		if (top === undefined || !Number.isFinite(top)) {
			continue;
		}
		hasPosition = true;
		if (top <= viewportTop) {
			active = index;
		}
	}
	return hasPosition ? active : 0;
}

/** 兼容既有测试导出的放大半径与衰减函数（新样式不再使用放大镜）。 */
export const OUTLINE_MAGNIFY_RADIUS = 3;

export function outlineTickMagnification(distance: number): number {
	const gap = Math.abs(distance);
	if (!Number.isFinite(gap) || gap >= OUTLINE_MAGNIFY_RADIUS) {
		return 0;
	}
	return (1 + Math.cos((Math.PI * gap) / OUTLINE_MAGNIFY_RADIUS)) / 2;
}

const HOVER_ACTIVATION_DELAY_MS = 120;
const HORIZONTAL_TRANSIT_PX = 4;

export interface OutlineHoverIntent {
	enter(point: { x: number; y: number }): void;
	pointAt(index: number): void;
	move(point: { x: number; y: number }): void;
	leave(): void;
	dispose(): void;
}

/** 悬浮意图判定：首次进入延迟展开，展开后切换即时跟随。 */
export function createOutlineHoverIntent(input: {
	activate: (index: number | null) => void;
	schedule: (callback: () => void, delayMs: number) => number;
	cancel: (timerId: number) => void;
}): OutlineHoverIntent {
	let timerId: number | null = null;
	let candidateIndex: number | null = null;
	let anchor: { x: number; y: number } | null = null;
	let active = false;

	function cancelTimer(): void {
		if (timerId === null) {
			return;
		}
		input.cancel(timerId);
		timerId = null;
	}

	function scheduleActivation(): void {
		if (candidateIndex === null) {
			return;
		}
		cancelTimer();
		timerId = input.schedule(() => {
			timerId = null;
			active = true;
			if (candidateIndex !== null) {
				input.activate(candidateIndex);
			}
		}, HOVER_ACTIVATION_DELAY_MS);
	}

	return {
		enter(point) {
			anchor = point;
		},
		pointAt(index) {
			candidateIndex = index;
			if (active) {
				input.activate(index);
				return;
			}
			if (timerId !== null) {
				return;
			}
			scheduleActivation();
		},
		move(point) {
			if (active || anchor === null) {
				return;
			}
			const deltaX = point.x - anchor.x;
			const deltaY = point.y - anchor.y;
			if (Math.abs(deltaY) >= Math.abs(deltaX)) {
				anchor = point;
				return;
			}
			if (Math.abs(deltaX) < HORIZONTAL_TRANSIT_PX) {
				return;
			}
			anchor = point;
			scheduleActivation();
		},
		leave() {
			cancelTimer();
			candidateIndex = null;
			anchor = null;
			active = false;
			input.activate(null);
		},
		dispose() {
			cancelTimer();
			candidateIndex = null;
			anchor = null;
			active = false;
		},
	};
}
