/**
 * 输入区草稿、引用快照与图片标识的纯逻辑。
 *
 * 不依赖 React：草稿文本读写、跨重启清理悬空 `imageId`、图片标识生成都收敛在这里，便于单测。
 */
import type { ContextRef, TextMention } from "@facet/protocol";
import type { ScopedStorage } from "../local-storage.ts";

/** 草稿正文在本地保存的键 */
export const DRAFTS_KEY = "facet.drafts";
/** 草稿结构化引用在本地保存的键（不含图片字节） */
export const DRAFT_REFS_KEY = "facet.draftRefs";
/** 草稿正文内联引用偏移表在本地保存的键 */
export const DRAFT_MENTIONS_KEY = "facet.draftMentions";
/** 还没打开会话时草稿用的键 */
export const NEW_DRAFT_KEY = "__new__";
/** 草稿写入持久化存储的防抖间隔，避免每次击键整表同步序列化 */
export const DRAFT_SAVE_DEBOUNCE_MS = 250;

/** 从历史消息还原且未带原始文件名时按媒体类型编一个扩展名匹配的默认名。 */
export function restoredImageName(mimeType: string): string {
	return `restored.${mimeType.slice(mimeType.indexOf("/") + 1)}`;
}

/** 生成一张待发图片的稳定标识。 */
export function draftImageId(): string {
	return `img_${Math.random().toString(36).slice(2, 10)}`;
}

/** 取回浏览器宿主提供的持久化存储（Node/测试环境缺省返回 undefined）。 */
export function defaultDraftStorage(): Storage | undefined {
	try {
		return typeof globalThis.localStorage === "object" ? globalThis.localStorage : undefined;
	} catch {
		return undefined;
	}
}

/** 读出保存的各会话草稿正文；读不懂时当作没有草稿。 */
export function readDrafts(storage: ScopedStorage | undefined): Record<string, string> {
	const reader = storage ?? defaultDraftStorage();
	try {
		const parsed: unknown = JSON.parse(reader?.getItem(DRAFTS_KEY) ?? "{}");
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
			return {};
		}
		return Object.fromEntries(
			Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
		);
	} catch {
		return {};
	}
}

/** 把各会话草稿正文写回持久化存储；全部为空时移除键。 */
export function writeDrafts(storage: ScopedStorage | undefined, drafts: Record<string, string>): void {
	const writer = storage ?? defaultDraftStorage();
	if (writer === undefined) {
		return;
	}
	if (Object.keys(drafts).length === 0) {
		writer.removeItem(DRAFTS_KEY);
		return;
	}
	writer.setItem(DRAFTS_KEY, JSON.stringify(drafts));
}

/**
 * 清理不能随纯文本持久化跨重启复原的图片绑定字段。
 *
 * 待发图片字节不进 localStorage；重启后旧 `imageId` 对应的图已经不存在，这里去掉 `imageId`
 * 与相对截图坐标 `region`，避免用户重启应用发出去时冒出无意义的 `image-status="missing"`。
 */
export function stripUnpersistedImageRefs(refs: readonly ContextRef[]): ContextRef[] {
	return refs.map((ref) => {
		if (ref.kind !== "browser-comment" || ref.imageId === undefined) {
			return ref;
		}
		const { imageId: _droppedImage, region: _droppedRegion, ...rest } = ref;
		return rest;
	});
}

/** 读出各会话跨重启保留的结构化引用。 */
export function readPersistedDraftRefs(
	storage: ScopedStorage | undefined,
): Map<string, readonly ContextRef[]> {
	const reader = storage ?? defaultDraftStorage();
	try {
		const parsed: unknown = JSON.parse(reader?.getItem(DRAFT_REFS_KEY) ?? "{}");
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
			return new Map();
		}
		const result = new Map<string, readonly ContextRef[]>();
		for (const [key, value] of Object.entries(parsed)) {
			if (!Array.isArray(value) || value.length === 0) {
				continue;
			}
			const valid = value.filter(
				(item): item is ContextRef =>
					typeof item === "object" && item !== null && typeof (item as { kind?: unknown }).kind === "string",
			);
			if (valid.length > 0) {
				result.set(key, stripUnpersistedImageRefs(valid));
			}
		}
		return result;
	} catch {
		return new Map();
	}
}

