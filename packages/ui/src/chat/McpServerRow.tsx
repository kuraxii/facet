/**
 * 设置页「主机 → MCP」内的单个服务器卡片行。
 *
 * 承载状态点、作用域/传输/暴露徽标、启停开关、测试连接、OAuth 授权与回调输入、
 * 项目轻量化覆写还原以及探测后工具列表的逐工具暴露策略快捷调节。
 */
import type { McpExposure, McpOAuthStatus, McpProbeResult, McpServerRecord } from "@facet/protocol";
import { Copy, KeyRound, LogOut, Pencil, RotateCcw, Trash2 } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { Badge } from "../common/Badge.tsx";
import { Button } from "../common/Button.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { Input } from "../common/Input.tsx";
import { Select } from "../common/select.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { useHoverTip } from "../tip.tsx";

export interface McpServerRowProps {
	record: McpServerRecord;
	isProjectScope: boolean;
	isProbing: boolean;
	probeResult?: McpProbeResult;
	oauthState?: McpOAuthStatus;
	onToggleEnabled: (enabled: boolean) => void;
	onChangeExposure: (exposure: McpExposure) => void;
	onChangeToolExposure: (toolName: string, exposure: McpExposure) => void;
	onResetOverride: () => void;
	onProbe: () => void;
	onEdit: () => void;
	onRemove: () => void;
	onStartOAuth?: () => void;
	onSubmitOAuthRedirect?: (redirectUrl: string) => void;
	onCancelOAuth?: () => void;
	onLogoutOAuth?: () => void;
}

function probeDotClass(record: McpServerRecord, isProbing: boolean, probeResult?: McpProbeResult): string {
	if (record.config.enabled === false) {
		return "dot is-off";
	}
	if (isProbing) {
		return "dot is-warn is-pulse";
	}
	if (probeResult === undefined) {
		return record.hasOAuthTokens ? "dot is-run" : "dot is-off";
	}
	if (probeResult.status === "connected") {
		return "dot is-run";
	}
	if (probeResult.status === "needs_auth") {
		return "dot is-warn";
	}
	return probeResult.status === "failed" ? "dot is-err" : "dot is-off";
}

function usesOAuthUi(record: McpServerRecord): boolean {
	const { config } = record;
	if (config.url === undefined || config.url.length === 0 || config.auth !== undefined) {
		return false;
	}
	return !Object.keys(config.headers ?? {}).some((k) => k.toLowerCase() === "authorization");
}

