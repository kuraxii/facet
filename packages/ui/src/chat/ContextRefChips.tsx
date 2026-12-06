/**
 * 结构化上下文引用胶囊条。
 *
 * 输入区（可移除）与对话用户消息行（只读回放）共用同一套几何与外观，避免两边各自拼一套样式。
 */
import type { ContextRef } from "@facet/protocol";
import { StickyNote, X } from "lucide-react";
import type { ReactNode } from "react";
import { FileSymbolIcon } from "../common/FileSymbolIcon.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { useHoverTip } from "../tip.tsx";
import { formatContextRef } from "./context-ref-label.ts";

/** 引用胶囊列表参数。 */
export interface ContextRefChipsProps {
	/** 待展示的结构化引用 */
	refs: readonly ContextRef[];
	/** 当前工作区根目录，用于将绝对路径折算为项目相对路径 */
	cwd?: string | undefined;
	/** 移除某一条（给出时在胶囊右侧渲染移除按钮；缺省为只读展示） */
	onRemove?: ((index: number) => void) | undefined;
	/** 对齐方式：输入区靠左，用户消息气泡上方靠右 */
	align?: "start" | "end";
}

/** 左侧开引号实心图标，对齐行内引文提示样式。 */
function QuoteGlyph(): ReactNode {
	return (
		<svg
			width={ICON_SIZE.sm}
			height={ICON_SIZE.sm}
			viewBox="0 0 16 16"
			fill="currentColor"
			aria-hidden="true"
		>
			<path d="M7.2 4.2C5.2 5.3 4.3 6.8 4.2 8.4c.2-.1.5-.1.7-.1 1.1 0 1.9.8 1.9 1.9s-.9 2-2 2c-1.3 0-2.3-1-2.3-2.6 0-2.5 1.4-4.7 3.9-6.1l.8.7zm6 0c-2 1.1-2.9 2.6-3 4.2.2-.1.5-.1.7-.1 1.1 0 1.9.8 1.9 1.9s-.9 2-2 2c-1.3 0-2.3-1-2.3-2.6 0-2.5 1.4-4.7 3.9-6.1l.8.7z" />
		</svg>
	);
}

function refIcon(ref: ContextRef): ReactNode {
	switch (ref.kind) {
		case "file":
		case "file-comment":
			return <FileSymbolIcon name={ref.path} size={ICON_SIZE.sm} />;
		case "quote":
			return <QuoteGlyph />;
		case "note":
			return <StickyNote size={ICON_SIZE.sm} />;
	}
}

export function ContextRefChips({ refs, cwd, onRemove, align = "start" }: ContextRefChipsProps): ReactNode {
	const { t } = useI18n();
	// 使用项目统一的 `.pop-tip` 悬浮提示替代原生 title，长引文/评论可在浮层内滚动或选中复制
	const tip = useHoverTip({ holdOnLeave: true });
	const visibleRefs = refs
		.map((ref, originalIndex) => ({ ref, originalIndex }))
		.filter(({ ref }) => ref.placement !== "inline");
	if (visibleRefs.length === 0) {
		return null;
	}
	const counts = new Map<string, number>();
	return (
		<>
			<div className={align === "end" ? "ref-chips is-end" : "ref-chips"}>
				{visibleRefs.map(({ ref, originalIndex }) => {
					const formatted = formatContextRef(ref, cwd);
					const baseKey = `${ref.kind}:${formatted.title}`;
					const seen = (counts.get(baseKey) ?? 0) + 1;
					counts.set(baseKey, seen);
					const tipContent = formatted.title.length > 0 ? <pre>{formatted.title}</pre> : undefined;
					return (
						<span
							key={`${baseKey}#${seen}`}
							className="ref-chip"
							data-ref-kind={ref.kind}
							{...tip.handlers(tipContent)}
						>
							<span className="ref-chip-icon" aria-hidden="true">
								{refIcon(ref)}
							</span>
							<span className="ref-chip-text">
								<span className="ref-chip-label">{formatted.name ?? formatted.label}</span>
								{formatted.suffix === undefined ? null : (
									<span className="ref-chip-suffix">{formatted.suffix}</span>
								)}
							</span>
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
			{tip.render()}
		</>
	);
}
