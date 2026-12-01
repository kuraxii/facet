/**
 * Pi 运行时的结构化上下文持久化与模型注入桥接。
 *
 * 用户消息正文在会话文件和界面历史中始终保持干净原文；`refs` 与图片身份对照表随
 * `facet:context` 自定义条目落在同一分支树下，只在真正调用模型前的 `context` 钩子里按
 * 当前模型视觉能力动态编译为 `<facet_context>` 并置入发往模型的消息副本。
 */
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { ImageContent } from "@earendil-works/pi-ai";
import type { InlineExtension, SessionEntry } from "@earendil-works/pi-coding-agent";
import type { ContextRef, Entry, InputBlock, Message, TextMention } from "@facet/protocol";
import { collectFileStatsForRefs, type FileLineMeta } from "./file-stat.ts";
import { compileTurnContext, extractImageIdentities, type ImageIdentity } from "./turn-context.ts";

/** 写入 Pi 分支树的结构化上下文条目类型名。 */
export const FACET_CONTEXT_ENTRY_TYPE = "facet:context";

/** 随 `facet:context` 条目落盘及运行态流转的结构化上下文载荷（不含图片字节）。 */
export interface TurnContextPayload {
	/** 结构化引用列表 */
	readonly refs?: readonly ContextRef[];
	/** 正文中与 `refs` 绑定的 UTF-16 偏移区间 */
	readonly mentions?: readonly TextMention[];
	/** 与用户消息里图片块按位置对应的标识对照表 */
	readonly images?: readonly ImageIdentity[];
}

/** 落盘的 `facet:context` 条目数据。 */
export interface StoredTurnContext extends TurnContextPayload {
	/** 该上下文所附着的用户消息条目 id */
	readonly targetEntryId: string;
}

/** 运行期尚未落盘、用于跨 `structuredClone` 对齐的在途用户消息上下文条目。 */
export interface InFlightTurnContextEntry {
	/** 原始用户消息对象引用（未克隆时直接命中） */
	readonly message: object;
	/** 消息时间戳（克隆后保持不变） */
	readonly timestamp: number | undefined;
	/** 消息剥离后的纯文本内容（同时间戳时消歧） */
	readonly rawText: string;
	/** 关联的结构化上下文载荷 */
	readonly payload: TurnContextPayload;
}

function isNonEmptyPayload(payload: TurnContextPayload | undefined): payload is TurnContextPayload {
	if (payload === undefined) {
		return false;
	}
	return (
		(payload.refs !== undefined && payload.refs.length > 0) ||
		(payload.mentions !== undefined && payload.mentions.length > 0) ||
		(payload.images !== undefined && payload.images.length > 0)
	);
}

/** 从图片、引用与正文偏移构造标准载荷；全为空时返回 undefined。 */
export function buildTurnContextPayload(
	refs: readonly ContextRef[] | undefined,
	images: readonly ImageIdentity[] | undefined,
	mentions?: readonly TextMention[],
): TurnContextPayload | undefined {
	const cleanRefs = refs !== undefined && refs.length > 0 ? [...refs] : undefined;
	const cleanMentions = mentions !== undefined && mentions.length > 0 ? [...mentions] : undefined;
	const cleanImages = extractImageIdentities(images);
	const payload: TurnContextPayload = {
		...(cleanRefs === undefined ? {} : { refs: cleanRefs }),
		...(cleanMentions === undefined ? {} : { mentions: cleanMentions }),
		...(cleanImages === undefined ? {} : { images: cleanImages }),
	};
	return isNonEmptyPayload(payload) ? payload : undefined;
}

function parseTextMentions(raw: unknown): TextMention[] | undefined {
	if (!Array.isArray(raw)) {
		return undefined;
	}
	const list: TextMention[] = [];
	for (const item of raw) {
		if (typeof item !== "object" || item === null) {
			continue;
		}
		const record = item as Record<string, unknown>;
		if (
			typeof record.start === "number" &&
			typeof record.end === "number" &&
			typeof record.refId === "string" &&
			record.refId.length > 0 &&
			Number.isInteger(record.start) &&
			Number.isInteger(record.end) &&
			record.start >= 0 &&
			record.end > record.start
		) {
			list.push({ start: record.start, end: record.end, refId: record.refId });
		}
	}
	return list.length > 0 ? list : undefined;
}

