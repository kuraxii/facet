/**
 * 自动化页面主体（两级 List Grid → Detail View 架构）。
 *
 * 默认展示简洁的双列卡片网格，只呈现任务名、状态点、日程与目录尾段；
 * 点击卡片进入详情视图查看运行历史与元数据。
 */
import type {
	AutomationDefinition,
	AutomationDraft,
	AutomationRun,
	AutomationSummary,
	ModelInfo,
} from "@facet/protocol";
import { ArrowLeft, Clock, Download, Plus, Upload } from "@facet/ui-primitives/icons";
import { type ChangeEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../common/Button.tsx";
import { ConfirmDialog } from "../common/ConfirmDialog.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { ListRow } from "../common/ListRow.tsx";
import { StatusDot } from "../common/StatusDot.tsx";
import { ScrollArea } from "../common/scroll-area.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { useHoverTip } from "../tip.tsx";
import { AutomationDetailView, pathTail, statusDotToneOf } from "./automation-detail-view.tsx";
import { AutomationEditor } from "./automation-editor.tsx";
import { runStatusView, scheduleLabel } from "./automation-schedule.ts";
import type { AutomationsDataSource } from "./settings-data-source.ts";
import { StatusNote } from "./settings-layout.tsx";

/** 自动化分节参数。 */
export interface AutomationsSectionProps {
	/** 本机自动化数据源 */
	data: AutomationsDataSource;
	/** 当前连接能不能改设置（只读连接下按钮置灰） */
	canEdit: boolean;
	/** 打开某次运行对应的会话 */
	onOpenSession?: (file: string) => void;
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** 将现有任务定义转为可提交的草稿对象，仅覆写需要变更的字段。 */
function draftFromDefinition(automation: AutomationDefinition, enabled: boolean): AutomationDraft {
	return {
		id: automation.id,
		name: automation.name,
		prompt: automation.prompt,
		rrule: automation.schedule.rrule,
		dtstart: automation.schedule.dtstart,
		enabled,
		cwd: automation.cwd,
		...(automation.precheckCommand === undefined ? {} : { precheckCommand: automation.precheckCommand }),
		...(automation.reuseSession === undefined ? {} : { reuseSession: automation.reuseSession }),
		...(automation.worktree === undefined ? {} : { worktree: automation.worktree }),
		...(automation.event === undefined ? {} : { event: automation.event }),
		...(automation.agentId === undefined ? {} : { agentId: automation.agentId }),
		...(automation.model === undefined ? {} : { model: automation.model }),
		...(automation.thinkingLevel === undefined ? {} : { thinkingLevel: automation.thinkingLevel }),
	};
}

export function AutomationsSection({ data, canEdit, onOpenSession }: AutomationsSectionProps): ReactNode {
	const { t } = useI18n();
	const tip = useHoverTip();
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
			setSelectedId((current) =>
				current !== undefined && loaded.some((item) => item.automation.id === current) ? current : undefined,
			);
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
		() =>
			selectedId === undefined ? undefined : summaries.find((item) => item.automation.id === selectedId),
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
					{selected === undefined ? (
						<h1 className="auto-title">{t("settings.automations")}</h1>
					) : (
						<Button variant="ghost" size="sm" onClick={() => setSelectedId(undefined)}>
							<ArrowLeft size={ICON_SIZE.md} aria-hidden="true" />
							<span>{t("settings.automations")}</span>
						</Button>
					)}
				</div>
				{selected === undefined ? (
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
							<IconButton
								size="sm"
								aria-label={t("settings.automationsPage.importAction")}
								disabled={!canEdit}
								onClick={() => fileInputRef.current?.click()}
								{...tip.handlers(t("settings.automationsPage.importAction"))}
							>
								<Upload size={ICON_SIZE.md} aria-hidden="true" />
							</IconButton>
						)}
						{data.exportJson === undefined || data.saveText === undefined ? null : (
							<IconButton
								size="sm"
								aria-label={t("settings.automationsPage.exportAction")}
								disabled={busyId === "export"}
								onClick={() =>
									void run("export", async () => {
										const json = await data.exportJson?.();
										if (json !== undefined) {
											await data.saveText?.("automations.json", json);
										}
									})
								}
								{...tip.handlers(t("settings.automationsPage.exportAction"))}
							>
								<Download size={ICON_SIZE.md} aria-hidden="true" />
							</IconButton>
						)}
						<Button variant="primary" size="sm" disabled={!canEdit} onClick={startNew}>
							<Plus size={ICON_SIZE.sm} aria-hidden="true" />
							{t("settings.automationsPage.newAutomation")}
						</Button>
					</div>
				) : null}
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

			<ScrollArea className="auto-body">
				{selected !== undefined ? (
					<AutomationDetailView
						summary={selected}
						runs={runs}
						canEdit={canEdit}
						busyId={busyId}
						onRunNow={() =>
							void run(`run:${selected.automation.id}`, async () => {
								await data.runNow(selected.automation.id);
							})
						}
						onToggleEnabled={(enabled) =>
							void run(`toggle:${selected.automation.id}`, async () => {
								await data.saveAutomation(draftFromDefinition(selected.automation, enabled));
							})
						}
						onEdit={() => startEdit(selected.automation)}
						onDelete={() => setPendingDelete(selected)}
						onCancelRun={(runId) =>
							void run(`cancel:${runId}`, async () => {
								await data.cancelRun(runId);
							})
						}
						{...(onOpenSession === undefined ? {} : { onOpenSession })}
					/>
				) : summaries.length === 0 ? (
					<div className="auto-empty">
						<div className="auto-empty-icon">
							<Clock size={ICON_SIZE.lg} aria-hidden="true" />
						</div>
						<p className="auto-hint">{t("settings.automationsPage.empty")}</p>
					</div>
				) : (
					<div className="auto-inner">
						<div className="auto-grid">
							{summaries.map((summary) => {
								const automation = summary.automation;
								const dotView =
									summary.lastRun === undefined ? undefined : runStatusView(summary.lastRun.status);
								return (
									<ListRow
										key={automation.id}
										as="button"
										interactive={false}
										className={automation.enabled ? "auto-card" : "auto-card is-disabled"}
										onClick={() => setSelectedId(automation.id)}
									>
										<span className="auto-card-name ell">{automation.name}</span>
										<span className="auto-card-meta">
											{dotView === undefined ? (
												<StatusDot tone="muted" />
											) : (
												<StatusDot
													tone={statusDotToneOf(dotView.tone)}
													role="img"
													aria-label={t(dotView.labelKey)}
												/>
											)}
											<span className="ell">{scheduleLabel(automation.schedule.rrule, t)}</span>
											{automation.cwd.trim().length > 0 ? (
												<>
													<span aria-hidden="true">·</span>
													<span className="mono ell">{pathTail(automation.cwd)}</span>
												</>
											) : null}
										</span>
									</ListRow>
								);
							})}
						</div>
					</div>
				)}
			</ScrollArea>

			<AutomationEditor
				open={editorOpen}
				initial={editing}
				models={models}
				providerAuth={providerAuth}
				{...(data.loadAgents === undefined ? {} : { loadAgents: data.loadAgents })}
				{...(data.pickFolder === undefined ? {} : { pickFolder: data.pickFolder })}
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
			{tip.render()}
		</div>
	);
}
