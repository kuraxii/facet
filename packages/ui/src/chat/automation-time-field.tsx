/**
 * 自动化日程里的时间输入框。
 *
 * 使用 24 小时制（HH:mm，两位补零）与 Facet 其它时间展示保持一致；`mode="minute"` 只显示
 * 分钟（每小时档位用）。输入框旁配常用档位胶囊，一键填入时间或分钟。
 */
import { Clock } from "@facet/ui-primitives/icons";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "../common/Button.tsx";
import { Input } from "../common/Input.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { clampInt, pad2, resolveDigitCommit, resolveDigitStep } from "./automation-time.ts";

/** 时间预设胶囊。 */
const TIME_PRESETS: readonly { hour: number; minute: number; label: string }[] = [
	{ hour: 9, minute: 0, label: "09:00" },
	{ hour: 12, minute: 0, label: "12:00" },
	{ hour: 18, minute: 0, label: "18:00" },
	{ hour: 21, minute: 0, label: "21:00" },
];

/** 分钟预设胶囊（每小时档位）。 */
const MINUTE_PRESETS: readonly number[] = [0, 15, 30, 45];

/** 时间输入框参数。 */
export interface AutomationTimeFieldProps {
	/** 24 小时制的小时（0..23） */
	hour: number;
	/** 分钟（0..59） */
	minute: number;
	/** `time` 显示时:分与 AM/PM；`minute` 只显示分钟（每小时档位） */
	mode?: "time" | "minute";
	/** 不可改动 */
	disabled?: boolean;
	/** 提交新的时与分（24 小时制） */
	onChange: (hour: number, minute: number) => void;
}

/** 单个数字位输入：键入两位、失焦、回车提交，上下键步进。 */
function TimeDigitInput({
	value,
	min,
	max,
	pad,
	ariaLabel,
	disabled,
	onCommit,
}: {
	value: number;
	min: number;
	max: number;
	pad: boolean;
	ariaLabel: string;
	disabled: boolean;
	onCommit: (value: number) => void;
}): ReactNode {
	const [text, setText] = useState(pad ? pad2(value) : String(value));
	const [focused, setFocused] = useState(false);
	const lastCommittedRef = useRef(value);

	useEffect(() => {
		lastCommittedRef.current = value;
		if (!focused) {
			setText(pad ? pad2(value) : String(value));
		}
	}, [focused, pad, value]);

	const commit = (raw: string): void => {
		const next = resolveDigitCommit(raw, value, min, max);
		setText(pad ? pad2(next) : String(next));
		if (next === lastCommittedRef.current) {
			return;
		}
		lastCommittedRef.current = next;
		onCommit(next);
	};

	return (
		<Input
			variant="ghost"
			size="sm"
			className="auto-time-digit"
			type="text"
			inputMode="numeric"
			autoComplete="off"
			spellCheck={false}
			value={text}
			disabled={disabled}
			aria-label={ariaLabel}
			onFocus={(event) => {
				setFocused(true);
				event.currentTarget.select();
			}}
			onBlur={() => {
				setFocused(false);
				commit(text);
			}}
			onChange={(event) => {
				const next = event.target.value.replace(/\D/g, "").slice(0, 2);
				setText(next);
				if (next.length === 2) {
					commit(next);
				}
			}}
			onKeyDown={(event) => {
				if (event.key === "ArrowUp" || event.key === "ArrowDown") {
					event.preventDefault();
					const next = resolveDigitStep(text, value, min, max, event.key === "ArrowUp" ? 1 : -1);
					setText(pad ? pad2(next) : String(next));
					if (next !== lastCommittedRef.current) {
						lastCommittedRef.current = next;
						onCommit(next);
					}
					return;
				}
				if (event.key === "Enter") {
					event.currentTarget.blur();
				}
			}}
		/>
	);
}

export function AutomationTimeField({
	hour,
	minute,
	mode = "time",
	disabled = false,
	onChange,
}: AutomationTimeFieldProps): ReactNode {
	const { t } = useI18n();
	const safeHour = clampInt(hour, 0, 23);
	const safeMinute = clampInt(minute, 0, 59);

	return (
		<div className="auto-time-row">
			<div className="auto-time-shell">
				<Clock size={ICON_SIZE.sm} aria-hidden="true" />
				{mode === "time" ? (
					<>
						<TimeDigitInput
							value={safeHour}
							min={0}
							max={23}
							pad
							disabled={disabled}
							ariaLabel={t("settings.automationsPage.hour")}
							onCommit={(nextHour) => onChange(nextHour, safeMinute)}
						/>
						<span className="auto-time-sep" aria-hidden="true">
							:
						</span>
						<TimeDigitInput
							value={safeMinute}
							min={0}
							max={59}
							pad
							disabled={disabled}
							ariaLabel={t("settings.automationsPage.minute")}
							onCommit={(nextMinute) => onChange(safeHour, nextMinute)}
						/>
					</>
				) : (
					<TimeDigitInput
						value={safeMinute}
						min={0}
						max={59}
						pad
						disabled={disabled}
						ariaLabel={t("settings.automationsPage.minute")}
						onCommit={(nextMinute) => onChange(safeHour, nextMinute)}
					/>
				)}
			</div>

			<div className="auto-time-presets">
				{mode === "time"
					? TIME_PRESETS.map((preset) => {
							const active = safeHour === preset.hour && safeMinute === preset.minute;
							return (
								<Button
									key={preset.label}
									variant="ghost"
									size="xs"
									className={active ? "auto-time-preset is-active" : "auto-time-preset"}
									aria-pressed={active}
									disabled={disabled}
									onClick={() => onChange(preset.hour, preset.minute)}
								>
									{preset.label}
								</Button>
							);
						})
					: MINUTE_PRESETS.map((presetMinute) => {
							const active = safeMinute === presetMinute;
							const label = `:${pad2(presetMinute)}`;
							return (
								<Button
									key={label}
									variant="ghost"
									size="xs"
									className={active ? "auto-time-preset is-active" : "auto-time-preset"}
									aria-pressed={active}
									disabled={disabled}
									onClick={() => onChange(safeHour, presetMinute)}
								>
									{label}
								</Button>
							);
						})}
			</div>
		</div>
	);
}
