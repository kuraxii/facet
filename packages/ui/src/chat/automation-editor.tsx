/**
 * 自动化任务的新建 / 编辑弹窗。
 *
 * 布局对齐简洁的上下分区：名称 → 宽敞指令输入（右下角内联模型选择）→ 单行日程触发器
 * → 直接可选的工作目录（支持留空「无」，运行时落入主机 `scratchDir`）→ 默认折叠的高级选项。
 */
import {
	type AgentAvailability,
	type AutomationDefinition,
	type AutomationDraft,
	type AutomationEventTrigger,
	type ModelInfo,
	PI_AGENT_ID,
	type ThinkingLevel,
} from "@facet/protocol";
import { Folder, X } from "@facet/ui-primitives/icons";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { Button } from "../common/Button.tsx";
import { Disclosure } from "../common/Disclosure.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { Input } from "../common/Input.tsx";
import { Switch } from "../common/Switch.tsx";
import { ScrollArea } from "../common/scroll-area.tsx";
import { Select } from "../common/select.tsx";
import { Textarea } from "../common/Textarea.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { Modal, useModalPresence } from "../modal.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { ChevronIcon } from "../transcript/chevron.tsx";
import { pathTail } from "./automation-detail-view.tsx";
import {
	DEFAULT_SCHEDULE_DRAFT,
	type ScheduleDraft,
	scheduleDraftExpression,
	scheduleDraftFrom,
	validateScheduleDraft,
} from "./automation-schedule.ts";
import { AutomationSchedulePicker } from "./automation-schedule-picker.tsx";
import { THINKING_LEVELS } from "./provider-thinking-levels.ts";
import { StatusNote } from "./settings-layout.tsx";

/** 没有 Agent 清单数据源时的兜底：只有内置 Pi。 */
const DEFAULT_AGENTS: readonly AgentAvailability[] = [
	{ id: PI_AGENT_ID, kind: "pi", name: "Pi", available: true, enabled: true, builtIn: true },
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
	/** 弹出本机目录选择；缺省时退化为手填可选路径输入 */
	pickFolder?: () => Promise<string | undefined>;
	/** 关闭弹窗 */
	onClose: () => void;
	/** 提交草稿；失败时抛错，由弹窗就地展示 */
	onSubmit: (draft: AutomationDraft) => Promise<void>;
}

function modelKeyOf(definition: AutomationDefinition | undefined): string {
	return definition?.model === undefined ? "" : `${definition.model.provider}/${definition.model.id}`;
}

/** 已有任务如果动过任一高级项，打开编辑弹窗时默认展开，避免隐藏生效中的配置。 */
function hasAdvancedConfig(definition: AutomationDefinition | undefined): boolean {
	if (definition === undefined) {
		return false;
	}
	return (
		(definition.agentId !== undefined && definition.agentId !== PI_AGENT_ID) ||
		definition.model !== undefined ||
		definition.thinkingLevel !== undefined ||
		(definition.precheckCommand !== undefined && definition.precheckCommand.trim().length > 0) ||
		definition.reuseSession === true ||
		definition.worktree === true ||
		definition.event !== undefined ||
		definition.enabled === false
	);
}

