/**
 * 设置页「主机 → MCP」分节。
 *
 * 管理全局 `<agentDir>/mcp.json` 与项目级 `<cwd>/.pi/mcp.json`（含轻量化覆写与项目信任开关），
 * 支持新增/编辑/删除、JSON 批量导入、实时连接探测与 OAuth 浏览器授权。
 */
import type {
	McpConfigState,
	McpExposure,
	McpOAuthStatus,
	McpProbeResult,
	McpServerConfig,
	McpServerRecord,
} from "@facet/protocol";
import { Plus, ShieldCheck, Upload } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../common/Button.tsx";
import { Select } from "../common/select.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { useModalPresence } from "../modal.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { McpImportDialog } from "./McpImportDialog.tsx";
import { McpServerDialog } from "./McpServerDialog.tsx";
import { McpServerRow } from "./McpServerRow.tsx";
import type { SettingsDataSource } from "./settings-data-source.ts";
import { SettingsGroup, SettingsRow, StatusNote } from "./settings-layout.tsx";

const GLOBAL_SCOPE_VALUE = "__global__";
const OAUTH_POLL_INTERVAL_MS = 1200;

export interface McpProjectChoice {
	readonly path: string;
	readonly name: string;
}

export interface SettingsMcpSectionProps {
	data: SettingsDataSource;
	projects?: readonly McpProjectChoice[];
	initialCwd?: string;
}