/** 将结构化引用写回持久化存储（自动剥掉不能持久化的 `imageId`）。 */
export function writePersistedDraftRefs(
	storage: ScopedStorage | undefined,
	refsByKey: ReadonlyMap<string, readonly ContextRef[]>,
): void {
	const writer = storage ?? defaultDraftStorage();
	if (writer === undefined) {
		return;
	}
	const serializable: Record<string, ContextRef[]> = {};
	for (const [key, refs] of refsByKey.entries()) {
		if (refs.length === 0) {
			continue;
		}
		serializable[key] = stripUnpersistedImageRefs(refs);
	}
	if (Object.keys(serializable).length === 0) {
		writer.removeItem(DRAFT_REFS_KEY);
		return;
	}
	writer.setItem(DRAFT_REFS_KEY, JSON.stringify(serializable));
}

function isValidMentionEntry(item: unknown): item is TextMention {
	if (typeof item !== "object" || item === null) {
		return false;
	}
	const record = item as Record<string, unknown>;
	return (
		typeof record.start === "number" &&
		typeof record.end === "number" &&
		typeof record.refId === "string" &&
		Number.isInteger(record.start) &&
		Number.isInteger(record.end) &&
		record.start >= 0 &&
		record.end > record.start &&
		record.refId.length > 0
	);
}

/** 读出各会话跨重启保留的正文引用偏移表，并按对应草稿文本长度裁剪合法项。 */
export function readPersistedDraftMentions(
	storage: ScopedStorage | undefined,
	drafts: Readonly<Record<string, string>>,
): Map<string, readonly TextMention[]> {
	const reader = storage ?? defaultDraftStorage();
	try {
		const parsed: unknown = JSON.parse(reader?.getItem(DRAFT_MENTIONS_KEY) ?? "{}");
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
			return new Map();
		}
		const result = new Map<string, readonly TextMention[]>();
		for (const [key, value] of Object.entries(parsed)) {
			const text = drafts[key];
			if (text === undefined || !Array.isArray(value) || value.length === 0) {
				continue;
			}
			const valid = value
				.filter((item): item is TextMention => isValidMentionEntry(item) && item.end <= text.length)
				.sort((left, right) => left.start - right.start || left.end - right.end);
			if (valid.length > 0) {
				result.set(key, valid);
			}
		}
		return result;
	} catch {
		return new Map();
	}
}

/** 将各会话正文引用偏移表写回持久化存储；全部为空时移除键。 */
export function writePersistedDraftMentions(
	storage: ScopedStorage | undefined,
	mentionsByKey: ReadonlyMap<string, readonly TextMention[]>,
): void {
	const writer = storage ?? defaultDraftStorage();
	if (writer === undefined) {
		return;
	}
	const serializable: Record<string, readonly TextMention[]> = {};
	for (const [key, list] of mentionsByKey.entries()) {
		if (list.length > 0) {
			serializable[key] = list;
		}
	}
	if (Object.keys(serializable).length === 0) {
		writer.removeItem(DRAFT_MENTIONS_KEY);
		return;
	}
	writer.setItem(DRAFT_MENTIONS_KEY, JSON.stringify(serializable));
}

/**
 * 将一段前置文本（如队列回收/followUp 文本及其自带 `mentions`）与当前草稿按 `\n\n` 拼合，
 * 并同步平移前后两段的 `mentions` 偏移。
 */
export function prependDraftWithMentions(
	prependedItems: ReadonlyArray<{ readonly text: string; readonly mentions?: readonly TextMention[] }>,
	currentText: string,
	currentMentions: readonly TextMention[],
): { readonly text: string; readonly mentions: TextMention[] } {
	const parts: string[] = [];
	const mergedMentions: TextMention[] = [];
	let offset = 0;

	for (const item of prependedItems) {
		if (item.text.length === 0) {
			continue;
		}
		if (parts.length > 0) {
			offset += 2;
		}
		if (item.mentions !== undefined) {
			for (const mention of item.mentions) {
				mergedMentions.push({
					start: mention.start + offset,
					end: mention.end + offset,
					refId: mention.refId,
				});
			}
		}
		parts.push(item.text);
		offset += item.text.length;
	}

	if (parts.length === 0) {
		return { text: currentText, mentions: [...currentMentions] };
	}
	if (currentText.trim().length === 0) {
		return { text: parts.join("\n\n"), mentions: mergedMentions };
	}
	offset += 2;
	for (const mention of currentMentions) {
		mergedMentions.push({
			start: mention.start + offset,
			end: mention.end + offset,
			refId: mention.refId,
		});
	}
	parts.push(currentText);
	return { text: parts.join("\n\n"), mentions: mergedMentions };
}