function parseImageIdentities(raw: unknown): ImageIdentity[] | undefined {
	if (!Array.isArray(raw)) {
		return undefined;
	}
	const list: ImageIdentity[] = [];
	for (const item of raw) {
		if (typeof item !== "object" || item === null) {
			list.push({});
			continue;
		}
		const record = item as Record<string, unknown>;
		const id = typeof record.id === "string" && record.id.length > 0 ? record.id : undefined;
		const name = typeof record.name === "string" && record.name.length > 0 ? record.name : undefined;
		list.push({
			...(id === undefined ? {} : { id }),
			...(name === undefined ? {} : { name }),
		});
	}
	return list.length > 0 ? list : undefined;
}

/** 从活动分支的 `custom` 条目扫描出 `userEntryId -> StoredTurnContext` 映射。 */
export function readTurnContextByEntryId(
	branch: readonly SessionEntry[],
): ReadonlyMap<string, StoredTurnContext> {
	const map = new Map<string, StoredTurnContext>();
	for (const entry of branch) {
		if (entry.type !== "custom" || entry.customType !== FACET_CONTEXT_ENTRY_TYPE) {
			continue;
		}
		if (typeof entry.data !== "object" || entry.data === null) {
			continue;
		}
		const record = entry.data as Record<string, unknown>;
		if (typeof record.targetEntryId !== "string" || record.targetEntryId.length === 0) {
			continue;
		}
		const refs = Array.isArray(record.refs) ? (record.refs as ContextRef[]) : undefined;
		const mentions = parseTextMentions(record.mentions);
		const images = parseImageIdentities(record.images);
		if (!isNonEmptyPayload({ refs, mentions, images })) {
			continue;
		}
		map.set(record.targetEntryId, {
			targetEntryId: record.targetEntryId,
			...(refs !== undefined && refs.length > 0 ? { refs } : {}),
			...(mentions !== undefined ? { mentions } : {}),
			...(images !== undefined ? { images } : {}),
		});
	}
	return map;
}

/** 将结构化引用与图片身份合并到对外投影的 `UserMessage`（只改输出副本，不改原始消息）。 */
export function attachTurnContextToMessage(
	message: Message,
	context: TurnContextPayload | undefined,
): Message {
	if (message.role !== "user" || !isNonEmptyPayload(context)) {
		return message;
	}
	let nextContent: InputBlock[] = message.content;
	if (context.images !== undefined && context.images.length > 0) {
		let imageIndex = 0;
		nextContent = message.content.map((block) => {
			if (block.type !== "image") {
				return block;
			}
			const identity = context.images?.[imageIndex];
			imageIndex += 1;
			if (identity === undefined || (identity.id === undefined && identity.name === undefined)) {
				return block;
			}
			return {
				...block,
				...(identity.id !== undefined ? { id: identity.id } : {}),
				...(identity.name !== undefined ? { name: identity.name } : {}),
			};
		});
	}
	return {
		...message,
		content: nextContent,
		...(context.refs !== undefined && context.refs.length > 0 ? { refs: [...context.refs] } : {}),
		...(context.mentions !== undefined && context.mentions.length > 0
			? { mentions: [...context.mentions] }
			: {}),
	};
}

/** 将分支上的 `facet:context` 元数据补齐到对应的对外 `Entry`。 */
export function attachTurnContextToEntry(
	entry: Entry,
	byEntryId: ReadonlyMap<string, StoredTurnContext>,
): Entry {
	if (entry.kind !== "message" || entry.message?.role !== "user") {
		return entry;
	}
	const context = byEntryId.get(entry.id);
	if (context === undefined) {
		return entry;
	}
	return {
		...entry,
		message: attachTurnContextToMessage(entry.message, context),
	};
}

export function rawUserTextOf(content: unknown): string {
	if (typeof content === "string") {
		return content;
	}
	if (!Array.isArray(content)) {
		return "";
	}
	return content
		.map((block) =>
			typeof block === "object" && block !== null && (block as { type?: unknown }).type === "text"
				? String((block as { text?: unknown }).text ?? "")
				: "",
		)
		.join("\n");
}

function rawImageBlocksOf(content: unknown): ImageContent[] {
	if (!Array.isArray(content)) {
		return [];
	}
	return content.filter(
		(block): block is ImageContent =>
			typeof block === "object" && block !== null && (block as { type?: unknown }).type === "image",
	);
}