export function McpServerRow({
	record,
	isProjectScope,
	isProbing,
	probeResult,
	oauthState,
	onToggleEnabled,
	onChangeExposure,
	onChangeToolExposure,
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
	const tip = useHoverTip();
	const [redirectDraft, setRedirectDraft] = useState("");
	const isHttp = record.config.url !== undefined && record.config.url.length > 0;
	const isEnabled = record.config.enabled !== false;
	const canEditDirect = !isProjectScope || record.scope === "project";
	const supportsOAuth = usesOAuthUi(record);
	const isWaitingOAuth = oauthState?.phase === "waiting_browser";
	const exposureOptions: { value: McpExposure; label: string }[] = [
		{ value: "codemode", label: t("settings.mcpPage.exposureCodemode") },
		{ value: "deferred", label: t("settings.mcpPage.exposureDeferred") },
		{ value: "direct", label: t("settings.mcpPage.exposureDirect") },
		{ value: "hidden", label: t("settings.mcpPage.exposureHidden") },
	];

	const scopeLabel = record.isOverride
		? t("settings.mcpPage.scopeOverride")
		: record.scope === "project"
			? t("settings.mcpPage.scopeProject")
			: t("settings.mcpPage.scopeGlobal");

	const handleRedirectSubmit = (event: FormEvent<HTMLFormElement>): void => {
		event.preventDefault();
		if (redirectDraft.trim().length === 0 || onSubmitOAuthRedirect === undefined) {
			return;
		}
		onSubmitOAuthRedirect(redirectDraft);
		setRedirectDraft("");
	};

	const targetText = isHttp
		? record.config.url
		: [record.config.command, ...(record.config.args ?? [])].filter(Boolean).join(" ");

	return (
		<div className="set-host-card">
			<div className="set-host-card-row">
				<div className="set-host-card-info">
					<div className="set-host-card-title-row">
						<i className={probeDotClass(record, isProbing, probeResult)} aria-hidden="true" />
						<span className="set-host-card-title ell">{record.name}</span>
						<Badge>{isHttp ? "HTTP" : "stdio"}</Badge>
						<Badge>{scopeLabel}</Badge>
						{probeResult?.status === "connected" ? (
							<Badge>{`${t("settings.mcpPage.toolsCount", { count: probeResult.tools.length })} · ${probeResult.latencyMs} ms`}</Badge>
						) : null}
						{probeResult?.status === "connected" && probeResult.resources.length > 0 ? (
							<Badge>{t("settings.mcpPage.resourcesCount", { count: probeResult.resources.length })}</Badge>
						) : null}
						{probeResult?.status === "connected" && probeResult.resourceTemplates.length > 0 ? (
							<Badge>
								{t("settings.mcpPage.resourceTemplatesCount", {
									count: probeResult.resourceTemplates.length,
								})}
							</Badge>
						) : null}
					</div>
					{targetText ? <span className="set-host-card-meta mono ell">{targetText}</span> : null}
					{record.config.description ? (
						<span className="set-hint ell">{record.config.description}</span>
					) : null}
				</div>

				<div className="mcp-row-controls">
					<Select
						value={record.config.exposure ?? "codemode"}
						options={exposureOptions}
						ariaLabel={`${record.name} ${t("settings.mcpPage.fieldExposure")}`}
						onChange={(val) => onChangeExposure(val as McpExposure)}
					/>
					<Button size="sm" variant="secondary" disabled={isProbing || !isEnabled} onClick={onProbe}>
						{isProbing ? t("settings.mcpPage.probing") : t("settings.mcpPage.probe")}
					</Button>
					{supportsOAuth && !isWaitingOAuth && onStartOAuth !== undefined ? (
						<IconButton
							size="sm"
							aria-label={t("settings.mcpPage.signIn")}
							{...tip.handlers(t("settings.mcpPage.signIn"))}
							onClick={onStartOAuth}
						>
							<KeyRound size={ICON_SIZE.sm} />
						</IconButton>
					) : null}
					{supportsOAuth && record.hasOAuthTokens && !isWaitingOAuth && onLogoutOAuth !== undefined ? (
						<IconButton
							size="sm"
							aria-label={t("settings.mcpPage.signOut")}
							{...tip.handlers(t("settings.mcpPage.signOut"))}
							onClick={onLogoutOAuth}
						>
							<LogOut size={ICON_SIZE.sm} />
						</IconButton>
					) : null}
					{isProjectScope && record.isOverride ? (
						<IconButton
							size="sm"
							aria-label={t("settings.mcpPage.resetOverride")}
							{...tip.handlers(t("settings.mcpPage.resetOverride"))}
							onClick={onResetOverride}
						>
							<RotateCcw size={ICON_SIZE.sm} />
						</IconButton>
					) : null}
					{canEditDirect ? (
						<>
							<IconButton
								size="sm"
								aria-label={t("settings.mcpPage.editServer")}
								{...tip.handlers(t("settings.mcpPage.editServer"))}
								onClick={onEdit}
							>
								<Pencil size={ICON_SIZE.sm} />
							</IconButton>
							<IconButton
								size="sm"
								aria-label={t("common.delete")}
								{...tip.handlers(t("common.delete"))}
								onClick={onRemove}
							>
								<Trash2 size={ICON_SIZE.sm} />
							</IconButton>
						</>
					) : null}
					<input
						type="checkbox"
						role="switch"
						aria-checked={isEnabled}
						aria-label={record.name}
						className="set-switch"
						checked={isEnabled}
						onChange={(e) => onToggleEnabled(e.target.checked)}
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
				<div className="set-note is-error">
					<span>{oauthState.error}</span>
				</div>
			) : null}

			{probeResult?.error !== undefined ? (
				<div className="set-note is-error">
					<span>{probeResult.error}</span>
				</div>
			) : null}

			{probeResult !== undefined &&
			(probeResult.resources.length > 0 || probeResult.resourceTemplates.length > 0) ? (
				<div className="mcp-tools-list">
					<p className="set-hint">{t("settings.mcpPage.resourcesLabel")}</p>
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

			{probeResult !== undefined && probeResult.tools.length > 0 ? (
				<div className="mcp-tools-list">
					{probeResult.instructions ? <p className="set-hint">{probeResult.instructions}</p> : null}
					{probeResult.tools.map((tool) => (
						<div key={tool.name} className="mcp-tool-item">
							<div className="mcp-tool-text">
								<span className="mcp-tool-name mono">{tool.name}</span>
								{tool.description ? <span className="set-hint ell">{tool.description}</span> : null}
							</div>
							<Select
								value={tool.effectiveExposure}
								options={exposureOptions}
								ariaLabel={`${record.name}/${tool.name}`}
								onChange={(val) => onChangeToolExposure(tool.name, val as McpExposure)}
							/>
						</div>
					))}
				</div>
			) : null}
			{tip.render()}
		</div>
	);
}
