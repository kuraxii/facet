/**
 * 上下文窗口详细构成浮层，嵌在输入区上下文用量环弹出框内。
 *
 * 展示总览、分段进度条、分类占用明细（系统、工具定义、Skills、工具调用、输入、输出、
 * 扩展与压缩摘要）与手动压缩入口。
 */
import type { ContextBreakdown, ContextUsage } from "@facet/protocol";
import { Button } from "../common/Button.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { formatTokens, usageDetailText, usagePercentText } from "./ContextRing.tsx";
import {
	alignContextBreakdown,
	type SummaryContextCategoryId,
	summarizeContextCategories,
} from "./session-telemetry.ts";

export interface ContextPopoverProps {
	/** 基础上下文用量（始终可用） */
	readonly contextUsage: ContextUsage | undefined;
	/** 按需拉取到的精细上下文明细 */
	readonly breakdown: ContextBreakdown | undefined;
	/** 是否正在加载明细 */
	readonly loading?: boolean;
	/** 是否正在执行压缩 */
	readonly isCompacting: boolean;
	/** 是否允许触发手动压缩 */
	readonly canCompact: boolean;
	/** 触发手动压缩 */
	readonly onCompact?: (() => void) | undefined;
}

/** 翻译精简后的上下文分类标识。 */
function categoryLabel(id: SummaryContextCategoryId, t: ReturnType<typeof useI18n>["t"]): string {
	return t(`context.categories.${id}`);
}

export function ContextPopover({
	contextUsage,
	breakdown,
	loading = false,
	isCompacting,
	canCompact,
	onCompact,
}: ContextPopoverProps): React.JSX.Element {
	const { t } = useI18n();

	const aligned = breakdown ? alignContextBreakdown(breakdown) : undefined;
	const summaryCategories = aligned ? summarizeContextCategories(aligned) : [];

	const headline = isCompacting
		? t("composer.compacting")
		: aligned
			? aligned.usedPercent !== null
				? aligned.isEstimated
					? t("context.usedApprox", { percent: Math.round(aligned.usedPercent) })
					: t("context.used", { percent: Math.round(aligned.usedPercent) })
				: `${aligned.isEstimated ? "≈" : ""}${formatTokens(aligned.usedTokens)}`
			: (usagePercentText(contextUsage, t) ?? t("composer.noData"));

	const capacityText = isCompacting
		? null
		: aligned
			? aligned.contextWindow > 0
				? `${aligned.isEstimated ? "≈" : ""}${formatTokens(aligned.usedTokens)} / ${formatTokens(aligned.contextWindow)} tokens`
				: `${aligned.isEstimated ? "≈" : ""}${formatTokens(aligned.usedTokens)} tokens`
			: usageDetailText(contextUsage);

	return (
		// biome-ignore lint/a11y/useSemanticElements: 浮层展示上下文明细与操作按钮，不用 fieldset 语义
		<div className="chip-pop is-context" role="group" aria-label={t("composer.contextUsage")}>
			<div className="ctx-pop-head">
				<span className="ctx-pop-title">{t("composer.contextWindow")}</span>
				{breakdown && breakdown.compactions > 0 ? (
					<span className="ctx-pop-badge">
						{t("context.compactedCount", { count: breakdown.compactions })}
					</span>
				) : null}
			</div>
			<div className="ctx-pop-summary">
				<span className="ctx-pop-value">{headline}</span>
				{capacityText === null ? null : <span className="ctx-pop-detail">{capacityText}</span>}
			</div>

			{aligned && summaryCategories.length > 0 ? (
				<>
					{/* biome-ignore lint/a11y/useSemanticElements: 分段进度条需要多个着色 span，原生 meter 无法承载 */}
					<div
						className="ctx-bar"
						role="meter"
						aria-label={t("composer.contextUsage")}
						aria-valuenow={aligned.usedPercent ?? 0}
						aria-valuemin={0}
						aria-valuemax={100}
					>
						{summaryCategories.map((cat) => {
							const pct =
								aligned.contextWindow > 0
									? (cat.tokens / aligned.contextWindow) * 100
									: aligned.usedTokens > 0
										? (cat.tokens / aligned.usedTokens) * 100
										: 0;
							if (pct <= 0) {
								return null;
							}
							return (
								<span
									key={cat.id}
									className={`ctx-bar-seg is-${cat.tone}`}
									style={{ width: `${Math.max(0.8, pct)}%` }}
								/>
							);
						})}
					</div>

					<div className="ctx-cat-list">
						{summaryCategories.map((cat) => (
							<div key={cat.id} className="ctx-cat-row is-static">
								<span className={`ctx-dot is-${cat.tone}`} aria-hidden="true" />
								<span className="ctx-cat-name">{categoryLabel(cat.id, t)}</span>
								<span className="ctx-cat-tokens">{formatTokens(cat.tokens)}</span>
								<span className="ctx-cat-pct">
									{cat.percent === null ? "-" : `${cat.percent.toFixed(1)}%`}
								</span>
							</div>
						))}
					</div>
				</>
			) : loading ? (
				<div className="ctx-cat-loading" aria-hidden="true" />
			) : null}

			{breakdown && (breakdown.hiddenTools.length > 0 || breakdown.forcedPrompt) ? (
				<div className="ctx-pop-meta">
					{breakdown.hiddenTools.length > 0 ? (
						<span className="ctx-pop-meta-line" title={breakdown.hiddenTools.join(", ")}>
							{t("context.hiddenTools", { count: breakdown.hiddenTools.length })}
						</span>
					) : null}
					{breakdown.forcedPrompt ? (
						<span className="ctx-pop-meta-line">{t("context.forcedPrompt")}</span>
					) : null}
				</div>
			) : null}

			{onCompact === undefined ? null : (
				<Button
					variant="ghost"
					size="xs"
					className="ctx-pop-action"
					onClick={onCompact}
					disabled={!canCompact || isCompacting}
				>
					{t("composer.compact")}
				</Button>
			)}
		</div>
	);
}
