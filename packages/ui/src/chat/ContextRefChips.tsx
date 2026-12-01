/**
 * 结构化上下文引用胶囊条。
 *
 * 输入区（可移除）与对话用户消息行（只读回放）共用同一套几何与外观，避免两边各自拼一套样式。
 */
import type { ContextRef } from "@facet/protocol";
import { FileCode2, Globe, MessageSquareQuote, StickyNote, X } from "lucide-react";
import type { ReactNode } from "react";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { formatContextRef } from "./context-ref-label.ts";

/** 引用胶囊列表参数。 */
export interface ContextRefChipsProps {
	/** 待展示的结构化引用 */
	refs: readonly ContextRef[];
	/** 移除某一条（给出时在胶囊右侧渲染移除按钮；缺省为只读展示） */
	onRemove?: ((index: number) => void) | undefined;
	/** 对齐方式：输入区靠左，用户消息气泡上方靠右 */
	align?: "start" | "end";
}

function refIcon(kind: ContextRef["kind"]): ReactNode {
	switch (kind) {
		case "file":
		case "file-comment":
			return <FileCode2 size={ICON_SIZE.sm} />;
		case "element":
		case "browser-comment":
			return <Globe size={ICON_SIZE.sm} />;
		case "quote":
			return <MessageSquareQuote size={ICON_SIZE.sm} />;
		case "note":
			return <StickyNote size={ICON_SIZE.sm} />;
	}
}

export function ContextRefChips({ refs, onRemove, align = "start" }: ContextRefChipsProps): ReactNode {
	const { t } = useI18n();
	const visibleRefs = refs
		.map((ref, originalIndex) => ({ ref, originalIndex }))
		.filter(({ ref }) => ref.placement !== "inline");
	if (visibleRefs.length === 0) {
		return null;
	}
	const counts = new Map<string, number>();
	return (
		<div className={align === "end" ? "ref-chips is-end" : "ref-chips"}>
			{visibleRefs.map(({ ref, originalIndex }) => {
				const formatted = formatContextRef(ref);
				const baseKey = `${ref.kind}:${formatted.title}`;
				const seen = (counts.get(baseKey) ?? 0) + 1;
				counts.set(baseKey, seen);
				return (
					<span
						key={`${baseKey}#${seen}`}
						className="ref-chip"
						data-ref-kind={ref.kind}
						title={formatted.title}
					>
						<span className="ref-chip-icon" aria-hidden="true">
							{refIcon(formatted.iconKind)}
						</span>
						<span className="ref-chip-label">{formatted.label}</span>
						{formatted.detail === undefined ? null : (
							<span className="ref-chip-detail">{formatted.detail}</span>
						)}
						{onRemove === undefined ? null : (
							<button
								type="button"
								className="ref-chip-x"
								aria-label={`${t("composer.removeRef")}: ${formatted.label}`}
								onClick={() => onRemove(originalIndex)}
							>
								<X size={ICON_SIZE.sm} />
							</button>
						)}
					</span>
				);
			})}
		</div>
	);
}
