/**
 * 设置页「应用 → 自动化」分节。
 *
 * 列出本机全部定时任务（名称、日程、下次运行、上次运行），选中一个任务后列出它的运行历史；
 * 每次运行按状态点与时刻呈现，可打开对应会话、取消未终态的运行；另有新建 / 编辑弹窗与删除确认。
 * 数据由宿主给（本机 host runtime），组件只做呈现与触发。
 */
import {
	AUTOMATION_MAX_CONCURRENT_LIMIT,
	AUTOMATION_MIN_CONCURRENT,
	type AutomationDefinition,
	type AutomationRun,
	type AutomationSummary,
	type ModelInfo,
} from "@facet/protocol";
import { Trash2 } from "lucide-react";
import { type ChangeEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../common/Button.tsx";
import { ConfirmDialog } from "../common/ConfirmDialog.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { Input } from "../common/Input.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { AutomationEditor } from "./automation-editor.tsx";
import { formatRunMoment, runStatusView, scheduleLabel } from "./automation-schedule.ts";
import type { AutomationsDataSource } from "./settings-data-source.ts";
import { SettingsGroup, SettingsRow, StatusNote } from "./settings-layout.tsx";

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
	if (run.error !== undefined && run.error.length > 0) {
		return run.error;
	}
	if (run.output === undefined) {
		return undefined;
	}
	return run.output.length > OUTPUT_PREVIEW_CHARS
		? `${run.output.slice(0, OUTPUT_PREVIEW_CHARS)}…`
		: run.output;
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
	const [maxConcurrent, setMaxConcurrent] = useState("");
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
		if (data.loadSettings === undefined) {
			return;
		}
		let cancelled = false;
		void data
			.loadSettings()
			.then((loaded) => {
				if (!cancelled) {
					setMaxConcurrent(String(loaded.maxConcurrent));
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
		() => summaries.find((item) => item.automation.id === selectedId),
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

	const descriptionOf = (summary: AutomationSummary): string => {
		const { automation, lastRun } = summary;
		const parts = [
			scheduleLabel(automation.schedule.rrule, t),
			t("settings.automationsPage.nextRun", { time: formatRunMoment(automation.nextRunAt) }),
		];
		parts.push(
			lastRun === undefined
				? t("settings.automationsPage.neverRan")
				: t("settings.automationsPage.lastRun", { time: formatRunMoment(lastRun.scheduledFor) }),
		);
		return parts.join(" · ");
	};

	return (
		<section className="set-section">
			{loadError === undefined ? null : (
				<StatusNote
					message={t("settings.automationsPage.loadFailed", { error: loadError })}
					onRetry={() => void reload()}
				/>
			)}
			{actionError === undefined ? null : (
				<div className="set-note is-error">
					<span>{actionError}</span>
				</div>
			)}

			<SettingsGroup
				label={t("settings.automations")}
				action={
					<>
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
							<Button size="sm" disabled={!canEdit} onClick={() => fileInputRef.current?.click()}>
								{t("settings.automationsPage.importAction")}
							</Button>
						)}
						{data.exportJson === undefined || data.saveText === undefined ? null : (
							<Button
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
								{t("settings.automationsPage.exportAction")}
							</Button>
						)}
						<Button variant="primary" size="sm" disabled={!canEdit} onClick={startNew}>
							{t("settings.automationsPage.newAutomation")}
						</Button>
					</>
				}
			>
				{data.loadSettings === undefined || data.saveSettings === undefined ? null : (
					<SettingsRow title={t("settings.automationsPage.maxConcurrent")}>
						<Input
							size="sm"
							type="number"
							min={AUTOMATION_MIN_CONCURRENT}
							max={AUTOMATION_MAX_CONCURRENT_LIMIT}
							value={maxConcurrent}
							disabled={!canEdit || busyId === "settings"}
							aria-label={t("settings.automationsPage.maxConcurrent")}
							onChange={(event) => setMaxConcurrent(event.target.value)}
						/>
						<Button
							size="sm"
							disabled={!canEdit || busyId === "settings"}
							onClick={() =>
								void run("settings", async () => {
									const saved = await data.saveSettings?.({ maxConcurrent: Number(maxConcurrent) });
									if (saved !== undefined) {
										setMaxConcurrent(String(saved.maxConcurrent));
									}
								})
							}
						>
							{t("settings.automationsPage.save")}
						</Button>
					</SettingsRow>
				)}
				{summaries.length === 0 ? (
					<p className="set-hint">{t("settings.automationsPage.empty")}</p>
				) : (
					summaries.map((summary) => {
						const automation = summary.automation;
						const key = automation.id;
						return (
							<SettingsRow key={key} title={automation.name} description={descriptionOf(summary)}>
								<Button
									size="sm"
									disabled={!canEdit || busyId === `run:${key}`}
									onClick={() =>
										void run(`run:${key}`, async () => {
											await data.runNow(automation.id);
										})
									}
								>
									{t("settings.automationsPage.runNow")}
								</Button>
								<Button size="sm" onClick={() => setSelectedId(selectedId === key ? undefined : key)}>
									{t("settings.automationsPage.history")}
								</Button>
								<Button size="sm" disabled={!canEdit} onClick={() => startEdit(automation)}>
									{t("settings.automationsPage.edit")}
								</Button>
								<IconButton
									size="xs"
									aria-label={t("settings.automationsPage.delete")}
									disabled={!canEdit}
									onClick={() => setPendingDelete(summary)}
								>
									<Trash2 size={ICON_SIZE.sm} />
								</IconButton>
							</SettingsRow>
						);
					})
				)}
			</SettingsGroup>

			{selected === undefined ? null : (
				<SettingsGroup label={`${t("settings.automationsPage.runs")} · ${selected.automation.name}`}>
					{runs.length === 0 ? (
						<p className="set-hint">{t("settings.automationsPage.noRuns")}</p>
					) : (
						runs.map((item) => {
							const view = runStatusView(item.status);
							const preview = previewRunText(item);
							return (
								<SettingsRow
									key={item.id}
									leading={
										<span
											className={`automation-run-dot is-${view.tone}`}
											role="img"
											aria-label={t(view.labelKey)}
										/>
									}
									title={formatRunMoment(item.scheduledFor)}
									description={
										preview === undefined ? undefined : (
											<span className="automation-run-output">{preview}</span>
										)
									}
								>
									{item.status === "pending" || item.status === "running" ? (
										<Button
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
										<Button size="sm" onClick={() => onOpenSession(item.sessionFile ?? "")}>
											{t("settings.automationsPage.openSession")}
										</Button>
									) : null}
								</SettingsRow>
							);
						})
					)}
				</SettingsGroup>
			)}

			<AutomationEditor
				open={editorOpen}
				initial={editing}
				models={models}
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
		</section>
	);
}
