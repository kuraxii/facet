/**
 * 排队消息镜像同步与回收合并的纯逻辑。
 *
 * `pi-coding-agent` 的 `clearQueue()` 只返回纯文本数组且不提供单条移除接口；
 * 这里把带有完整图片附件的本地队列快照与 SDK 文本清单对齐，保证：
 * 1. 已进入模型生成（`message_start`）的插话按真实消耗从队列头移除；
 * 2. 点击撤回或中止回收时尽量保留对应的图片附件，并兜底兼容扩展直接入队的纯文本。
 */
import type { ContextRef, ImageBlock, TextMention } from "@facet/protocol";

/** 排队中的单条用户输入快照（含可选图片附件、结构化引用及正文偏移表）。 */
export interface QueuedMessageItem {
	readonly text: string;
	readonly images?: ImageBlock[];
	readonly refs?: readonly ContextRef[];
	readonly mentions?: readonly TextMention[];
}

/**
 * 根据 SDK 当前仍待发送的文本顺序，把本地镜像队列对齐到最新状态。
 *
 * `pi-coding-agent` 在每条排队消息开始处理时移除对应元素，扩展也可能直接向队列追加文本；
 * 这里按当前活跃列表依次匹配并消耗本地项，未在镜像里找到的条目补成纯文本项。
 */
export function syncSteeringMirror(
	mirror: readonly QueuedMessageItem[],
	activeTexts: readonly string[],
): QueuedMessageItem[] {
	if (activeTexts.length === 0) {
		return [];
	}
	const pool = [...mirror];
	const next: QueuedMessageItem[] = [];
	for (const text of activeTexts) {
		const index = pool.findIndex((item) => item.text === text);
		if (index >= 0) {
			const [matched] = pool.splice(index, 1);
			if (matched !== undefined) {
				next.push(matched);
				continue;
			}
		}
		next.push({ text });
	}
	return next;
}

/**
 * 同步镜像并提取已被 SDK 消费掉的条目，供 `message_start` 逐条认领附件与结构化引用。
 *
 * `pi-coding-agent` 在一轮切换时可能一次取出全部待插话消息（`steeringMode = "all"`），使
 * `getSteeringMessages()` 在首条 `message_start` 前就已清空；因此需要返回本次从镜像里移除的
 * `consumed` 列表，交给发送流按顺序认领。
 */
export function partitionSteeringMirror(
	mirror: readonly QueuedMessageItem[],
	activeTexts: readonly string[],
): { readonly kept: QueuedMessageItem[]; readonly consumed: QueuedMessageItem[] } {
	if (activeTexts.length === 0) {
		return { kept: [], consumed: [...mirror] };
	}
	const remaining = [...mirror];
	const kept: QueuedMessageItem[] = [];
	for (const text of activeTexts) {
		const index = remaining.findIndex((item) => item.text === text);
		if (index >= 0) {
			const [matched] = remaining.splice(index, 1);
			if (matched !== undefined) {
				kept.push(matched);
				continue;
			}
		}
		kept.push({ text });
	}
	return { kept, consumed: remaining };
}

/** 把从 SDK `clearQueue()` 取出的纯文本条目与本地镜像里的图片附件合并。 */
export function mergeClearedSteering(
	mirror: readonly QueuedMessageItem[],
	clearedTexts: readonly string[],
): QueuedMessageItem[] {
	return syncSteeringMirror(mirror, clearedTexts);
}

/** 合并多条排队的后续消息，保持各自正文在 `\n\n` 连接后的 `mentions` 偏移对齐。 */
export function mergeQueuedTurns(items: readonly QueuedMessageItem[]): {
	readonly text: string;
	readonly images: ImageBlock[];
	readonly refs: ContextRef[];
	readonly mentions: TextMention[];
} {
	const textParts: string[] = [];
	const images: ImageBlock[] = [];
	const refs: ContextRef[] = [];
	const mentions: TextMention[] = [];
	let offset = 0;

	for (const item of items) {
		if (item.images !== undefined) {
			images.push(...item.images);
		}
		if (item.refs !== undefined) {
			refs.push(...item.refs);
		}
		if (item.text.length === 0) {
			continue;
		}
		if (textParts.length > 0) {
			offset += 2;
		}
		if (item.mentions !== undefined) {
			for (const mention of item.mentions) {
				mentions.push({
					start: mention.start + offset,
					end: mention.end + offset,
					refId: mention.refId,
				});
			}
		}
		textParts.push(item.text);
		offset += item.text.length;
	}

	return { text: textParts.join("\n\n"), images, refs, mentions };
}
