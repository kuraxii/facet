/**
 * 宿主插件详情视图。
 *
 * 顶部操作行集中提供「打开页面 / 固定到侧栏 / 卸载 / 启停」，展示版本、来源路径、权限声明与
 * 加载错误；正文直接复用 `Markdown` 渲染插件根目录自带的 `README.md`。
 */
import type { PluginDetail, PluginSummary } from "@facet/protocol";
import { Pin, PinOff, RefreshCw, Trash2 } from "@facet/ui-primitives/icons";
import type { ReactNode } from "react";
import { Badge } from "../common/Badge.tsx";
import { Button } from "../common/Button.tsx";
import { StatusDot } from "../common/StatusDot.tsx";
import { Switch } from "../common/Switch.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { Markdown } from "../markdown/Markdown.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { PluginBadgeIndicator } from "./plugin-badge.tsx";
import { PluginIcon } from "./plugin-icon.tsx";
import { StatusNote } from "./settings-layout.tsx";

/** 插件详情视图参数。 */
export interface PluginDetailViewProps {
	/** 插件摘要 */
	plugin: PluginSummary;
	/** 异步加载的详情（含 README 与权限） */
	detail: PluginDetail | undefined;
	/** 当前连接是否具备管理权限 */
	canManage: boolean;
	/** 是否有操作正在进行 */
	busy: boolean;
	/** 打开该插件主页面 */
	onOpenPage?: (pluginId: string, pageId: string) => void;
	/** 更新 Git 插件或热重载本地直挂插件 */
	onUpdate?: (pluginId: string) => void;
	/** 切换侧栏固定态 */
	onTogglePinned: (plugin: PluginSummary) => void;
	/** 切换启用态 */
	onToggleEnabled: (plugin: PluginSummary, enabled: boolean) => void;
	/** 发起卸载确认 */
	onRequestRemove: (plugin: PluginSummary) => void;
}

/** 渲染单个宿主插件的详情与 README。 */
export function PluginDetailView({
	plugin,
	detail,
	canManage,
	busy,
	onOpenPage,
	onUpdate,
	onTogglePinned,
	onToggleEnabled,
	onRequestRemove,
}: PluginDetailViewProps): ReactNode {
	const { t } = useI18n();
	const primaryPage = plugin.pages[0];
	const isRemote =
		plugin.source.startsWith("git:") ||
		plugin.source.startsWith("github:") ||
		plugin.source.startsWith("archive:");

	return (
		<article className="plugin-detail">
			<div className="plugin-detail-bar">
				<div className="plugin-detail-identity">
					<div className="plugin-icon-box">
						<PluginIcon name={plugin.icon} size={ICON_SIZE.lg} />
					</div>
					<div className="plugin-detail-titles">
						<div className="plugin-row-head">
							<h2 className="plugin-detail-name">{plugin.name}</h2>
							<Badge>{`v${plugin.version}`}</Badge>
							{plugin.updateAvailable ? (
								<Badge variant="accent">
									{plugin.latestVersion
										? `${t("plugins.updateAvailable")} v${plugin.latestVersion}`
										: t("plugins.updateAvailable")}
								</Badge>
							) : null}
							{plugin.status === "error" ? (
								<StatusDot tone="err" />
							) : (
								<PluginBadgeIndicator badge={plugin.badge} />
							)}
						</div>
						<span className="plugin-meta mono">{plugin.id}</span>
					</div>
				</div>
				<div className="plugin-detail-actions">
					{plugin.enabled && plugin.status !== "error" && primaryPage !== undefined ? (
						<Button variant="secondary" size="md" onClick={() => onOpenPage?.(plugin.id, primaryPage.id)}>
							{t("plugins.openPage", { title: primaryPage.title })}
						</Button>
					) : null}
					{onUpdate !== undefined ? (
						<Button
							variant={isRemote ? (plugin.updateAvailable ? "primary" : "ghost") : "secondary"}
							size="md"
							disabled={!canManage || busy}
							onClick={() => onUpdate(plugin.id)}
						>
							<RefreshCw size={ICON_SIZE.md} />
							<span>{isRemote ? t("plugins.update") : t("plugins.reload")}</span>
						</Button>
					) : null}
					{primaryPage !== undefined ? (
						<Button variant="ghost" size="md" disabled={busy} onClick={() => onTogglePinned(plugin)}>
							{plugin.pinned ? <PinOff size={ICON_SIZE.md} /> : <Pin size={ICON_SIZE.md} />}
							<span>{plugin.pinned ? t("plugins.unpin") : t("plugins.pin")}</span>
						</Button>
					) : null}
					<Button
						variant="ghost"
						size="md"
						disabled={!canManage || busy}
						onClick={() => onRequestRemove(plugin)}
					>
						<Trash2 size={ICON_SIZE.md} />
						<span>{t("plugins.remove")}</span>
					</Button>
					<Switch
						checked={plugin.enabled}
						disabled={!canManage || busy}
						aria-label={plugin.name}
						onCheckedChange={(checked) => onToggleEnabled(plugin, checked)}
					/>
				</div>
			</div>

			{plugin.description.length > 0 ? <p className="plugin-desc">{plugin.description}</p> : null}

			{plugin.error !== undefined ? (
				<StatusNote
					message={plugin.error}
					onRetry={canManage && onUpdate !== undefined ? () => onUpdate(plugin.id) : undefined}
				/>
			) : null}

			<div className="plugin-detail-meta">
				<span className="plugin-meta-label">{t("plugins.source")}</span>
				<span className="plugin-meta mono">{detail?.installPath ?? plugin.source}</span>
				{(detail?.permissions.length ?? 0) > 0 ? (
					<>
						<span className="plugin-meta-label">{t("plugins.permissions")}</span>
						<div className="plugin-perms">
							{detail?.permissions.map((perm) => (
								<Badge key={perm}>{perm}</Badge>
							))}
						</div>
					</>
				) : null}
			</div>

			{detail?.readme !== undefined && detail.readme.trim().length > 0 ? (
				<div className="plugin-readme">
					<Markdown text={detail.readme} isStreaming={false} />
				</div>
			) : null}
		</article>
	);
}
