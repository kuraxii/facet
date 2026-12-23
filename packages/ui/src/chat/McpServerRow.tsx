/**
 * 设置页「主机 → MCP」内的单个服务器卡片行。
 *
 * 承载名称与传输/作用域徽标、探测状态与耗时、OAuth 登录与回调输入、启用开关与 `⋯` 操作菜单；
 * 探测成功后在主行展示状态点与耗时（如有资源则展示资源清单），不再在卡片下展开工具清单或加载方式覆写栏。
 */
import type { McpOAuthStatus, McpProbeResult, McpServerRecord } from "@facet/protocol";
import { Copy } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { Badge } from "../common/Badge.tsx";
import { Button } from "../common/Button.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { Input } from "../common/Input.tsx";
import { StatusDot } from "../common/StatusDot.tsx";
import { Switch } from "../common/Switch.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { McpServerMoreMenu } from "./McpServerMoreMenu.tsx";
import { StatusNote } from "./settings-layout.tsx";

export interface McpServerRowProps {
	record: McpServerRecord;
	isProjectScope: boolean;
	isProbing: boolean;
	probeResult?: McpProbeResult;
	oauthState?: McpOAuthStatus;
	onToggleEnabled: (enabled: boolean) => void;
	onResetOverride: () => void;
	onProbe: () => void;
	onEdit: () => void;
	onRemove: () => void;
	onStartOAuth?: () => void;
	onSubmitOAuthRedirect?: (redirectUrl: string) => void;
	onCancelOAuth?: () => void;
	onLogoutOAuth?: () => void;
}

function usesOAuthUi(record: McpServerRecord): boolean {
	if (record.builtin === true) {
		return false;
	}
	const { config } = record;
	if (config.url === undefined || config.url.length === 0 || config.auth !== undefined) {
		return false;
	}
	return !Object.keys(config.headers ?? {}).some((k) => k.toLowerCase() === "authorization");
}

function renderProbeStatus(
	record: McpServerRecord,
	isEnabled: boolean,
	isProbing: boolean,
	probeResult?: McpProbeResult,
): ReactNode {
	if (!isEnabled) {
		return null;
	}
	if (isProbing) {
		return (
			<span className="mcp-probe-status">
				<StatusDot tone="warn" pulse />
				{probeResult?.status === "connected" ? (
					<span className="set-models-latency mono">{probeResult.latencyMs} ms</span>
				) : null}
			</span>
		);
	}
	if (probeResult !== undefined) {
		if (probeResult.status === "connected") {
			return (
				<span className="mcp-probe-status">
					<StatusDot tone="ok" />
					<span className="set-models-latency mono">{probeResult.latencyMs} ms</span>
				</span>
			);
		}
		if (probeResult.status === "needs_auth") {
			return (
				<span className="mcp-probe-status">
					<StatusDot tone="warn" />
				</span>
			);
		}
		if (probeResult.status === "failed") {
			return (
				<span className="mcp-probe-status">
					<StatusDot tone="err" />
				</span>
			);
		}
		return null;
	}
	if (record.hasOAuthTokens) {
		return (
			<span className="mcp-probe-status">
				<StatusDot tone="ok" />
			</span>
		);
	}
	return null;
}

