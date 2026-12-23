/**
 * 自动化日程选择器：顶部用五段切换条选频率（每小时 / 每天 / 工作日 / 每周 / 自定义 cron），
 * 下方按当前模式展开星期胶囊、24 小时制时间与预设，或自定义 cron 拆解面板。
 */

import { parseScheduleExpression, type ScheduleTime } from "@facet/protocol";
import { CircleAlert, CircleCheck, Plus, X } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../common/Button.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { Textarea } from "../common/Textarea.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import {
	cronExpressionForDraft,
	cronFieldValues,
	describeCronStatus,
	draftTimesOf,
	formatLooseTime,
	type ScheduleDraft,
	type ScheduleMode,
	scheduleLabel,
} from "./automation-schedule.ts";
import { pad2 } from "./automation-time.ts";
import { AutomationTimeField } from "./automation-time-field.tsx";

/** 日程档位的下拉顺序。 */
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

/** 星期下拉的展示顺序：周日到周六，值为 0-6（0 为周日），与 Orca 一致。 */
const WEEKDAY_OPTIONS: readonly {
	value: number;
	labelKey:
		| "settings.automationsPage.weekdaySun"
		| "settings.automationsPage.weekdayMon"
		| "settings.automationsPage.weekdayTue"
		| "settings.automationsPage.weekdayWed"
		| "settings.automationsPage.weekdayThu"
		| "settings.automationsPage.weekdayFri"
		| "settings.automationsPage.weekdaySat";
}[] = [
	{ value: 0, labelKey: "settings.automationsPage.weekdaySun" },
	{ value: 1, labelKey: "settings.automationsPage.weekdayMon" },
	{ value: 2, labelKey: "settings.automationsPage.weekdayTue" },
	{ value: 3, labelKey: "settings.automationsPage.weekdayWed" },
	{ value: 4, labelKey: "settings.automationsPage.weekdayThu" },
	{ value: 5, labelKey: "settings.automationsPage.weekdayFri" },
	{ value: 6, labelKey: "settings.automationsPage.weekdaySat" },
];

/** 自定义 cron 面板：输入框、五段拆解与状态行。 */
function CustomCronPanel({
	draft,
	disabled,
	onChange,
}: {
	draft: ScheduleDraft;
	disabled: boolean;
	onChange: (next: ScheduleDraft) => void;
}): ReactNode {
	const { t } = useI18n();
	const trimmed = draft.custom.trim();
	const isMultiLine = trimmed.includes("\n");
	const values = cronFieldValues(draft.custom);
	const status = ((): { kind: "empty" | "invalid" | "valid"; label: string } => {
		if (trimmed.length === 0) {
			return { kind: "empty", label: t("settings.automationsPage.cronEmpty") };
		}
		const parsed = parseScheduleExpression(trimmed);
		if (!parsed.ok) {
			return { kind: "invalid", label: t("settings.automationsPage.cronInvalid") };
		}
		if (parsed.rrule.includes("\n")) {
			const label = scheduleLabel(parsed.rrule, t);
			return {
				kind: "valid",
				label: label === parsed.rrule ? t("settings.automationsPage.cronValidCustom") : label,
			};
		}
		const descriptor = describeCronStatus(parsed.rrule);
		if (descriptor.kind === "hourly") {
			return {
				kind: "valid",
				label: t("settings.automationsPage.cronStatusHourly", { minute: pad2(descriptor.minute) }),
			};
		}
		if (descriptor.kind === "daily") {
			const time = formatLooseTime(descriptor.hour, descriptor.minute);
			return { kind: "valid", label: t("settings.automationsPage.cronStatusDaily", { time }) };
		}
		if (descriptor.kind === "weekdays") {
			const time = formatLooseTime(descriptor.hour, descriptor.minute);
			return { kind: "valid", label: t("settings.automationsPage.cronStatusWeekdays", { time }) };
		}
		if (descriptor.kind === "weekly") {
			const time = formatLooseTime(descriptor.hour, descriptor.minute);
			const weekday = WEEKDAY_OPTIONS.find((item) => item.value === descriptor.dayOfWeek);
			const day = t(weekday?.labelKey ?? "settings.automationsPage.weekdayMon");
			return {
				kind: "valid",
				label: t("settings.automationsPage.cronStatusWeekly", { day, time }),
			};
		}
		return { kind: "valid", label: t("settings.automationsPage.cronValidCustom") };
	})();
	const fieldLabels = [
		t("settings.automationsPage.minute"),
		t("settings.automationsPage.hour"),
		t("settings.automationsPage.cronDay"),
		t("settings.automationsPage.month"),
		t("settings.automationsPage.weekday"),
	];

	return (
		<div className="auto-cron-panel">
			<label className="auto-cron-field-wrap">
				<span className="set-label">{t("settings.automationsPage.cronLabel")}</span>
				<Textarea
					rows={isMultiLine ? Math.min(4, trimmed.split("\n").length + 1) : 2}
					className="mono"
					value={draft.custom}
					disabled={disabled}
					placeholder={t("settings.automationsPage.customPlaceholder")}
					aria-label={t("settings.automationsPage.cronLabel")}
					aria-invalid={status.kind === "invalid"}
					aria-describedby="automation-cron-status"
					onChange={(event) => onChange({ ...draft, custom: event.target.value })}
				/>
			</label>
			{isMultiLine ? null : (
				<div className="auto-cron-fields">
					{fieldLabels.map((label, index) => (
						<div key={label} className="auto-cron-field">
							<span className="auto-cron-field-label">{label}</span>
							<span className="auto-cron-field-value">{values[index] ?? "..."}</span>
						</div>
					))}
				</div>
			)}
			<div
				id="automation-cron-status"
				role={status.kind === "invalid" ? "alert" : undefined}
				className={status.kind === "invalid" ? "auto-cron-status is-error" : "auto-cron-status"}
			>
				{status.kind === "invalid" ? (
					<CircleAlert size={ICON_SIZE.sm} aria-hidden="true" />
				) : (
					<CircleCheck size={ICON_SIZE.sm} aria-hidden="true" />
				)}
				<span className="ell">{status.label}</span>
			</div>
		</div>
	);
}