export function SettingsMcpSection({ data, projects = [], initialCwd }: SettingsMcpSectionProps): ReactNode {
	const { t } = useI18n();
	const [selectedScope, setSelectedScope] = useState<string>(initialCwd ?? GLOBAL_SCOPE_VALUE);
	const [state, setState] = useState<McpConfigState | undefined>(undefined);
	const [isLoading, setIsLoading] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);
	const [notice, setNotice] = useState<string | undefined>(undefined);
	const [probes, setProbes] = useState<Readonly<Record<string, McpProbeResult>>>({});
	const [probingNames, setProbingNames] = useState<ReadonlySet<string>>(() => new Set());
	const [oauthByServer, setOAuthByServer] = useState<Readonly<Record<string, McpOAuthStatus>>>({});
	const [dialogMode, setDialogMode] = useState<
		{ kind: "add" } | { kind: "edit"; record: McpServerRecord } | undefined
	>(undefined);
	const [importOpen, setImportOpen] = useState(false);

	const isServerDialogMounted = useModalPresence(dialogMode !== undefined);
	const isImportMounted = useModalPresence(importOpen);
	const editingRef = useRef<McpServerRecord | undefined>(undefined);
	if (dialogMode?.kind === "edit") {
		editingRef.current = dialogMode.record;
	} else if (dialogMode?.kind === "add") {
		editingRef.current = undefined;
	}

	const scopeOptions = [
		{ value: GLOBAL_SCOPE_VALUE, label: t("settings.mcpPage.globalScope") },
		...projects.map((proj) => ({ value: proj.path, label: proj.name })),
	];
	// 当前会话目录可能不在已登记项目清单里（scratch、worktree 或历史目录），此时回退到全局作用域
	const activeScope = scopeOptions.some((option) => option.value === selectedScope)
		? selectedScope
		: GLOBAL_SCOPE_VALUE;
	const activeCwd = activeScope === GLOBAL_SCOPE_VALUE ? undefined : activeScope;
	const isProjectScope = activeCwd !== undefined;

	const load = useCallback(async () => {
		if (data.loadMcpConfig === undefined) {
			return;
		}
		setIsLoading(true);
		setError(undefined);
		try {
			setState(await data.loadMcpConfig(activeCwd));
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : String(failure));
		} finally {
			setIsLoading(false);
		}
	}, [activeCwd, data]);

	useEffect(() => {
		void load();
	}, [load]);

	// 轮询仍处于等待浏览器授权中的 MCP OAuth 会话，自动完成本地回环后的状态收敛
	const waitingEntries = Object.values(oauthByServer).filter((item) => item.phase === "waiting_browser");
	useEffect(() => {
		if (waitingEntries.length === 0 || data.mcpOAuthStatus === undefined) {
			return;
		}
		const pollStatus = data.mcpOAuthStatus;
		const timer = setInterval(() => {
			for (const entry of waitingEntries) {
				void pollStatus(entry.loginId)
					.then((next) => {
						setOAuthByServer((cur) => ({ ...cur, [next.serverName]: next }));
						if (next.phase === "done") {
							void load();
						}
					})
					.catch(() => undefined);
			}
		}, OAUTH_POLL_INTERVAL_MS);
		return () => clearInterval(timer);
	}, [data.mcpOAuthStatus, load, waitingEntries]);

	const runConfigMutation = async (work: () => Promise<McpConfigState>): Promise<void> => {
		setError(undefined);
		setNotice(undefined);
		try {
			setState(await work());
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : String(failure));
		}
	};

	const handleToggleTrust = async (trusted: boolean): Promise<void> => {
		if (activeCwd === undefined || data.setProjectTrust === undefined) {
			return;
		}
		setError(undefined);
		try {
			await data.setProjectTrust(activeCwd, trusted);
			await load();
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : String(failure));
		}
	};

	const handleSaveServer = async (input: {
		name: string;
		config: McpServerConfig;
		previousName?: string;
	}): Promise<void> => {
		if (data.saveMcpServer === undefined) {
			return;
		}
		const targetScope = editingRef.current?.scope ?? (isProjectScope ? "project" : "global");
		const next = await data.saveMcpServer({
			...input,
			scope: targetScope,
			...(activeCwd === undefined ? {} : { cwd: activeCwd }),
		});
		setState(next);
	};

	const handleProbe = async (name: string): Promise<void> => {
		if (data.probeMcpServer === undefined) {
			return;
		}
		setProbingNames((cur) => new Set([...cur, name]));
		try {
			const res = await data.probeMcpServer(name, activeCwd);
			setProbes((cur) => ({ ...cur, [name]: res }));
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : String(failure));
		} finally {
			setProbingNames((cur) => {
				const next = new Set(cur);
				next.delete(name);
				return next;
			});
		}
	};

	const handleStartOAuth = async (name: string): Promise<void> => {
		if (data.mcpOAuthStart === undefined) {
			return;
		}
		setError(undefined);
		try {
			const status = await data.mcpOAuthStart(name, activeCwd);
			setOAuthByServer((cur) => ({ ...cur, [name]: status }));
			if (status.phase === "waiting_browser" && status.authUrl !== undefined) {
				window.open(status.authUrl, "_blank", "noopener");
			} else if (status.phase === "done") {
				await load();
			}
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : String(failure));
		}
	};

	const patchRecordConfig = (
		record: McpServerRecord,
		patch: Partial<Pick<McpServerConfig, "enabled" | "exposure" | "toolExposure">>,
	): void => {
		const setOverride = data.setMcpProjectOverride;
		const saveServer = data.saveMcpServer;
		if (activeCwd !== undefined && record.scope === "global" && setOverride !== undefined) {
			void runConfigMutation(() => setOverride(activeCwd, record.name, patch));
			return;
		}
		if (saveServer !== undefined) {
			void runConfigMutation(() =>
				saveServer({
					name: record.name,
					config: { ...record.config, ...patch },
					scope: record.scope,
					cwd: activeCwd,
				}),
			);
		}
	};

	const submitOAuthRedirect = data.mcpOAuthSubmitRedirect;
	const cancelOAuth = data.mcpOAuthCancel;
	const logoutOAuth = data.mcpOAuthLogout;
	const importServers = data.importMcpServers;

	return (
		<>
			{error !== undefined ? (
				<StatusNote message={t("settings.mcpPage.readFailed", { error })} onRetry={() => void load()} />
			) : null}
			{state !== undefined && state.errors.length > 0 ? (
				<StatusNote message={state.errors.join("\n")} onRetry={() => void load()} />
			) : null}

			{projects.length > 0 ? (
				<SettingsGroup>
					<SettingsRow title={t("settings.mcpPage.scopeLabel")}>
						<Select
							value={activeScope}
							options={scopeOptions}
							ariaLabel={t("settings.mcpPage.scopeLabel")}
							onChange={(val) => {
								setSelectedScope(val);
								setProbes({});
							}}
						/>
					</SettingsRow>
					{isProjectScope && state !== undefined && (state.requiresTrust || state.hasProjectMcpFile) ? (
						<SettingsRow
							leading={<ShieldCheck size={ICON_SIZE.md} />}
							title={t("settings.mcpPage.projectTrustTitle")}
							isStacked
						>
							<span className="set-hint mono ell">{state.projectPath ?? activeCwd}</span>
							<Button
								size="sm"
								variant={state.projectTrusted ? "secondary" : "primary"}
								onClick={() => void handleToggleTrust(!state.projectTrusted)}
							>
								{state.projectTrusted
									? t("settings.mcpPage.projectUntrustButton")
									: t("settings.mcpPage.projectTrustButton")}
							</Button>
						</SettingsRow>
					) : null}
				</SettingsGroup>
			) : null}

			<SettingsGroup
				label={t("settings.mcpPage.serversTitle")}
				action={
					<div className="set-item-control">
						{importServers === undefined ? null : (
							<Button size="sm" variant="secondary" onClick={() => setImportOpen(true)}>
								<Upload size={ICON_SIZE.sm} />
								{t("settings.mcpPage.importJson")}
							</Button>
						)}
						{data.saveMcpServer === undefined ? null : (
							<Button size="sm" variant="secondary" onClick={() => setDialogMode({ kind: "add" })}>
								<Plus size={ICON_SIZE.sm} />
								{t("settings.mcpPage.addServer")}
							</Button>
						)}
					</div>
				}
			>
				{notice !== undefined ? <p className="set-hint">{notice}</p> : null}
				{isLoading && state === undefined ? (
					<p className="set-hint">{t("settings.mcpPage.loading")}</p>
				) : state === undefined || state.servers.length === 0 ? (
					<p className="archived-empty">{t("settings.mcpPage.empty")}</p>
				) : (
					<div className="mcp-server-list">
						{state.servers.map((record) => (
							<McpServerRow
								key={`${record.scope}:${record.name}`}
								record={record}
								isProjectScope={isProjectScope}
								isProbing={probingNames.has(record.name)}
								probeResult={probes[record.name]}
								oauthState={oauthByServer[record.name]}
								onToggleEnabled={(enabled) => patchRecordConfig(record, { enabled })}
								onChangeExposure={(exposure: McpExposure) => patchRecordConfig(record, { exposure })}
								onChangeToolExposure={(toolName, exposure) =>
									patchRecordConfig(record, {
										toolExposure: { ...record.config.toolExposure, [toolName]: exposure },
									})
								}
								onResetOverride={() => {
									const setOverride = data.setMcpProjectOverride;
									if (activeCwd !== undefined && setOverride !== undefined) {
										void runConfigMutation(() => setOverride(activeCwd, record.name, null));
									}
								}}
								onProbe={() => void handleProbe(record.name)}
								onEdit={() => setDialogMode({ kind: "edit", record })}
								onRemove={() => {
									const removeServer = data.removeMcpServer;
									if (removeServer !== undefined) {
										void runConfigMutation(() =>
											removeServer(record.name, { scope: record.scope, cwd: activeCwd }),
										);
									}
								}}
								onStartOAuth={
									data.mcpOAuthStart === undefined ? undefined : () => void handleStartOAuth(record.name)
								}
								onSubmitOAuthRedirect={
									submitOAuthRedirect === undefined
										? undefined
										: (url) => {
												const loginId = oauthByServer[record.name]?.loginId;
												if (loginId === undefined) {
													return;
												}
												void submitOAuthRedirect(loginId, url).then((next) => {
													setOAuthByServer((cur) => ({ ...cur, [record.name]: next }));
													if (next.phase === "done") {
														void load();
													}
												});
											}
								}
								onCancelOAuth={
									cancelOAuth === undefined
										? undefined
										: () => {
												const loginId = oauthByServer[record.name]?.loginId;
												if (loginId !== undefined) {
													void cancelOAuth(loginId);
												}
												setOAuthByServer((cur) => {
													const next = { ...cur };
													delete next[record.name];
													return next;
												});
											}
								}
								onLogoutOAuth={
									logoutOAuth === undefined
										? undefined
										: () => void runConfigMutation(() => logoutOAuth(record.name, activeCwd))
								}
							/>
						))}
					</div>
				)}
			</SettingsGroup>

			{isServerDialogMounted ? (
				<McpServerDialog
					open={dialogMode !== undefined}
					initialRecord={editingRef.current}
					onClose={() => setDialogMode(undefined)}
					onSubmit={handleSaveServer}
				/>
			) : null}

			{isImportMounted && importServers !== undefined ? (
				<McpImportDialog
					open={importOpen}
					onClose={() => setImportOpen(false)}
					onSubmit={async (jsonText, overwrite) => {
						const res = await importServers({
							jsonText,
							scope: isProjectScope ? "project" : "global",
							cwd: activeCwd,
							overwrite,
						});
						setState(res.state);
						setNotice(
							t("settings.mcpPage.importResult", {
								imported: res.imported.length,
								skipped: res.skipped.length,
							}),
						);
					}}
				/>
			) : null}
		</>
	);
}
