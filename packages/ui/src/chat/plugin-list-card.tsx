/**
 * 插件中心列表卡片组件。
 *
 * 从 `plugins-page.tsx` 拆出，保持主页面在健康行数上限内。
 */
import type { PluginSummary } from "@facet/protocol";
import type { ReactNode } from "react";
import { Badge } from "../common/Badge.tsx";
import { Button } from "../common/Button.tsx";
import { ListRow } from "../common/ListRow.tsx";
import { StatusDot } from "../common/StatusDot.tsx";
import { Switch } from "../common/Switch.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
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

/** 渲染插件列表中的单个插件卡片。 */
export function PluginListCard({
	plugin,
	canManage,
	busy,
	onSelect,
	onOpenPage,
	onToggleEnabled,
}: PluginListCardProps): ReactNode {
	const { t } = useI18n();
	const primaryPage = plugin.pages[0];
	return (
		<div className="plugin-card">
			<ListRow as="button" interactive className="plugin-card-main" onClick={() => onSelect(plugin.id)}>
				<div className="plugin-icon-box">
					<PluginIcon name={plugin.icon} size={ICON_SIZE.lg} />
				</div>
				<div className="plugin-card-copy">
					<div className="plugin-row-head">
						<span className="plugin-card-name">{plugin.name}</span>
						<Badge>{`v${plugin.version}`}</Badge>
						{plugin.updateAvailable ? <Badge variant="accent">{t("plugins.updateAvailable")}</Badge> : null}
						{plugin.status === "error" ? (
							<StatusDot tone="err" />
						) : (
							<PluginBadgeIndicator badge={plugin.badge} />
						)}
					</div>
					{plugin.description.length > 0 ? (
						<span className="plugin-card-desc ell">{plugin.description}</span>
					) : null}
				</div>
			</ListRow>
			<div className="plugin-card-actions">
				{plugin.enabled && plugin.status !== "error" && primaryPage !== undefined ? (
					<Button variant="secondary" size="sm" onClick={() => onOpenPage?.(plugin.id, primaryPage.id)}>
						{t("plugins.open")}
					</Button>
				) : null}
				<Switch
					checked={plugin.enabled}
					disabled={!canManage || busy}
					aria-label={plugin.name}
					onCheckedChange={(checked) => onToggleEnabled(plugin, checked)}
				/>
			</div>
		</div>
	);
}
