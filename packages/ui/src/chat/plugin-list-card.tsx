/**
 * 插件中心列表行组件。
 *
 * 从 `plugins-page.tsx` 拆出，保持主页面在健康行数上限内；
 * 列表态只保留图标、名称、版本与状态信号，完整描述收进详情页。
 */
import type { PluginSummary } from "@facet/protocol";
import { ArrowUpRight } from "@facet/ui-primitives/icons";
import type { ReactNode } from "react";
import { Badge } from "../common/Badge.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { ListRow } from "../common/ListRow.tsx";
import { StatusDot } from "../common/StatusDot.tsx";
import { Switch } from "../common/Switch.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { useHoverTip } from "../tip.tsx";
import { PluginBadgeIndicator } from "./plugin-badge.tsx";
import { PluginIcon } from "./plugin-icon.tsx";

/** `PluginListCard` 参数。 */
export interface PluginListCardProps {
	/** 插件摘要 */
	plugin: PluginSummary;
	/** 当前连接是否具备管理权限 */
	canManage: boolean;
	/** 是否有操作正在进行 */
	busy: boolean;
	/** 选中进入详情页 */
	onSelect: (pluginId: string) => void;
	/** 打开该插件主页面 */
	onOpenPage?: (pluginId: string, pageId: string) => void;
	/** 切换启用态 */
	onToggleEnabled: (plugin: PluginSummary, enabled: boolean) => void;
}

/** 渲染插件列表中的单个紧凑插件行。 */
export function PluginListCard({
	plugin,
	canManage,
	busy,
	onSelect,
	onOpenPage,
	onToggleEnabled,
}: PluginListCardProps): ReactNode {
	const { t } = useI18n();
	const tip = useHoverTip();
	const primaryPage = plugin.pages[0];
	return (
		<div className="plugin-card">
			<ListRow
				as="button"
				interactive={false}
				className="plugin-card-main"
				onClick={() => onSelect(plugin.id)}
			>
				<div className="plugin-icon-box">
					<PluginIcon name={plugin.icon} size={ICON_SIZE.md} />
				</div>
				<div className="plugin-card-copy">
					<div className="plugin-row-head">
						<span className="plugin-card-name ell">{plugin.name}</span>
						{plugin.updateAvailable ? <Badge variant="accent">{t("plugins.updateAvailable")}</Badge> : null}
						{plugin.status === "error" ? (
							<StatusDot tone="err" />
						) : (
							<PluginBadgeIndicator badge={plugin.badge} />
						)}
					</div>
					<span className="plugin-card-meta mono">{`v${plugin.version}`}</span>
				</div>
			</ListRow>
			<div className="plugin-card-actions">
				{plugin.enabled && plugin.status !== "error" && primaryPage !== undefined ? (
					<IconButton
						size="sm"
						aria-label={t("plugins.open")}
						onClick={() => onOpenPage?.(plugin.id, primaryPage.id)}
						{...tip.handlers(t("plugins.open"))}
					>
						<ArrowUpRight size={ICON_SIZE.md} aria-hidden="true" />
					</IconButton>
				) : null}
				<Switch
					checked={plugin.enabled}
					disabled={!canManage || busy}
					aria-label={plugin.name}
					onCheckedChange={(checked) => onToggleEnabled(plugin, checked)}
				/>
			</div>
			{tip.render()}
		</div>
	);
}
