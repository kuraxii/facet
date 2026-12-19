/**
 * 自动化任务的新建 / 编辑弹窗。
 *
 * 字段：名称、提示词、日程（预设档位或自定义 cron / RRULE）、目标目录、可选的模型与思考档位、
 * 启用开关。日程与必填字段校验都在提交前做，失败就地给事实与重试。
 */
import {
	type AgentAvailability,
	type AutomationDefinition,
	type AutomationDraft,
	type AutomationEventTrigger,
	type ModelInfo,
	PI_AGENT_ID,
	type ProjectRecord,
	type ThinkingLevel,
} from "@facet/protocol";
import { X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { Button } from "../common/Button.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { Input } from "../common/Input.tsx";
import { Select } from "../common/select.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { Modal, useModalPresence } from "../modal.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { AutomationDirectoryPicker } from "./automation-directory-picker.tsx";
import {
	DEFAULT_SCHEDULE_DRAFT,
	type ScheduleDraft,
	type ScheduleMode,
	scheduleDraftExpression,
	scheduleDraftFrom,
	validateScheduleDraft,
} from "./automation-schedule.ts";
import { type DraftProjectOption, resolveDraftProjects } from "./draft-project-options.ts";
import { THINKING_LEVELS } from "./provider-thinking-levels.ts";

/** 没有 Agent 清单数据源时的兜底：只有内置 Pi。 */
const DEFAULT_AGENTS: readonly AgentAvailability[] = [
	{ id: PI_AGENT_ID, kind: "pi", name: "Pi", available: true, enabled: true, builtIn: true },
];

/** 星期下拉的展示顺序：周一到周日，值为 0-6（0 为周日）。 */
const WEEKDAY_OPTIONS: readonly {
	value: number;
	labelKey:
		| "settings.automationsPage.weekdayMon"
		| "settings.automationsPage.weekdayTue"
		| "settings.automationsPage.weekdayWed"
		| "settings.automationsPage.weekdayThu"
		| "settings.automationsPage.weekdayFri"
		| "settings.automationsPage.weekdaySat"
		| "settings.automationsPage.weekdaySun";
}[] = [
	{ value: 1, labelKey: "settings.automationsPage.weekdayMon" },
	{ value: 2, labelKey: "settings.automationsPage.weekdayTue" },
	{ value: 3, labelKey: "settings.automationsPage.weekdayWed" },
	{ value: 4, labelKey: "settings.automationsPage.weekdayThu" },
	{ value: 5, labelKey: "settings.automationsPage.weekdayFri" },
	{ value: 6, labelKey: "settings.automationsPage.weekdaySat" },
	{ value: 0, labelKey: "settings.automationsPage.weekdaySun" },
];

const SCHEDULE_MODES: readonly {
	value: ScheduleMode;
	labelKey:
		| "settings.automationsPage.modeHourly"
		| "settings.automationsPage.modeDaily"
		| "settings.automationsPage.modeWeekdays"
		| "settings.automationsPage.modeWeekly"
		| "settings.automationsPage.modeCustom";
}[] = [
	{ value: "hourly", labelKey: "settings.automationsPage.modeHourly" },
	{ value: "daily", labelKey: "settings.automationsPage.modeDaily" },
	{ value: "weekdays", labelKey: "settings.automationsPage.modeWeekdays" },
	{ value: "weekly", labelKey: "settings.automationsPage.modeWeekly" },
	{ value: "custom", labelKey: "settings.automationsPage.modeCustom" },
];

/** 编辑弹窗参数。 */
export interface AutomationEditorProps {
	/** 是否打开 */
	open: boolean;
	/** 编辑已有任务；新建时缺省 */
	initial?: AutomationDefinition;
	/** 可选的模型清单；缺省时不显示模型选择 */
	models?: readonly ModelInfo[];
	/** 各提供方是否已配置凭证；缺省时不按凭证过滤模型 */
	providerAuth?: Readonly<Record<string, boolean>> | undefined;
	/** 读本机 Agent 清单；缺省时只有内置 Pi */
	loadAgents?: () => Promise<readonly AgentAvailability[]>;
	/** 读本机已登记项目；与 `pickFolder` 都缺省时目标目录退化为手填输入 */
	loadProjects?: () => Promise<readonly ProjectRecord[]>;
	/** 弹出本机目录选择；取消返回 undefined */
	pickFolder?: () => Promise<string | undefined>;
	/** 把目录登记为项目并返回规范化路径 */
	addProject?: (path: string) => Promise<string>;
	/** 关闭弹窗 */
	onClose: () => void;
	/** 提交草稿；抛错时在弹窗内显示原文 */
	onSubmit: (draft: AutomationDraft) => Promise<void>;
}

function modelKeyOf(initial: AutomationDefinition | undefined): string {
	if (initial?.model === undefined) {
		return "";
	}
	return `${initial.model.provider}/${initial.model.id}`;
}

export function AutomationEditor({
	open,
	initial,
	models,
	providerAuth,
	loadAgents,
	loadProjects,
	pickFolder,
	addProject,
	onClose,
	onSubmit,
}: AutomationEditorProps): ReactNode {
	const { t } = useI18n();
	const modalMounted = useModalPresence(open);
	const [name, setName] = useState("");
	const [prompt, setPrompt] = useState("");
	const [cwd, setCwd] = useState("");
	const [projects, setProjects] = useState<readonly DraftProjectOption[]>([]);
	const [isPicking, setIsPicking] = useState(false);
	const [precheckCommand, setPrecheckCommand] = useState("");
	const [schedule, setSchedule] = useState<ScheduleDraft>(DEFAULT_SCHEDULE_DRAFT);
	const [agentId, setAgentId] = useState<string>(PI_AGENT_ID);
	const [agents, setAgents] = useState<readonly AgentAvailability[]>(DEFAULT_AGENTS);
	const [modelKey, setModelKey] = useState("");
	const [thinkingLevel, setThinkingLevel] = useState("");
	const [enabled, setEnabled] = useState(true);
	const [reuseSession, setReuseSession] = useState(false);
	const [worktree, setWorktree] = useState(false);
	const [eventKind, setEventKind] = useState<"none" | AutomationEventTrigger["kind"]>("none");
	const [eventPath, setEventPath] = useState("");
	const [eventCommand, setEventCommand] = useState("");
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);

	const refreshProjects = async (): Promise<void> => {
		if (loadProjects === undefined) {
			return;
		}
		try {
			const loaded = await loadProjects();
			setProjects(
				resolveDraftProjects(
					loaded.map((item) => ({ path: item.path, name: item.name })),
					[],
				),
			);
		} catch {
			// 读不到项目清单时仍可手填或选路径
		}
	};

	useEffect(() => {
		if (!open) {
			setError(undefined);
			setIsSubmitting(false);
			return;
		}
		setProjects([]);
		setAgents(DEFAULT_AGENTS);
		void loadAgents?.()
			.then((loaded) => {
				setAgents(loaded.length === 0 ? DEFAULT_AGENTS : loaded);
			})
			.catch(() => undefined);
		void loadProjects?.()
			.then((loaded) => {
				setProjects(
					resolveDraftProjects(
						loaded.map((item) => ({ path: item.path, name: item.name })),
						[],
					),
				);
			})
			.catch(() => undefined);
		setName(initial?.name ?? "");
		setPrompt(initial?.prompt ?? "");
		setCwd(initial?.cwd ?? "");
		setPrecheckCommand(initial?.precheckCommand ?? "");
		setSchedule(
			scheduleDraftFrom(initial?.schedule.rrule ?? scheduleDraftExpression(DEFAULT_SCHEDULE_DRAFT)),
		);
		setAgentId(initial?.agentId ?? PI_AGENT_ID);
		setModelKey(modelKeyOf(initial));
		setThinkingLevel(initial?.thinkingLevel ?? "");
		setEnabled(initial?.enabled ?? true);
		setReuseSession(initial?.reuseSession === true);
		setWorktree(initial?.worktree === true);
		setEventKind(initial?.event?.kind ?? "none");
		setEventPath(initial?.event?.kind === "file-change" ? (initial.event.path ?? "") : "");
		setEventCommand(initial?.event?.kind === "command-failed" ? initial.event.command : "");
		setError(undefined);
		setIsSubmitting(false);
	}, [initial, open, loadAgents, loadProjects]);

	const patchSchedule = (next: Partial<ScheduleDraft>): void => {
		setSchedule((current) => ({ ...current, ...next }));
		setError(undefined);
	};

	const handlePickPath = async (): Promise<void> => {
		if (pickFolder === undefined || isPicking) {
			return;
		}
		setIsPicking(true);
		setError(undefined);
		try {
			const picked = await pickFolder();
			if (picked !== undefined) {
				setCwd(picked);
			}
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : String(failure));
		} finally {
			setIsPicking(false);
		}
	};

	const usesDirectoryPicker = loadProjects !== undefined || pickFolder !== undefined;
	const agentOptions = [
		...agents.map((agent) => ({
			value: agent.id,
			label: agent.name,
			disabled: !agent.enabled || !agent.available,
		})),
		...(agents.some((agent) => agent.id === agentId)
			? []
			: [{ value: agentId, label: agentId, disabled: false }]),
	];
	const usableModels = models?.filter(
		(model) => providerAuth === undefined || providerAuth[model.provider] !== false,
	);
	const modelOptions = [
		{ value: "", label: t("settings.automationsPage.modelDefault") },
		...(usableModels ?? []).map((model) => ({
			value: `${model.provider}/${model.id}`,
			label: `${model.name} (${model.provider})`,
		})),
		...(modelKey.length > 0 &&
		!(usableModels ?? []).some((model) => `${model.provider}/${model.id}` === modelKey)
			? [{ value: modelKey, label: modelKey }]
			: []),
	];

	const buildEvent = (): AutomationEventTrigger | undefined => {
		if (eventKind === "git-commit") {
			return { kind: "git-commit" };
		}
		if (eventKind === "file-change") {
			const path = eventPath.trim();
			return path.length === 0 ? { kind: "file-change" } : { kind: "file-change", path };
		}
		if (eventKind === "command-failed") {
			return { kind: "command-failed", command: eventCommand.trim() };
		}
		return undefined;
	};

	const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
		event.preventDefault();
		if (isSubmitting) {
			return;
		}
		if (name.trim().length === 0 || prompt.trim().length === 0 || cwd.trim().length === 0) {
			setError(t("settings.automationsPage.required"));
			return;
		}
		const validated = validateScheduleDraft(schedule);
		if (!validated.ok) {
			setError(t("settings.automationsPage.invalidSchedule"));
			return;
		}
		const eventTrigger = buildEvent();
		if (eventTrigger?.kind === "command-failed" && eventTrigger.command.length === 0) {
			setError(t("settings.automationsPage.eventCommandRequired"));
			return;
		}
		const [provider, ...rest] = modelKey.split("/");
		const modelId = rest.join("/");
		const draft: AutomationDraft = {
			...(initial === undefined ? {} : { id: initial.id }),
			name: name.trim(),
			prompt,
			rrule: validated.rrule,
			dtstart: initial?.schedule.dtstart ?? Date.now(),
			enabled,
			cwd: cwd.trim(),
			...(precheckCommand.trim().length === 0 ? {} : { precheckCommand: precheckCommand.trim() }),
			...(reuseSession ? { reuseSession: true } : {}),
			...(worktree ? { worktree: true } : {}),
			...(eventTrigger === undefined ? {} : { event: eventTrigger }),
			...(agentId === PI_AGENT_ID ? {} : { agentId }),
			...(agentId !== PI_AGENT_ID
				? {}
				: {
						...(provider !== undefined && provider.length > 0 && modelId.length > 0
							? { model: { provider, id: modelId } }
							: {}),
						...(thinkingLevel === "" ? {} : { thinkingLevel: thinkingLevel as ThinkingLevel }),
					}),
		};
		setIsSubmitting(true);
		setError(undefined);
		try {
			await onSubmit(draft);
			onClose();
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : String(failure));
		} finally {
			setIsSubmitting(false);
		}
	};

	const title =
		initial === undefined
			? t("settings.automationsPage.newAutomation")
			: t("settings.automationsPage.editAutomation");
	const showTime = schedule.mode !== "hourly" && schedule.mode !== "custom";

	if (!modalMounted) {
		return null;
	}

	return (
		<Modal open={open} onClose={onClose} label={title} className="dialog is-provider is-automation">
			<div className="prov-head">
				<h3 className="dialog-title">{title}</h3>
				<IconButton size="sm" aria-label={t("common.close")} onClick={onClose}>
					<X size={ICON_SIZE.lg} />
				</IconButton>
			</div>

			<form className="auto-form" onSubmit={(event) => void handleSubmit(event)}>
				<div className="auto-form-body">
					<div className="auto-form-left">
						<label className="set-field">
							<span className="set-label">{t("settings.automationsPage.name")}</span>
							<Input
								size="md"
								value={name}
								disabled={isSubmitting}
								placeholder={t("settings.automationsPage.namePlaceholder")}
								onChange={(event) => {
									setName(event.target.value);
									setError(undefined);
								}}
							/>
						</label>

						<label className="set-field">
							<span className="set-label">{t("settings.automationsPage.prompt")}</span>
							<textarea
								className="ui-input automation-prompt"
								value={prompt}
								disabled={isSubmitting}
								placeholder={t("settings.automationsPage.promptPlaceholder")}
								onChange={(event) => {
									setPrompt(event.target.value);
									setError(undefined);
								}}
							/>
						</label>
					</div>

					<div className="auto-form-right">
						<div className="prov-pair">
							<div className="set-field">
								<span className="set-label">{t("settings.automationsPage.schedule")}</span>
								<Select
									value={schedule.mode}
									options={SCHEDULE_MODES.map((item) => ({ value: item.value, label: t(item.labelKey) }))}
									ariaLabel={t("settings.automationsPage.schedule")}
									onChange={(value) => patchSchedule({ mode: value as ScheduleMode })}
								/>
							</div>
							{showTime ? (
								<label className="set-field">
									<span className="set-label">{t("settings.automationsPage.hour")}</span>
									<Input
										size="md"
										type="number"
										min={0}
										max={23}
										value={schedule.hour}
										onChange={(event) => patchSchedule({ hour: Number(event.target.value) })}
									/>
								</label>
							) : null}
							{schedule.mode !== "custom" ? (
								<label className="set-field">
									<span className="set-label">{t("settings.automationsPage.minute")}</span>
									<Input
										size="md"
										type="number"
										min={0}
										max={59}
										value={schedule.minute}
										onChange={(event) => patchSchedule({ minute: Number(event.target.value) })}
									/>
								</label>
							) : null}
							{schedule.mode === "weekly" ? (
								<div className="set-field">
									<span className="set-label">{t("settings.automationsPage.dayOfWeek")}</span>
									<Select
										value={String(schedule.dayOfWeek)}
										options={WEEKDAY_OPTIONS.map((item) => ({
											value: String(item.value),
											label: t(item.labelKey),
										}))}
										ariaLabel={t("settings.automationsPage.dayOfWeek")}
										onChange={(value) => patchSchedule({ dayOfWeek: Number(value) })}
									/>
								</div>
							) : null}
						</div>

						{schedule.mode === "custom" ? (
							<label className="set-field">
								<span className="set-label">{t("settings.automationsPage.customExpression")}</span>
								<Input
									size="md"
									className="mono"
									value={schedule.custom}
									disabled={isSubmitting}
									placeholder={t("settings.automationsPage.customPlaceholder")}
									onChange={(event) => patchSchedule({ custom: event.target.value })}
								/>
							</label>
						) : null}

						<div className="set-field">
							<span className="set-label">{t("settings.automationsPage.directory")}</span>
							{usesDirectoryPicker ? (
								<div className="automation-dir-row">
									<AutomationDirectoryPicker
										value={cwd}
										projects={projects}
										disabled={isSubmitting || isPicking}
										onChange={(path) => {
											setCwd(path);
											setError(undefined);
										}}
										{...(pickFolder === undefined ? {} : { pickFolder })}
										{...(addProject === undefined ? {} : { addProject })}
										onProjectsChanged={refreshProjects}
									/>
									{pickFolder === undefined ? null : (
										<Button
											variant="secondary"
											size="md"
											type="button"
											disabled={isSubmitting || isPicking}
											onClick={() => void handlePickPath()}
										>
											{t("settings.automationsPage.pickPath")}
										</Button>
									)}
								</div>
							) : (
								<Input
									size="md"
									className="mono"
									value={cwd}
									disabled={isSubmitting}
									placeholder={t("settings.automationsPage.directoryPlaceholder")}
									onChange={(event) => {
										setCwd(event.target.value);
										setError(undefined);
									}}
								/>
							)}
						</div>

						<label className="set-field">
							<span className="set-label">{t("settings.automationsPage.precheck")}</span>
							<Input
								size="md"
								className="mono"
								value={precheckCommand}
								disabled={isSubmitting}
								placeholder={t("settings.automationsPage.precheckPlaceholder")}
								onChange={(event) => {
									setPrecheckCommand(event.target.value);
									setError(undefined);
								}}
							/>
						</label>

						<div className="set-field">
							<span className="set-label">{t("settings.automationsPage.agent")}</span>
							<Select
								value={agentId}
								options={agentOptions}
								ariaLabel={t("settings.automationsPage.agent")}
								disabled={isSubmitting}
								onChange={(value) => {
									setAgentId(value);
									setError(undefined);
								}}
							/>
						</div>

						{agentId === PI_AGENT_ID ? (
							<div className="prov-pair">
								{models !== undefined ? (
									<div className="set-field">
										<span className="set-label">{t("settings.automationsPage.model")}</span>
										<Select
											value={modelKey}
											options={modelOptions}
											ariaLabel={t("settings.automationsPage.model")}
											onChange={setModelKey}
										/>
									</div>
								) : null}
								<div className="set-field">
									<span className="set-label">{t("settings.automationsPage.thinkingLevel")}</span>
									<Select
										value={thinkingLevel}
										options={[
											{ value: "", label: t("settings.automationsPage.thinkingDefault") },
											...THINKING_LEVELS.map((level) => ({ value: level, label: level })),
										]}
										ariaLabel={t("settings.automationsPage.thinkingLevel")}
										onChange={setThinkingLevel}
									/>
								</div>
							</div>
						) : null}

						<div className="prov-pair">
							<div className="set-field">
								<span className="set-label">{t("settings.automationsPage.eventTrigger")}</span>
								<Select
									value={eventKind}
									options={[
										{ value: "none", label: t("settings.automationsPage.eventNone") },
										{ value: "git-commit", label: t("settings.automationsPage.eventGitCommit") },
										{ value: "file-change", label: t("settings.automationsPage.eventFileChange") },
										{ value: "command-failed", label: t("settings.automationsPage.eventCommandFailed") },
									]}
									ariaLabel={t("settings.automationsPage.eventTrigger")}
									onChange={(value) => {
										setEventKind(value as "none" | AutomationEventTrigger["kind"]);
										setError(undefined);
									}}
								/>
							</div>
							{eventKind === "file-change" ? (
								<label className="set-field">
									<span className="set-label">{t("settings.automationsPage.eventPath")}</span>
									<Input
										size="md"
										className="mono"
										value={eventPath}
										disabled={isSubmitting}
										placeholder={t("settings.automationsPage.eventPathPlaceholder")}
										onChange={(change) => setEventPath(change.target.value)}
									/>
								</label>
							) : null}
						</div>

						{eventKind === "command-failed" ? (
							<label className="set-field">
								<span className="set-label">{t("settings.automationsPage.eventCommand")}</span>
								<Input
									size="md"
									className="mono"
									value={eventCommand}
									disabled={isSubmitting}
									onChange={(change) => {
										setEventCommand(change.target.value);
										setError(undefined);
									}}
								/>
							</label>
						) : null}

						<label className="set-item">
							<span className="set-item-text">
								<span className="set-item-title">{t("settings.automationsPage.enabled")}</span>
							</span>
							<input
								type="checkbox"
								role="switch"
								aria-checked={enabled}
								className="set-switch"
								checked={enabled}
								aria-label={t("settings.automationsPage.enabled")}
								onChange={(event) => setEnabled(event.target.checked)}
							/>
						</label>

						<label className="set-item">
							<span className="set-item-text">
								<span className="set-item-title">{t("settings.automationsPage.reuseSession")}</span>
							</span>
							<input
								type="checkbox"
								role="switch"
								aria-checked={reuseSession}
								className="set-switch"
								checked={reuseSession}
								aria-label={t("settings.automationsPage.reuseSession")}
								onChange={(event) => setReuseSession(event.target.checked)}
							/>
						</label>

						<label className="set-item">
							<span className="set-item-text">
								<span className="set-item-title">{t("settings.automationsPage.worktree")}</span>
							</span>
							<input
								type="checkbox"
								role="switch"
								aria-checked={worktree}
								className="set-switch"
								checked={worktree}
								aria-label={t("settings.automationsPage.worktree")}
								onChange={(event) => setWorktree(event.target.checked)}
							/>
						</label>
					</div>
				</div>

				<div className="auto-form-foot">
					{error === undefined ? null : (
						<div className="set-note is-error">
							<span>{error}</span>
						</div>
					)}
					<div className="prov-foot-actions">
						<Button variant="secondary" size="md" disabled={isSubmitting} onClick={onClose}>
							{t("settings.automationsPage.cancel")}
						</Button>
						<Button variant="primary" size="md" type="submit" disabled={isSubmitting}>
							{isSubmitting ? t("settings.automationsPage.saving") : t("settings.automationsPage.save")}
						</Button>
					</div>
				</div>
			</form>
		</Modal>
	);
}