function findUnclaimedInFlight(
	message: Extract<AgentMessage, { role: "user" }>,
	inFlightEntries: readonly InFlightTurnContextEntry[] | undefined,
	claimedIndices: Set<number>,
): TurnContextPayload | undefined {
	if (inFlightEntries === undefined || inFlightEntries.length === 0) {
		return undefined;
	}
	const msgTimestamp = typeof message.timestamp === "number" ? message.timestamp : undefined;
	const msgText = rawUserTextOf(message.content);
	for (let idx = inFlightEntries.length - 1; idx >= 0; idx -= 1) {
		if (claimedIndices.has(idx)) {
			continue;
		}
		const entry = inFlightEntries[idx];
		if (entry === undefined) {
			continue;
		}
		const matched =
			entry.message === message ||
			(entry.timestamp !== undefined &&
				msgTimestamp !== undefined &&
				entry.timestamp === msgTimestamp &&
				entry.rawText === msgText) ||
			((entry.timestamp === undefined || msgTimestamp === undefined) && entry.rawText === msgText);
		if (matched) {
			claimedIndices.add(idx);
			return entry.payload;
		}
	}
	return undefined;
}

/**
 * 将 `event.messages` 里的 `user` 消息按对象引用或时间戳子序列对齐到持久化分支条目。
 *
 * 压缩会丢弃分支前缀并前置摘要，保持相对顺序从后向前对齐在重放、分叉与压缩后依然成立；
 * 扩展框架会在调用 `context` 钩子前对 `messages` 做 `structuredClone`，因此在途消息按
 * 引用失效时退回时间戳 + 原文匹配 `inFlightEntries`。
 */
function matchBranchContextsForMessages(
	messages: readonly AgentMessage[],
	branch: readonly SessionEntry[],
	byEntryId: ReadonlyMap<string, StoredTurnContext>,
	inFlightByMessage?: WeakMap<object, TurnContextPayload>,
	inFlightEntries?: readonly InFlightTurnContextEntry[],
): Map<number, TurnContextPayload> {
	const result = new Map<number, TurnContextPayload>();
	if (
		byEntryId.size === 0 &&
		inFlightByMessage === undefined &&
		(inFlightEntries === undefined || inFlightEntries.length === 0)
	) {
		return result;
	}

	const userEntries: Array<{ entryId: string; messageObj: object; timestamp: number }> = [];
	for (const entry of branch) {
		if (entry.type !== "message") {
			continue;
		}
		const msg = entry.message as unknown as { role?: unknown; timestamp?: unknown };
		if (msg.role === "user") {
			userEntries.push({
				entryId: entry.id,
				messageObj: msg,
				timestamp: typeof msg.timestamp === "number" ? msg.timestamp : 0,
			});
		}
	}

	let searchEnd = userEntries.length;
	const claimedInFlight = new Set<number>();
	for (let msgIndex = messages.length - 1; msgIndex >= 0; msgIndex -= 1) {
		const message = messages[msgIndex];
		if (message === undefined || message.role !== "user") {
			continue;
		}
		const inFlight = inFlightByMessage?.get(message);
		if (inFlight !== undefined) {
			result.set(msgIndex, inFlight);
			continue;
		}
		let matchedEntryId: string | undefined;
		for (let candidate = searchEnd - 1; candidate >= 0; candidate -= 1) {
			const entry = userEntries[candidate];
			if (entry === undefined) {
				continue;
			}
			if (entry.messageObj === message || entry.timestamp === message.timestamp) {
				matchedEntryId = entry.entryId;
				searchEnd = candidate;
				break;
			}
		}
		if (matchedEntryId !== undefined) {
			const stored = byEntryId.get(matchedEntryId);
			if (stored !== undefined) {
				result.set(msgIndex, stored);
				continue;
			}
		}
		const clonedInFlight = findUnclaimedInFlight(message, inFlightEntries, claimedInFlight);
		if (clonedInFlight !== undefined) {
			result.set(msgIndex, clonedInFlight);
		}
	}
	return result;
}

/**
 * 为送往 LLM 的 `messages` 动态注入 `<facet_context>` 信封。
 *
 * 只返回浅拷贝过的新消息列表，绝不修改 `event.messages` 里的原对象，因此不会污染会话文件。
 * 若当前模型不支持图片输入，会把对应引用自动投影成 `image-status="missing"`。
 */
