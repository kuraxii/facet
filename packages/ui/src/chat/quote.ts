/**
 * 结构化引文构建与 DOM 来源提取（纯函数，不碰组件状态）。
 *
 * 将界面各处（对话消息、终端输出、代码/文档预览）选中的文本规整为 `QuoteRef`，
 * 替代早先向草稿直接拼接 `> ...` 纯文本的做法。
 */
import type { QuoteRef, QuoteSource } from "@facet/protocol";
import { createRefId } from "./mention-refs.ts";

/** 引用最终投递到的输入区归属：主对话或右栏旁路问答。 */
export type QuoteComposerTarget = "main" | "side";

/** 构造一条结构化引文所需的最小参数。 */
export interface QuoteSelectionInput {
	/** 选中的原始文本 */
	readonly text: string;
	/** 来源类别 */
	readonly source: QuoteSource;
	/** 来源里的定位标识（条目 id、终端 id 或文件路径） */
	readonly ref?: string;
	/** 展示用来源名称 */
	readonly label?: string;
}

/** 从界面选区提取出来的完整引文载荷（含目标输入区路由）。 */
export interface QuoteTargetSelection extends QuoteSelectionInput {
	/** 目标输入区 */
	readonly target: QuoteComposerTarget;
}

const VALID_QUOTE_SOURCES: ReadonlySet<string> = new Set(["message", "terminal", "file", "browser"]);

/**
 * 规整选中文本：统一换行符、去掉每行尾随空白与首尾空行，全为空白时返回空串。
 */
export function normalizeQuoteText(text: string): string {
	const lines = text
		.replace(/\r\n?/g, "\n")
		.split("\n")
		.map((line) => line.replace(/\s+$/, ""));
	while (lines.length > 0 && (lines[0] ?? "").length === 0) {
		lines.shift();
	}
	while (lines.length > 0 && (lines[lines.length - 1] ?? "").length === 0) {
		lines.pop();
	}
	return lines.join("\n");
}

/**
 * 由选区文本与来源元数据构建 `QuoteRef`；无有效文本时返回 `undefined`。
 */
export function buildQuoteRef(
	input: QuoteSelectionInput,
	existingIds?: ReadonlySet<string>,
): QuoteRef | undefined {
	const normalized = normalizeQuoteText(input.text);
	if (normalized.length === 0) {
		return undefined;
	}
	const ref = input.ref?.trim();
	const label = input.label?.trim();
	return {
		id: createRefId(existingIds),
		kind: "quote",
		source: input.source,
		...(ref !== undefined && ref.length > 0 ? { ref } : {}),
		...(label !== undefined && label.length > 0 ? { label } : {}),
		text: normalized,
	};
}

/**
 * 从选区所在的 DOM 节点向上查找最近的可引用容器，提取来源元数据与目标输入区。
 */
export function extractQuoteSourceFromElement(
	element: Element | null,
	quoteScope = "[data-quote-source]",
):
	| {
			readonly source: QuoteSource;
			readonly ref?: string;
			readonly label?: string;
			readonly target: QuoteComposerTarget;
	  }
	| undefined {
	if (element === null) {
		return undefined;
	}
	const container = element.closest<HTMLElement>(quoteScope);
	if (container === null) {
		return undefined;
	}
	const rawSource = container.dataset.quoteSource;
	const source: QuoteSource =
		rawSource !== undefined && VALID_QUOTE_SOURCES.has(rawSource) ? (rawSource as QuoteSource) : "message";
	const ref = container.dataset.quoteRef?.trim();
	const label = container.dataset.quoteLabel?.trim();
	const composerNode = element.closest<HTMLElement>("[data-quote-composer]");
	const target: QuoteComposerTarget = composerNode?.dataset.quoteComposer === "side" ? "side" : "main";
	return {
		source,
		...(ref !== undefined && ref.length > 0 ? { ref } : {}),
		...(label !== undefined && label.length > 0 ? { label } : {}),
		target,
	};
}