/** 日程选择器参数。 */
export interface AutomationSchedulePickerProps {
	/** 当前日程草稿 */
	draft: ScheduleDraft;
	/** 提交中禁用输入 */
	disabled?: boolean;
	/** 修改草稿 */
	onChange: (next: ScheduleDraft) => void;
}

export function AutomationSchedulePicker({
	draft,
	disabled = false,
	onChange,
}: AutomationSchedulePickerProps): ReactNode {
	const { t } = useI18n();
	const patch = (next: Partial<ScheduleDraft>): void => {
		onChange({ ...draft, ...next });
	};

	const selectMode = (mode: ScheduleMode): void => {
		if (mode === "custom") {
			const custom = draft.custom.trim().length > 0 ? draft.custom : cronExpressionForDraft(draft);
			patch({ mode, custom });
			return;
		}
		patch({ mode });
	};

	return (
		<div className="auto-schedule-block">
			<div className="set-field">
				<span className="set-label">{t("settings.automationsPage.schedule")}</span>
				<div className="auto-seg" role="radiogroup" aria-label={t("settings.automationsPage.schedule")}>
					{SCHEDULE_MODES.map((item) => {
						const active = draft.mode === item.value;
						return (
							// biome-ignore lint/a11y/useSemanticElements: 分段控件用按钮实现单选切换
							<button
								key={item.value}
								type="button"
								role="radio"
								aria-checked={active}
								disabled={disabled}
								className={active ? "auto-seg-btn is-active" : "auto-seg-btn"}
								onClick={() => selectMode(item.value)}
							>
								{t(item.labelKey)}
							</button>
						);
					})}
				</div>
			</div>

			{draft.mode === "custom" ? (
				<CustomCronPanel draft={draft} disabled={disabled} onChange={onChange} />
			) : null}

			{draft.mode === "hourly" ? (
				<div className="set-field">
					<span className="set-label">{t("settings.automationsPage.minute")}</span>
					<AutomationTimeField
						hour={draft.hour}
						minute={draft.minute}
						mode="minute"
						disabled={disabled}
						onChange={(hour, minute) => patch({ hour, minute })}
					/>
				</div>
			) : null}

			{draft.mode === "weekly" ? (
				<div className="set-field">
					<span className="set-label">{t("settings.automationsPage.day")}</span>
					<div className="auto-weekdays" role="radiogroup" aria-label={t("settings.automationsPage.day")}>
						{WEEKDAY_OPTIONS.map((item) => {
							const active = draft.dayOfWeek === item.value;
							return (
								// biome-ignore lint/a11y/useSemanticElements: 星期胶囊用按钮实现单选切换
								<button
									key={item.value}
									type="button"
									role="radio"
									aria-checked={active}
									disabled={disabled}
									className={active ? "auto-weekday-btn is-active" : "auto-weekday-btn"}
									onClick={() => patch({ dayOfWeek: item.value })}
								>
									{t(item.labelKey)}
								</button>
							);
						})}
					</div>
				</div>
			) : null}

			{draft.mode === "daily" || draft.mode === "weekdays" || draft.mode === "weekly" ? (
				<div className="set-field">
					<div className="auto-time-head">
						<span className="set-label">{t("settings.automationsPage.time")}</span>
						<Button
							size="sm"
							variant="ghost"
							disabled={disabled}
							onClick={() => {
								const list = draftTimesOf(draft);
								const last = list[list.length - 1] ?? { hour: 9, minute: 0 };
								const nextTime: ScheduleTime = { hour: (last.hour + 1) % 24, minute: last.minute };
								const nextTimes = [...list, nextTime];
								const first = nextTimes[0] ?? nextTime;
								patch({ hour: first.hour, minute: first.minute, times: nextTimes });
							}}
						>
							<Plus size={ICON_SIZE.sm} aria-hidden="true" />
							{t("settings.automationsPage.addTime")}
						</Button>
					</div>
					<div className="auto-time-list">
						{draftTimesOf(draft).map((item, index, list) => (
							<div
								key={`${String(index)}-${String(item.hour)}-${String(item.minute)}`}
								className="auto-time-item"
							>
								<AutomationTimeField
									hour={item.hour}
									minute={item.minute}
									mode="time"
									disabled={disabled}
									onChange={(hour, minute) => {
										const nextTimes = list.map((cur, idx) => (idx === index ? { hour, minute } : cur));
										const first = nextTimes[0] ?? { hour, minute };
										patch({ hour: first.hour, minute: first.minute, times: nextTimes });
									}}
								/>
								{list.length > 1 ? (
									<IconButton
										size="sm"
										disabled={disabled}
										aria-label={t("settings.automationsPage.removeTime")}
										onClick={() => {
											const nextTimes = list.filter((_, idx) => idx !== index);
											const first = nextTimes[0] ?? { hour: 9, minute: 0 };
											patch({ hour: first.hour, minute: first.minute, times: nextTimes });
										}}
									>
										<X size={ICON_SIZE.sm} aria-hidden="true" />
									</IconButton>
								) : null}
							</div>
						))}
					</div>
				</div>
			) : null}
		</div>
	);
}