export function injectTurnContextMessages(input: {
	messages: readonly AgentMessage[];
	branch: readonly SessionEntry[];
	supportsImages: boolean;
	fileStats?: ReadonlyMap<string, FileLineMeta>;
	inFlightByMessage?: WeakMap<object, TurnContextPayload>;
	inFlightEntries?: readonly InFlightTurnContextEntry[];
}): AgentMessage[] | undefined {
	const byEntryId = readTurnContextByEntryId(input.branch);
	const matched = matchBranchContextsForMessages(
		input.messages,
		input.branch,
		byEntryId,
		input.inFlightByMessage,
		input.inFlightEntries,
	);
	if (matched.size === 0) {
		return undefined;
	}

	let changed = false;
	const next = input.messages.map((message, index) => {
		const payload = matched.get(index);
		if (payload === undefined || message.role !== "user") {
			return message;
		}
		const rawText = rawUserTextOf(message.content);
		const imageBlocks = rawImageBlocksOf(message.content);
		const effectiveImages =
			input.supportsImages && payload.images !== undefined ? payload.images.slice(0, imageBlocks.length) : [];
		const compiled = compileTurnContext({
			text: rawText,
			refs: payload.refs,
			mentions: payload.mentions,
			images: effectiveImages,
			fileStats: input.fileStats,
		});
		if (compiled.text === rawText) {
			return message;
		}
		changed = true;
		const textBlock = compiled.text.length > 0 ? [{ type: "text" as const, text: compiled.text }] : [];
		return {
			...message,
			content: [...textBlock, ...imageBlocks],
		} as AgentMessage;
	});

	return changed ? next : undefined;
}

/** 单个 Pi 会话内的结构化上下文观察器与注入扩展。 */
export interface TurnContextObserver {
	readonly extension: InlineExtension;
	/** 登记一条尚未落盘或刚进入 `message_start` 的用户消息上下文 */
	bindInFlight(message: object, payload: TurnContextPayload): void;
	/** 在 `facet:context` 落盘后解除对应的在途记录 */
	unbindInFlight?(message: object): void;
}

/** 创建随单条 Pi 会话生命周期共生的结构化上下文注入扩展。 */
export function createTurnContextObserver(): TurnContextObserver {
	const inFlightByMessage = new WeakMap<object, TurnContextPayload>();
	const inFlightEntries: InFlightTurnContextEntry[] = [];
	return {
		bindInFlight(message: object, payload: TurnContextPayload): void {
			inFlightByMessage.set(message, payload);
			const existingIndex = inFlightEntries.findIndex((item) => item.message === message);
			const raw = message as { timestamp?: unknown; content?: unknown };
			const nextEntry: InFlightTurnContextEntry = {
				message,
				timestamp: typeof raw.timestamp === "number" ? raw.timestamp : undefined,
				rawText: rawUserTextOf(raw.content),
				payload,
			};
			if (existingIndex >= 0) {
				inFlightEntries[existingIndex] = nextEntry;
			} else {
				inFlightEntries.push(nextEntry);
			}
		},
		unbindInFlight(message: object): void {
			inFlightByMessage.delete(message);
			for (let idx = inFlightEntries.length - 1; idx >= 0; idx -= 1) {
				if (inFlightEntries[idx]?.message === message) {
					inFlightEntries.splice(idx, 1);
				}
			}
		},
		extension: {
			name: "facet-turn-context",
			builtin: true,
			replaceable: false,
			factory(pi) {
				pi.on("context", async (event, ctx) => {
					const supportsImages = ctx.model?.input.includes("image") ?? true;
					const branch = ctx.sessionManager.getBranch();
					const byEntryId = readTurnContextByEntryId(branch);
					const matched = matchBranchContextsForMessages(
						event.messages,
						branch,
						byEntryId,
						inFlightByMessage,
						inFlightEntries,
					);
					const allRefs: ContextRef[] = [];
					for (const payload of matched.values()) {
						if (payload.refs !== undefined) {
							allRefs.push(...payload.refs);
						}
					}
					const fileStats = allRefs.some((ref) => ref.kind === "file" || ref.kind === "file-comment")
						? await collectFileStatsForRefs(allRefs, ctx.cwd)
						: undefined;
					const injected = injectTurnContextMessages({
						messages: event.messages,
						branch,
						supportsImages,
						...(fileStats === undefined ? {} : { fileStats }),
						inFlightByMessage,
						inFlightEntries,
					});
					if (injected !== undefined) {
						return { messages: injected };
					}
					return undefined;
				});
			},
		},
	};
}