export function AutomationEditor({
	open,
	initial,
	models,
	providerAuth,
	loadAgents,
	pickFolder,
	onClose,
	onSubmit,
}: AutomationEditorProps): ReactNode {
	const { t } = useI18n();
	const modalMounted = useModalPresence(open);
	const [name, setName] = useState("");
	const [prompt, setPrompt] = useState("");
	const [cwd, setCwd] = useState("");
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
	const [advancedOpen, setAdvancedOpen] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [isPicking, setIsPicking] = useState(false);

	useEffect(() => {
		if (!open) {
			return;
		}
		setAgents(DEFAULT_AGENTS);
		void loadAgents?.()
			.then((loaded) => {
				if (loaded.length > 0) {
					setAgents(loaded);
				}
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
		setAdvancedOpen(hasAdvancedConfig(initial));
		setError(undefined);
		setIsSubmitting(false);
	}, [initial, open, loadAgents]);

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

	const trimmedCwd = cwd.trim();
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
		if (name.trim().length === 0 || prompt.trim().length === 0) {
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
			cwd: trimmedCwd,
			...(precheckCommand.trim().length === 0 ? {} : { precheckCommand: precheckCommand.trim() }),
			...(reuseSession ? { reuseSession: true } : {}),
			...(worktree && trimmedCwd.length > 0 ? { worktree: true } : {}),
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
				<ScrollArea className="auto-form-body">
					<div className="auto-form-inner">
						<div className="auto-form-section">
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
								<Textarea
									rows={6}
									className="automation-prompt"
									value={prompt}
									disabled={isSubmitting}
									placeholder={t("settings.automationsPage.promptPlaceholder")}
									onChange={(event) => {
										setPrompt(event.target.value);
										setError(undefined);
									}}
								/>
							</label>

							<AutomationSchedulePicker
								draft={schedule}
								disabled={isSubmitting}
								onChange={(next) => {
									setSchedule(next);
									setError(undefined);
								}}
							/>

							<div className="auto-folder-row">
								<span className="set-label">{t("settings.automationsPage.directory")}</span>
								<div className="auto-folder-ctrl">
									{pickFolder === undefined ? (
										<Input
											size="sm"
											className="mono auto-folder-input"
											value={cwd}
											disabled={isSubmitting}
											aria-label={t("settings.automationsPage.directory")}
											placeholder={t("settings.automationsPage.noDirectory")}
											onChange={(event) => {
												setCwd(event.target.value);
												setError(undefined);
											}}
										/>
									) : (
										<Button
											variant="soft"
											size="sm"
											disabled={isSubmitting || isPicking}
											title={trimmedCwd.length > 0 ? trimmedCwd : undefined}
											onClick={() => void handlePickPath()}
										>
											<Folder size={ICON_SIZE.sm} aria-hidden="true" />
											<span className="ell">
												{trimmedCwd.length > 0
													? pathTail(trimmedCwd)
													: t("settings.automationsPage.noDirectory")}
											</span>
										</Button>
									)}
									{trimmedCwd.length > 0 ? (
										<IconButton
											size="sm"
											disabled={isSubmitting}
											aria-label={t("settings.automationsPage.clearDirectory")}
											onClick={() => {
												setCwd("");
												setWorktree(false);
												setError(undefined);
											}}
										>
											<X size={ICON_SIZE.sm} aria-hidden="true" />
										</IconButton>
									) : null}
								</div>
							</div>
						</div>

						<div className="auto-advanced">
							<Disclosure
								open={advancedOpen}
								indicator={false}
								className="auto-advanced-toggle"
								onClick={() => setAdvancedOpen((isOpen) => !isOpen)}
							>
								<ChevronIcon isOpen={advancedOpen} />
								<span>{t("settings.automationsPage.advanced")}</span>
							</Disclosure>

							{advancedOpen ? (
								<>
									<div className="auto-exec-grid">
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
										{agentId === PI_AGENT_ID && models !== undefined ? (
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
										{agentId === PI_AGENT_ID ? (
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
										) : null}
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

									<div className="prov-pair">
										<div className="set-field">
											<span className="set-label">{t("settings.automationsPage.eventTrigger")}</span>
											<Select
												value={eventKind}
												options={[
													{ value: "none", label: t("settings.automationsPage.eventNone") },
													{ value: "git-commit", label: t("settings.automationsPage.eventGitCommit") },
													{ value: "file-change", label: t("settings.automationsPage.eventFileChange") },
													{
														value: "command-failed",
														label: t("settings.automationsPage.eventCommandFailed"),
													},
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

									<div className="auto-switches">
										<label className="set-item">
											<span className="set-item-text">
												<span className="set-item-title">{t("settings.automationsPage.enabled")}</span>
											</span>
											<Switch
												checked={enabled}
												aria-label={t("settings.automationsPage.enabled")}
												onCheckedChange={setEnabled}
											/>
										</label>

										<label className="set-item">
											<span className="set-item-text">
												<span className="set-item-title">{t("settings.automationsPage.reuseSession")}</span>
											</span>
											<Switch
												checked={reuseSession}
												aria-label={t("settings.automationsPage.reuseSession")}
												onCheckedChange={setReuseSession}
											/>
										</label>

										<label className="set-item">
											<span className="set-item-text">
												<span className="set-item-title">{t("settings.automationsPage.worktree")}</span>
											</span>
											<Switch
												checked={worktree && trimmedCwd.length > 0}
												disabled={trimmedCwd.length === 0}
												aria-label={t("settings.automationsPage.worktree")}
												onCheckedChange={setWorktree}
											/>
										</label>
									</div>
								</>
							) : null}
						</div>
					</div>
				</ScrollArea>

				<div className="auto-form-foot">
					{error === undefined ? null : <StatusNote message={error} />}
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