export function McpServerRow({
	record,
	isProjectScope,
	isProbing,
	probeResult,
	oauthState,
	onToggleEnabled,
	onResetOverride,
	onProbe,
	onEdit,
	onRemove,
	onStartOAuth,
	onSubmitOAuthRedirect,
	onCancelOAuth,
	onLogoutOAuth,
}: McpServerRowProps): ReactNode {
	const { t } = useI18n();
	const [redirectDraft, setRedirectDraft] = useState("");
	const isBuiltin = record.builtin === true;
	const isHttp = record.config.url !== undefined && record.config.url.length > 0;
	const isEnabled = record.config.enabled !== false;
	const canEditDirect = isBuiltin || !isProjectScope || record.scope === "project";
	const supportsOAuth = usesOAuthUi(record);
	const isWaitingOAuth = oauthState?.phase === "waiting_browser";
	const needsSignInButton =
		supportsOAuth &&
		!isWaitingOAuth &&
		onStartOAuth !== undefined &&
		(!record.hasOAuthTokens || probeResult?.status === "needs_auth");

	const scopeBadge = isBuiltin
		? t("settings.mcpPage.scopeBuiltin")
		: record.isOverride
			? t("settings.mcpPage.scopeOverride")
			: isProjectScope
				? record.scope === "project"
					? t("settings.mcpPage.scopeProject")
					: t("settings.mcpPage.scopeGlobal")
				: undefined;

	const handleRedirectSubmit = (event: FormEvent<HTMLFormElement>): void => {
		event.preventDefault();
		if (redirectDraft.trim().length === 0 || onSubmitOAuthRedirect === undefined) {
			return;
		}
		onSubmitOAuthRedirect(redirectDraft);
		setRedirectDraft("");
	};

	const resourcesHeading =
		probeResult !== undefined && probeResult.resources.length > 0 && probeResult.resourceTemplates.length > 0
			? `${t("settings.mcpPage.resourcesCount", { count: probeResult.resources.length })} · ${t("settings.mcpPage.resourceTemplatesCount", { count: probeResult.resourceTemplates.length })}`
			: probeResult !== undefined && probeResult.resources.length > 0
				? t("settings.mcpPage.resourcesCount", { count: probeResult.resources.length })
				: probeResult !== undefined && probeResult.resourceTemplates.length > 0
					? t("settings.mcpPage.resourceTemplatesCount", { count: probeResult.resourceTemplates.length })
					: undefined;

	return (
		<div className="set-host-card">
			<div className="set-host-card-row">
				<div className="set-host-card-info">
					<div className="mcp-card-title-row">
						<span className="set-host-card-title ell">{record.name}</span>
						<Badge>{isHttp ? "HTTP" : "stdio"}</Badge>
						{scopeBadge !== undefined ? <Badge>{scopeBadge}</Badge> : null}
					</div>
					{record.config.description ? (
						<span className="set-hint ell">{record.config.description}</span>
					) : null}
				</div>

				<div className="set-host-card-actions">
					{renderProbeStatus(record, isEnabled, isProbing, probeResult)}
					{needsSignInButton ? (
						<Button size="sm" variant="secondary" onClick={onStartOAuth}>
							{t("settings.mcpPage.signIn")}
						</Button>
					) : null}
					<Button size="sm" variant="secondary" disabled={isProbing || !isEnabled} onClick={onProbe}>
						{t("settings.mcpPage.probe")}
					</Button>
					<Switch checked={isEnabled} aria-label={record.name} onCheckedChange={onToggleEnabled} />
					<McpServerMoreMenu
						anchorKey={`${record.scope}-${record.name}`}
						serverName={record.name}
						onEdit={canEditDirect ? onEdit : undefined}
						onResetOverride={!isBuiltin && isProjectScope && record.isOverride ? onResetOverride : undefined}
						onSignIn={supportsOAuth && record.hasOAuthTokens && !isWaitingOAuth ? onStartOAuth : undefined}
						onSignOut={supportsOAuth && record.hasOAuthTokens && !isWaitingOAuth ? onLogoutOAuth : undefined}
						onRemove={!isBuiltin && canEditDirect ? onRemove : undefined}
					/>
				</div>
			</div>

			{isWaitingOAuth ? (
				<form className="mcp-oauth-box" onSubmit={handleRedirectSubmit}>
					<div className="set-item-control">
						{oauthState.authUrl !== undefined ? (
							<>
								<Button
									size="sm"
									variant="secondary"
									onClick={() => window.open(oauthState.authUrl, "_blank", "noopener")}
								>
									{t("settings.agentsPage.openBrowser")}
								</Button>
								<IconButton
									size="sm"
									aria-label={t("settings.agentsPage.copy")}
									onClick={() => void navigator.clipboard?.writeText(oauthState.authUrl ?? "")}
								>
									<Copy size={ICON_SIZE.sm} />
								</IconButton>
							</>
						) : null}
						<Button size="sm" variant="ghost" onClick={onCancelOAuth}>
							{t("common.cancel")}
						</Button>
					</div>
					<div className="set-item-control">
						<Input
							size="md"
							className="mono mcp-redirect-input"
							value={redirectDraft}
							onChange={(e) => setRedirectDraft(e.target.value)}
							placeholder={t("settings.mcpPage.redirectPlaceholder")}
							aria-label={t("settings.mcpPage.redirectPlaceholder")}
						/>
						<Button size="sm" variant="primary" type="submit" disabled={redirectDraft.trim().length === 0}>
							{t("settings.mcpPage.submitRedirect")}
						</Button>
					</div>
				</form>
			) : null}

			{oauthState?.phase === "failed" && oauthState.error !== undefined ? (
				<StatusNote message={oauthState.error} />
			) : null}

			{probeResult?.error !== undefined ? <StatusNote message={probeResult.error} /> : null}

			{probeResult !== undefined && resourcesHeading !== undefined ? (
				<div className="mcp-tools-list">
					<p className="set-hint">{resourcesHeading}</p>
					{probeResult.resources.map((resource) => (
						<div key={resource.uri} className="mcp-tool-item">
							<div className="mcp-tool-text">
								<span className="mcp-tool-name mono">{resource.name}</span>
								<span className="set-hint ell">{resource.uri}</span>
							</div>
						</div>
					))}
					{probeResult.resourceTemplates.map((template) => (
						<div key={template.uri} className="mcp-tool-item">
							<div className="mcp-tool-text">
								<span className="mcp-tool-name mono">{template.name}</span>
								<span className="set-hint ell">{template.uri}</span>
							</div>
						</div>
					))}
				</div>
			) : null}
		</div>
	);
}
