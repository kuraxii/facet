/**
 * 上下文用量环，摆输入区的动作行里、发送按钮左边。
 *
 * 未给出数值时只画一圈底环并在说明里写「暂无数据」，不把未知画成 0%。接近上限换成提醒色，
 * 越过 90% 换成错误色。点一下打开浮层，里面有具体数值与手动压缩入口。
 */
import { createI18n, type Translate, translate } from "@facet/i18n";
import type { ContextUsage } from "@facet/protocol";
import { useI18n } from "../i18n/I18nProvider.tsx";

const fallbackI18n = createI18n("zh-CN");
const fallbackT = translate(fallbackI18n);

/** 讲占用的说法，未知时也有一句明确的。 */
export function usageLabel(usage: ContextUsage | undefined, t: Translate = fallbackT): string {
	if (usage === undefined || usage.tokens === null || usage.percent === null) {
		return t("context.noData");
	}
	return t("context.windowUsed", {
		percent: Math.round(usage.percent),
		used: formatTokens(usage.tokens),
		total: formatTokens(usage.contextWindow),
	});
}

/** token 数收成便于阅读的写法：百万以上按兆取整，一万以上按千取整，千位保留一位小数。 */
export function formatTokens(tokens: number): string {
	if (tokens >= 1_000_000) {
		return `${Math.round(tokens / 1_000_000)}m`;
	}
	if (tokens >= 10_000) {
		return `${Math.round(tokens / 1000)}k`;
	}
	if (tokens >= 1000) {
		return `${(tokens / 1000).toFixed(1)}k`;
	}
	return String(tokens);
}

/** 浮层中间那行：已使用的比例。估不出来时为 null，正在压缩时由界面另说一句。 */
export function usagePercentText(usage: ContextUsage | undefined, t: Translate = fallbackT): string | null {
	if (usage === undefined || usage.percent === null || usage.tokens === null) {
		return null;
	}
	return t("context.used", { percent: Math.round(usage.percent) });
}

/** 浮层底行：已用量与窗口大小。估不出来时为 null。 */
export function usageDetailText(usage: ContextUsage | undefined): string | null {
	if (usage === undefined || usage.tokens === null || usage.percent === null) {
		return null;
	}
	return `${formatTokens(usage.tokens)} / ${formatTokens(usage.contextWindow)} tokens`;
}

/** 输入栏按钮旁展示的紧凑百分比，用量未知时为 null。 */
export function usagePercentShort(usage: ContextUsage | undefined): string | null {
	if (usage === undefined || usage.tokens === null || usage.percent === null || usage.contextWindow <= 0) {
		return null;
	}
	const clamped = Math.max(0, Math.min(100, usage.percent));
	return `${Math.round(clamped)}%`;
}

/** 占用比例的档位：普通、提醒、危险。 */
export type UsageLevel = "normal" | "warn" | "danger";

/** 由百分比取档位。取不到百分比时按普通处理。 */
export function usageLevel(percent: number | null): UsageLevel {
	if (percent === null) {
		return "normal";
	}
	if (percent > 90) {
		return "danger";
	}
	return percent >= 70 ? "warn" : "normal";
}

/** 圆弧颜色，跟着界面令牌走。 */
const RING_STROKE: Record<UsageLevel, string> = {
	normal: "var(--ui-ink-secondary)",
	warn: "var(--status-warn-fg)",
	danger: "var(--status-err-fg)",
};

export interface ContextRingProps {
	/** 当前用量，未估算出来时为空 */
	usage: ContextUsage | undefined;
	/** 直径，缺省 16 */
	size?: number;
	/** 线宽，缺省 2 */
	strokeWidth?: number;
}

export function ContextRing({ usage, size = 16, strokeWidth = 2 }: ContextRingProps): React.JSX.Element {
	const radius = (size - strokeWidth) / 2;
	const center = size / 2;
	const circumference = 2 * Math.PI * radius;
	const valid =
		usage !== undefined && usage.tokens !== null && usage.percent !== null && usage.contextWindow > 0;
	const percent = valid ? Math.max(0, Math.min(100, usage.percent as number)) : null;
	const level = usageLevel(percent);
	const { t } = useI18n();
	const label = usageLabel(usage, t);

	return (
		<span className="ctx-ring" role="img" aria-label={label}>
			<svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" focusable="false">
				<circle
					cx={center}
					cy={center}
					r={radius}
					fill="none"
					stroke="var(--ui-fill-active)"
					strokeWidth={strokeWidth}
				/>
				{percent === null || percent <= 0 ? null : (
					<circle
						cx={center}
						cy={center}
						r={radius}
						fill="none"
						stroke={RING_STROKE[level]}
						strokeWidth={strokeWidth}
						strokeLinecap="round"
						strokeDasharray={circumference}
						strokeDashoffset={circumference - (percent / 100) * circumference}
						transform={`rotate(-90 ${center} ${center})`}
					/>
				)}
			</svg>
		</span>
	);
}
