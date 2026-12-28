/**
 * 宿主插件角标渲染组件。
 *
 * 统一在侧栏快捷项、插件列表卡片与插件详情标题行渲染 `PluginBadge`：
 * 存在 `count > 0` 时展示数字角标；否则存在非 `"ok"` 的 `tone` 时展示状态点。
 * 状态只由颜色、圆点与数字表达，不输出状态文字。
 */
import type { PluginBadge } from "@facet/protocol";
import type { ReactNode } from "react";
import { Badge } from "../common/Badge.tsx";
import { StatusDot, type StatusDotTone } from "../common/StatusDot.tsx";

function badgeDotTone(tone?: PluginBadge["tone"]): StatusDotTone {
	if (tone === "err") return "err";
	if (tone === "warn") return "warn";
	if (tone === "ok") return "ok";
	return "accent";
}

/** `PluginBadgeIndicator` 参数。 */
export interface PluginBadgeIndicatorProps {
	/** 插件后端通过 `ctx.setBadge` 发布的角标 */
	badge: PluginBadge | undefined;
	/** 渲染形态：侧栏紧凑数字或标准 `Badge` 胶囊 */
	compact?: boolean;
}

/** 渲染插件角标（数字或状态点）。 */
export function PluginBadgeIndicator({ badge, compact = false }: PluginBadgeIndicatorProps): ReactNode {
	if (badge === undefined) {
		return null;
	}
	const count = badge.count;
	if (count !== undefined && count > 0) {
		if (compact) {
			return <span className="sb-plugin-count mono">{count}</span>;
		}
		return (
			<Badge variant={badge.tone === "err" ? "err" : badge.tone === "warn" ? "warn" : "accent"}>
				{String(count)}
			</Badge>
		);
	}
	if (badge.tone !== undefined && badge.tone !== "ok") {
		return <StatusDot tone={badgeDotTone(badge.tone)} />;
	}
	return null;
}
