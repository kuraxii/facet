/**
 * 结构化引文相关的桌面端选择器与输入区投递辅助。
 */
import type { ContextRef } from "@facet/protocol";
import { buildQuoteRef, type ComposerHandle, type QuoteSelectionInput } from "@facet/ui";

/** 允许引用的选区容器：落在它里面的文字，右键菜单才多出「引用」。 */
export const QUOTE_SOURCE_SELECTOR = "[data-quote-source]";

/** 接收结构化引文的最小输入区契约。 */
export interface QuoteTargetComposer {
	readonly pendingRefs: readonly ContextRef[];
	readonly addRef: (ref: ContextRef) => void;
}

/**
 * 把选区转为 `QuoteRef` 芯片追加到目标输入区并聚焦输入框。
 */
export function appendQuoteToComposer(
	composer: QuoteTargetComposer,
	inputRef: { readonly current: ComposerHandle | null },
	selection: QuoteSelectionInput,
): boolean {
	const existingIds = new Set(
		composer.pendingRefs.map((item) => item.id).filter((id): id is string => id !== undefined),
	);
	const ref = buildQuoteRef(selection, existingIds);
	if (ref === undefined) {
		return false;
	}
	composer.addRef(ref);
	inputRef.current?.focus();
	return true;
}
