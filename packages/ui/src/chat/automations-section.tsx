/**
 * 自动化页面主体（Master-Detail 左右分栏）。
 *
 * 左侧为全部定时任务的紧凑清单，右侧展示当前选中任务的摘要、操作条与运行历史卡片；
 * 数据由宿主提供（本机 host runtime），组件只负责呈现与触发。
 */
import type { AutomationDefinition, AutomationRun, AutomationSummary, ModelInfo } from "@facet/protocol";
import {
	ArrowUpRight,
	CalendarClock,
	Clock,
	Download,
	Folder,
	MessageSquareText,
	Pencil,
	Play,
	Plus,
	Trash2,
	Upload,
} from "@facet/ui-primitives/icons";
import { type ChangeEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "../common/Badge.tsx";
import { Button } from "../common/Button.tsx";
import { ConfirmDialog } from "../common/ConfirmDialog.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { ListRow } from "../common/ListRow.tsx";
import { StatusDot, type StatusDotTone } from "../common/StatusDot.tsx";
import { ScrollArea } from "../common/scroll-area.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { AutomationEditor } from "./automation-editor.tsx";
import { formatRunMoment, runStatusView, scheduleLabel } from "./automation-schedule.ts";
import type { AutomationsDataSource } from "./settings-data-source.ts";
import { StatusNote } from "./settings-layout.tsx";

function statusDotToneOf(tone: ReturnType<typeof runStatusView>["tone"]): StatusDotTone {
	if (tone === "done") return "ok";
	if (tone === "failed") return "err";
	if (tone === "running") return "accent";
	return "muted";
}

/** 自动化分节参数。 */
export interface AutomationsSectionProps {
	/** 本机自动化数据源 */
	data: AutomationsDataSource;
	/** 当前连接能不能改设置（只读连接下按钮置灰） */
	canEdit: boolean;
	/** 打开某次运行对应的会话 */
	onOpenSession?: (file: string) => void;
}

/** 运行输出摘要的截断长度。 */
const OUTPUT_PREVIEW_CHARS = 240;

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function previewRunText(run: AutomationRun): string | undefined {
	const raw = run.error !== undefined && run.error.length > 0 ? run.error : run.output;
	if (raw === undefined) {
		return undefined;
	}
	const compacted = raw.trim().replace(/\n{2,}/g, "\n");
	if (compacted.length === 0) {
		return undefined;
	}
	return compacted.length > OUTPUT_PREVIEW_CHARS ? `${compacted.slice(0, OUTPUT_PREVIEW_CHARS)}…` : compacted;
}

/** 格式化单次运行的耗时；缺少起止时间戳或倒挂时返回 undefined。 */
function formatDuration(startedAt?: number, finishedAt?: number): string | undefined {
	if (startedAt === undefined || finishedAt === undefined || finishedAt < startedAt) {
		return undefined;
	}
	const seconds = Math.round((finishedAt - startedAt) / 1000);
	if (seconds < 1) {
		return "<1s";
	}
	if (seconds < 60) {
		return `${seconds}s`;
	}
	const minutes = Math.floor(seconds / 60);
	const rest = seconds % 60;
	return rest === 0 ? `${minutes}m` : `${minutes}m ${rest}s`;
}

/** 取路径末段用于胶囊展示，兼容 POSIX 与 Windows 分隔符。 */
function pathTail(path: string): string {
	const trimmed = path.replace(/[\\/]+$/, "");
	if (trimmed.length === 0) {
		return path;
	}
	const parts = trimmed.split(/[\\/]/);
	return parts[parts.length - 1] ?? path;
}

export function AutomationsSection({ data, canEdit, onOpenSession }: AutomationsSectionProps): ReactNode {
	const { t } = useI18n();
	const [summaries, setSummaries] = useState<readonly AutomationSummary[]>([]);
	const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
	const [runs, setRuns] = useState<readonly AutomationRun[]>([]);
	const [loadError, setLoadError] = useState<string | undefined>(undefined);
	const [actionError, setActionError] = useState<string | undefined>(undefined);
	const [busyId, setBusyId] = useState<string | undefined>(undefined);
	const [editorOpen, setEditorOpen] = useState(false);
	const [editing, setEditing] = useState<AutomationDefinition | undefined>(undefined);
	const [pendingDelete, setPendingDelete] = useState<AutomationSummary | undefined>(undefined);
	const [models, setModels] = useState<readonly ModelInfo[] | undefined>(undefined);
	const [providerAuth, setProviderAuth] = useState<Readonly<Record<string, boolean>> | undefined>(undefined);
	const loadSeq = useRef(0);
	const runsSeq = useRef(0);
	const fileInputRef = useRef<HTMLInputElement | null>(null);

	const reload = useCallback(async (): Promise<void> => {
		loadSeq.current += 1;
		const seq = loadSeq.current;
		try {
			const loaded = await data.loadAutomations();
			if (seq !== loadSeq.current) {
				return;
			}
			setSummaries(loaded);
			setSelectedId((current) => {
				if (current !== undefined && loaded.some((item) => item.automation.id === current)) {
					return current;
				}
				return loaded[0]?.automation.id;
			});
			setLoadError(undefined);
		} catch (error) {
			if (seq === loadSeq.current) {
				setLoadError(errorText(error));
			}
		}
	}, [data]);

	const reloadRuns = useCallback(
		async (automationId: string | undefined): Promise<void> => {
			runsSeq.current += 1;
			const seq = runsSeq.current;
			if (automationId === undefined) {
				setRuns([]);
				return;
			}
			try {
				const loaded = await data.loadRuns(automationId);
				if (seq === runsSeq.current) {
					setRuns(loaded);
				}
			} catch (error) {
				if (seq === runsSeq.current) {
					setActionError(errorText(error));
				}
			}
		},
		[data],
	);

	useEffect(() => {
		void reload();
		return data.subscribe(() => {
			void reload();
		});
	}, [data, reload]);

	useEffect(() => {
		void reloadRuns(selectedId);
	}, [reloadRuns, selectedId]);

	// 自动化变化时同步刷新选中任务的运行历史
	useEffect(() => {
		return data.subscribe(() => {
			void reloadRuns(selectedId);
		});
	}, [data, reloadRuns, selectedId]);

	useEffect(() => {
		if (data.loadProviders === undefined) {
			return;
		}
		let cancelled = false;
		void data
			.loadProviders()
			.then((providers) => {
				if (!cancelled) {
					setProviderAuth(
						Object.fromEntries(providers.map((provider) => [provider.id, provider.authenticated])),
					);
				}
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, [data]);

	useEffect(() => {
		if (data.loadModels === undefined) {
			return;
		}
		let cancelled = false;
		void data
			.loadModels()
			.then((loaded) => {
				if (!cancelled) {
					setModels(loaded);
				}
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, [data]);

	const selected = useMemo(
		() => summaries.find((item) => item.automation.id === selectedId) ?? summaries[0],
		[selectedId, summaries],
	);

	const run = async (key: string, work: () => Promise<void>): Promise<void> => {
		setBusyId(key);
		setActionError(undefined);
		try {
			await work();
			await reload();
			await reloadRuns(selectedId);
		} catch (error) {
			setActionError(errorText(error));
		} finally {
			setBusyId(undefined);
		}
	};

	const startNew = (): void => {
		setEditing(undefined);
		setEditorOpen(true);
	};

	const startEdit = (automation: AutomationDefinition): void => {
		setEditing(automation);
		setEditorOpen(true);
	};

	const handleImportFile = (event: ChangeEvent<HTMLInputElement>): void => {
		const file = event.target.files?.[0];
		event.target.value = "";
		if (file === undefined || data.importJson === undefined) {
			return;
		}
		const reader = new FileReader();
		reader.onload = () => {
			const text = typeof reader.result === "string" ? reader.result : "";
			void run("import", async () => {
				await data.importJson?.(text);
			});
		};
		reader.readAsText(file);
	};

	return (
		<div className="auto-page">
			<header className="auto-head">
				<div className="auto-head-title">
					<h1 className="auto-title">{t("settings.automations")}</h1>
					{summaries.length === 0 ? null : <Badge>{summaries.length}</Badge>}
				</div>
				<div className="auto-head-actions">
					{data.importJson === undefined ? null : (
						<input
							ref={fileInputRef}
							type="file"
							accept="application/json,.json"
							hidden
							onChange={handleImportFile}
						/>
					)}
					{data.importJson === undefined ? null : (
						<Button
							variant="ghost"
							size="sm"
							disabled={!canEdit}
							onClick={() => fileInputRef.current?.click()}
						>
							<Upload size={ICON_SIZE.sm} aria-hidden="true" />
							{t("settings.automationsPage.importAction")}
						</Button>
					)}
					{data.exportJson === undefined || data.saveText === undefined ? null : (
						<Button
							variant="ghost"
							size="sm"
							disabled={busyId === "export"}
							onClick={() =>
								void run("export", async () => {
									const json = await data.exportJson?.();
									if (json !== undefined) {
										await data.saveText?.("automations.json", json);
									}
								})
							}
						>
							<Download size={ICON_SIZE.sm} aria-hidden="true" />
							{t("settings.automationsPage.exportAction")}
						</Button>
					)}
					<Button variant="primary" size="sm" disabled={!canEdit} onClick={startNew}>
						<Plus size={ICON_SIZE.sm} aria-hidden="true" />
						{t("settings.automationsPage.newAutomation")}
					</Button>
				</div>
			</header>

			{loadError === undefined && actionError === undefined ? null : (
				<div className="auto-errors">
					{loadError === undefined ? null : (
						<StatusNote
							message={t("settings.automationsPage.loadFailed", { error: loadError })}
							onRetry={() => void reload()}
						/>
					)}
					{actionError === undefined ? null : <StatusNote message={actionError} />}
				</div>
			)}

			{summaries.length === 0 ? (
				<ScrollArea className="auto-body">
					<div className="auto-empty">
						<div className="auto-empty-icon">
							<Clock size={ICON_SIZE.lg} aria-hidden="true" />
						</div>
						<p className="auto-hint">{t("settings.automationsPage.empty")}</p>
					</div>
				</ScrollArea>
			) : (
				<div className="auto-split">
					<aside className="auto-list-pane">
						<ScrollArea className="auto-list" gutter={false}>
							<div className="auto-list-inner">
								{summaries.map((summary) => {
									const automation = summary.automation;
									const isSelected = selected?.automation.id === automation.id;
									const dotTone =
										summary.lastRun === undefined ? undefined : runStatusView(summary.lastRun.status);
									const subtitle = automation.prompt.trim() || pathTail(automation.cwd);
									return (
										<ListRow
											key={automation.id}
											as="button"
											interactive
											selected={isSelected}
											className={`auto-item-btn${isSelected ? " is-selected" : ""}${automation.enabled ? "" : " is-disabled"}`}
											onClick={() => setSelectedId(automation.id)}
										>
											<span className="auto-item-head">
												{dotTone === undefined ? (
													<StatusDot tone="muted" />
												) : (
													<StatusDot
														tone={statusDotToneOf(dotTone.tone)}
														role="img"
														aria-label={t(dotTone.labelKey)}
													/>
												)}
												<span className="auto-item-name ell">{automation.name}</span>
												<span className="auto-item-schedule">
													{scheduleLabel(automation.schedule.rrule, t)}
												</span>
											</span>
											<span className="auto-item-meta">
												<span className="ell">{subtitle}</span>
												<span className="auto-item-next mono">{formatRunMoment(automation.nextRunAt)}</span>
											</span>
										</ListRow>
									);
								})}
							</div>
						</ScrollArea>
					</aside>

					<section className="auto-detail-pane">
						{selected === undefined ? null : (
							<ScrollArea className="auto-detail" gutter={false}>
								<div className="auto-detail-inner">
									<div className="auto-detail-head">
										<div className="auto-detail-top">
											<div className="auto-detail-title-row">
												{selected.lastRun === undefined ? (
													<StatusDot tone="muted" />
												) : (
													<StatusDot
														tone={statusDotToneOf(runStatusView(selected.lastRun.status).tone)}
														role="img"
														aria-label={t(runStatusView(selected.lastRun.status).labelKey)}
													/>
												)}
												<h2 className="auto-detail-title ell">{selected.automation.name}</h2>
											</div>
											<div className="auto-detail-actions">
												<Button
													variant="secondary"
													size="sm"
													disabled={!canEdit || busyId === `run:${selected.automation.id}`}
													onClick={() =>
														void run(`run:${selected.automation.id}`, async () => {
															await data.runNow(selected.automation.id);
														})
													}
												>
													<Play size={ICON_SIZE.sm} aria-hidden="true" />
													{t("settings.automationsPage.runNow")}
												</Button>
												<Button
													variant="ghost"
													size="sm"
													disabled={!canEdit}
													onClick={() => startEdit(selected.automation)}
												>
													<Pencil size={ICON_SIZE.sm} aria-hidden="true" />
													{t("settings.automationsPage.edit")}
												</Button>
												<IconButton
													size="sm"
													aria-label={t("settings.automationsPage.delete")}
													disabled={!canEdit}
													onClick={() => setPendingDelete(selected)}
												>
													<Trash2 size={ICON_SIZE.md} />
												</IconButton>
											</div>
										</div>
										<div className="auto-detail-chips">
											<span className="auto-meta-chip">
												<Clock size={ICON_SIZE.sm} aria-hidden="true" />
												<span>{scheduleLabel(selected.automation.schedule.rrule, t)}</span>
											</span>
											<span className="auto-meta-chip">
												<CalendarClock size={ICON_SIZE.sm} aria-hidden="true" />
												<span>
													{t("settings.automationsPage.nextRun", {
														time: formatRunMoment(selected.automation.nextRunAt),
													})}
												</span>
											</span>
											<span className="auto-meta-chip mono" title={selected.automation.cwd}>
												<Folder size={ICON_SIZE.sm} aria-hidden="true" />
												<span className="ell">{pathTail(selected.automation.cwd)}</span>
											</span>
										</div>
										{selected.automation.prompt.trim().length === 0 ? null : (
											<div className="auto-detail-prompt-box">
												<MessageSquareText size={ICON_SIZE.sm} aria-hidden="true" />
												<p className="auto-detail-prompt">{selected.automation.prompt}</p>
											</div>
										)}
									</div>

									<div className="auto-runs">
										<div className="auto-runs-head">
											<span>{t("settings.automationsPage.history")}</span>
											<Badge>{runs.length}</Badge>
										</div>
										{runs.length === 0 ? (
											<p className="auto-hint">{t("settings.automationsPage.noRuns")}</p>
										) : (
											<div className="auto-run-list">
												{runs.map((item) => {
													const view = runStatusView(item.status);
													const preview = previewRunText(item);
													const duration = formatDuration(item.startedAt, item.finishedAt);
													return (
														<div key={item.id} className="auto-run-row">
															<div className="auto-run-rail">
																<StatusDot
																	tone={statusDotToneOf(view.tone)}
																	role="img"
																	aria-label={t(view.labelKey)}
																/>
																<span className="auto-run-line" aria-hidden="true" />
															</div>
															<div className="auto-run-body">
																<div className="auto-run-top">
																	<div className="auto-run-meta">
																		<span className="auto-run-time mono">
																			{formatRunMoment(item.scheduledFor)}
																		</span>
																		{duration === undefined ? null : (
																			<span className="auto-run-dur mono">{duration}</span>
																		)}
																	</div>
																	<div className="auto-run-actions">
																		{item.status === "pending" || item.status === "running" ? (
																			<Button
																				variant="secondary"
																				size="sm"
																				disabled={!canEdit || busyId === `cancel:${item.id}`}
																				onClick={() =>
																					void run(`cancel:${item.id}`, async () => {
																						await data.cancelRun(item.id);
																					})
																				}
																			>
																				{t("settings.automationsPage.cancelRun")}
																			</Button>
																		) : null}
																		{item.sessionFile !== undefined && onOpenSession !== undefined ? (
																			<Button
																				variant="ghost"
																				size="sm"
																				className="auto-run-open"
																				onClick={() => onOpenSession(item.sessionFile ?? "")}
																			>
																				{t("settings.automationsPage.openSession")}
																				<ArrowUpRight size={ICON_SIZE.sm} aria-hidden="true" />
																			</Button>
																		) : null}
																	</div>
																</div>
																{preview === undefined ? null : <p className="auto-run-output">{preview}</p>}
															</div>
														</div>
													);
												})}
											</div>
										)}
									</div>
								</div>
							</ScrollArea>
						)}
					</section>
				</div>
			)}

			<AutomationEditor
				open={editorOpen}
				initial={editing}
				models={models}
				providerAuth={providerAuth}
				{...(data.loadAgents === undefined ? {} : { loadAgents: data.loadAgents })}
				{...(data.loadProjects === undefined ? {} : { loadProjects: data.loadProjects })}
				{...(data.pickFolder === undefined ? {} : { pickFolder: data.pickFolder })}
				{...(data.addProject === undefined ? {} : { addProject: data.addProject })}
				onClose={() => setEditorOpen(false)}
				onSubmit={async (draft) => {
					const saved = await data.saveAutomation(draft);
					setSelectedId(saved.id);
					await reload();
				}}
			/>

			<ConfirmDialog
				open={pendingDelete !== undefined}
				title={t("settings.automationsPage.deleteTitle")}
				description={t("settings.automationsPage.deleteBody", {
					name: pendingDelete?.automation.name ?? "",
				})}
				confirmLabel={t("settings.automationsPage.delete")}
				tone="danger"
				onCancel={() => setPendingDelete(undefined)}
				onConfirm={() => {
					const target = pendingDelete;
					setPendingDelete(undefined);
					if (target === undefined) {
						return;
					}
					void run(`delete:${target.automation.id}`, async () => {
						await data.removeAutomation(target.automation.id);
						if (selectedId === target.automation.id) {
							setSelectedId(undefined);
						}
					});
				}}
			/>
		</div>
	);
}
