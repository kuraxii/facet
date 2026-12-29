/**
 * 自动化日程选择器：单行触发器（频率下拉 + 内联 24 小时制时间输入与增删图标按钮），
 * 仅在「每周」时展开星期胶囊、「自定义 cron」时展开表达式拆解面板。
 */

import { parseScheduleExpression, type ScheduleTime } from "@facet/protocol";
import { Plus, X } from "@facet/ui-primitives/icons";
import type { ReactNode } from "react";
import { IconButton } from "../common/IconButton.tsx";
import { Segmented } from "../common/Segmented.tsx";
import { Select } from "../common/select.tsx";
import { Textarea } from "../common/Textarea.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import {
	cronExpressionForDraft,
	cronFieldValues,
	draftTimesOf,
	type ScheduleDraft,
	type ScheduleMode,
} from "./automation-schedule.ts";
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

/** 星期胶囊的展示顺序：周日到周六，值为 0-6（0 为周日）。 */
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

/** 自定义 cron 面板：输入框与五段拆解。 */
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
	const isInvalid = trimmed.length > 0 && !parseScheduleExpression(trimmed).ok;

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
					aria-invalid={isInvalid}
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

	const selectMode = (value: string): void => {
		const mode = value as ScheduleMode;
		if (mode === "custom") {
			const custom = draft.custom.trim().length > 0 ? draft.custom : cronExpressionForDraft(draft);
			patch({ mode, custom });
			return;
		}
		patch({ mode });
	};

	const isMultiTime = draft.mode === "daily" || draft.mode === "weekdays" || draft.mode === "weekly";

	return (
		<div className="auto-schedule-block">
			<div className="auto-trigger-row">
				<span className="set-label">{t("settings.automationsPage.schedule")}</span>
				<div className="auto-trigger-controls">
					<div className="auto-trigger-mode">
						<Select
							value={draft.mode}
							options={SCHEDULE_MODES.map((item) => ({ value: item.value, label: t(item.labelKey) }))}
							ariaLabel={t("settings.automationsPage.schedule")}
							disabled={disabled}
							onChange={selectMode}
						/>
					</div>

					{draft.mode === "hourly" ? (
						<AutomationTimeField
							hour={draft.hour}
							minute={draft.minute}
							mode="minute"
							disabled={disabled}
							onChange={(hour, minute) => patch({ hour, minute })}
						/>
					) : null}

					{isMultiTime ? (
						<div className="auto-trigger-times">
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
							<IconButton
								size="sm"
								disabled={disabled}
								aria-label={t("settings.automationsPage.addTime")}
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
							</IconButton>
						</div>
					) : null}
				</div>
			</div>

			{draft.mode === "weekly" ? (
				<div className="set-field">
					<Segmented
						value={String(draft.dayOfWeek)}
						options={WEEKDAY_OPTIONS.map((item) => ({ value: String(item.value), label: t(item.labelKey) }))}
						ariaLabel={t("settings.automationsPage.day")}
						variant="pill"
						disabled={disabled}
						className="auto-weekdays"
						itemClassName="auto-weekday-btn"
						activeItemClassName="is-active"
						onChange={(nextDay) => patch({ dayOfWeek: Number(nextDay) })}
					/>
				</div>
			) : null}

			{draft.mode === "custom" ? (
				<CustomCronPanel draft={draft} disabled={disabled} onChange={onChange} />
			) : null}
		</div>
	);
}
