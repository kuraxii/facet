/**
 * 会话轻量大纲提取与双向历史窗口切片。
 *
 * 直接在原始条目数组（Pi `SessionEntry` 或协议 `Entry`）上扫描与切片，避免为生成几 KB
 * 的大纲索引或定位一个历史窗口而把整条分支转换成完整视图结构。
 */
import type { SessionOutlineTurn } from "@facet/protocol";

/** 大纲中用户提问摘要的最大字符数。 */
export const OUTLINE_PROMPT_MAX_CHARS = 120;

/** 大纲中助手首条回复摘要的最大字符数。 */
export const OUTLINE_REPLY_MAX_CHARS = 180;

/** 最小可读消息结构：兼容 Pi `SessionEntry`（`type`）与协议 `Entry`（`kind`）。 */
export interface OutlineEntryLike {
	readonly id: string;
	readonly type?: string;
	readonly kind?: string;
	readonly timestamp?: string | number;
	readonly message?: {
		readonly role?: string;
		readonly content?: unknown;
		readonly timestamp?: number;
	};
}

/** 双向窗口切片结果。 */
export interface EntriesWindowSlice<T> {
	readonly window: readonly T[];
	readonly olderCursor: string | undefined;
	readonly newerCursor: string | undefined;
	readonly missing: boolean;
}

/** 向更新方向续载一页的切片结果。 */
export interface NewerEntriesSlice<T> {
	readonly window: readonly T[];
	readonly nextCursor: string | undefined;
	readonly missing: boolean;
}

/** 从消息内容中提取合并空白并截断后的纯文本。 */
function extractPlainText(content: unknown, maxChars: number): string {
	let raw = "";
	if (typeof content === "string") {
		raw = content;
	} else if (Array.isArray(content)) {
		const parts: string[] = [];
		for (const block of content) {
			if (
				typeof block === "object" &&
				block !== null &&
				(block as { type?: unknown }).type === "text" &&
				typeof (block as { text?: unknown }).text === "string"
			) {
				parts.push((block as { text: string }).text);
			}
		}
		raw = parts.join(" ");
	}
	const collapsed = raw.replace(/\s+/g, " ").trim();
	return collapsed.length > maxChars ? `${collapsed.slice(0, maxChars)}…` : collapsed;
}

/** 把条目的 ISO 字符串或毫秒数统一成毫秒时间戳。 */
function readTimestamp(entry: OutlineEntryLike): number | undefined {
	const fromMessage = entry.message?.timestamp;
	if (typeof fromMessage === "number" && Number.isFinite(fromMessage)) {
		return fromMessage;
	}
	const fromEntry = entry.timestamp;
	if (typeof fromEntry === "number" && Number.isFinite(fromEntry)) {
		return fromEntry;
	}
	if (typeof fromEntry === "string") {
		const parsed = Date.parse(fromEntry);
		if (Number.isFinite(parsed)) {
			return parsed;
		}
	}
	return undefined;
}

/** 判断条目是否为消息条目（同时兼容 Pi 与 ACP 两种结构）。 */
function isMessageEntry(entry: OutlineEntryLike): boolean {
	return entry.type === "message" || entry.kind === "message";
}

/**
 * 从活动分支条目构建按用户消息分轮的轻量大纲。
 *
 * 每遇到一条用户消息开启新轮次；随后遇到的首条带非空文本的助手消息写入该轮的 `reply`。
 */
export function buildSessionOutline(entries: readonly OutlineEntryLike[]): SessionOutlineTurn[] {
	const turns: {
		entryId: string;
		index: number;
		prompt: string;
		reply?: string;
		timestamp?: number;
	}[] = [];
	for (const entry of entries) {
		if (!isMessageEntry(entry)) {
			continue;
		}
		const role = entry.message?.role;
		if (role === "user") {
			const timestamp = readTimestamp(entry);
			turns.push({
				entryId: entry.id,
				index: turns.length + 1,
				prompt: extractPlainText(entry.message?.content, OUTLINE_PROMPT_MAX_CHARS),
				...(timestamp === undefined ? {} : { timestamp }),
			});
			continue;
		}
		if (role === "assistant" && turns.length > 0) {
			const current = turns[turns.length - 1];
			if (current !== undefined && current.reply === undefined) {
				const snippet = extractPlainText(entry.message?.content, OUTLINE_REPLY_MAX_CHARS);
				if (snippet.length > 0) {
					current.reply = snippet;
				}
			}
		}
	}
	return turns;
}

/** 按锚点条目前后各取若干条，返回窗口切片及双向游标。 */
export function sliceEntriesWindow<T extends { readonly id: string }>(
	entries: readonly T[],
	anchorEntryId: string,
	before: number,
	after: number,
	indexById?: ReadonlyMap<string, number>,
): EntriesWindowSlice<T> {
	const index =
		indexById === undefined
			? entries.findIndex((entry) => entry.id === anchorEntryId)
			: (indexById.get(anchorEntryId) ?? -1);
	if (index < 0) {
		return { window: [], olderCursor: undefined, newerCursor: undefined, missing: true };
	}
	const beforeCount = Math.max(0, Math.trunc(before));
	const afterCount = Math.max(0, Math.trunc(after));
	const start = Math.max(0, index - beforeCount);
	const end = Math.min(entries.length, index + afterCount + 1);
	const window = entries.slice(start, end);
	return {
		window,
		olderCursor: start > 0 ? window[0]?.id : undefined,
		newerCursor: end < entries.length ? window[window.length - 1]?.id : undefined,
		missing: false,
	};
}

/** 从 `cursor` 之后向更新方向截取最多 `limit` 条。 */
export function sliceNewerEntries<T extends { readonly id: string }>(
	entries: readonly T[],
	cursor: string,
	limit: number,
	indexById?: ReadonlyMap<string, number>,
): NewerEntriesSlice<T> {
	const index =
		indexById === undefined
			? entries.findIndex((entry) => entry.id === cursor)
			: (indexById.get(cursor) ?? -1);
	if (index < 0) {
		return { window: [], nextCursor: undefined, missing: true };
	}
	const size = Math.max(1, Math.trunc(limit));
	const start = index + 1;
	const end = Math.min(entries.length, start + size);
	const window = entries.slice(start, end);
	return {
		window,
		nextCursor: end < entries.length ? window[window.length - 1]?.id : undefined,
		missing: false,
	};
}
