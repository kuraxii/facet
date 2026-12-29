/**
 * 会话内 MCP 服务器状态提示。
 *
 * 只在有服务器需要处理（鉴权过期、连接失败、掉线）时出现；状态由图标与配色表达，
 * 文字只给服务器名与错误事实，并提供进入设置页 MCP 分节的入口。
 */
import type { McpSessionServerStatus } from "@facet/protocol";
import { Button, ICON_SIZE, IconButton, useI18n } from "@facet/ui";
import { AlertTriangle, KeyRound, X } from "@facet/ui-primitives/icons";
import type { ReactNode } from "react";

export interface McpStatusBannerProps {
	/** 需要提示的服务器条目 */
	servers: readonly McpSessionServerStatus[];
	/** 收起本次提示 */
	onDismiss: () => void;
	/** 打开设置页的主机 MCP 分节 */
	onOpenSettings: () => void;
}

export function McpStatusBanner({ servers, onDismiss, onOpenSettings }: McpStatusBannerProps): ReactNode {
	const { t } = useI18n();
	return (
		<div className="session-issues-banner" role="status">
			<div className="session-issues-lines">
				{servers.map((server) => (
					<span key={server.name} className="mcp-status-line" data-state={server.state}>
						<span className="mcp-status-icon" aria-hidden="true">
							{server.state === "needs_auth" ? (
								<KeyRound size={ICON_SIZE.sm} />
							) : (
								<AlertTriangle size={ICON_SIZE.sm} />
							)}
						</span>
						<span className="mono">{server.name}</span>
						{server.error !== undefined ? <span className="mcp-status-error">{server.error}</span> : null}
					</span>
				))}
			</div>
			<div className="session-issues-actions">
				<Button size="sm" variant="secondary" onClick={onOpenSettings}>
					{t("panel.mcpSettings")}
				</Button>
				<IconButton variant="ghost" size="xs" aria-label={t("app.closeNotice")} onClick={onDismiss}>
					<X size={ICON_SIZE.sm} />
				</IconButton>
			</div>
		</div>
	);
}
