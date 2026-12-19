/**
 * 自动化日程里的时间输入框。
 *
 * 与 Orca 的 AutomationTimeField 同形：一个带边框的外壳里放时钟图标、12 小时制的时与分
 * 数字输入、以及可点的 AM/PM；`mode="minute"` 只显示冒号加分（每小时档位用）。
 */
import { Clock } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "../common/Button.tsx";
import { Input } from "../common/Input.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { clockPartsOf, hour24Of, pad2, resolveDigitCommit, resolveDigitStep } from "./automation-time.ts";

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
	const parts = clockPartsOf(hour, minute);

	const patchTime = (patch: Partial<typeof parts>): void => {
		const next = { ...parts, ...patch };
		onChange(hour24Of(next), next.minute);
	};

	return (
		<div className="ui-input auto-time-shell" data-size="md">
			<Clock size={ICON_SIZE.sm} aria-hidden="true" />
			{mode === "time" ? (
				<>
					<TimeDigitInput
						value={parts.hour12}
						min={1}
						max={12}
						pad={false}
						disabled={disabled}
						ariaLabel={t("settings.automationsPage.hour")}
						onCommit={(hour12) => patchTime({ hour12 })}
					/>
					<span className="auto-time-sep" aria-hidden="true">
						:
					</span>
					<TimeDigitInput
						value={parts.minute}
						min={0}
						max={59}
						pad
						disabled={disabled}
						ariaLabel={t("settings.automationsPage.minute")}
						onCommit={(next) => patchTime({ minute: next })}
					/>
					<Button
						variant="ghost"
						size="sm"
						className="auto-time-period"
						disabled={disabled}
						aria-label={`${t("settings.automationsPage.amPm")}: ${parts.period}`}
						aria-pressed={parts.period === "PM"}
						onClick={() => patchTime({ period: parts.period === "AM" ? "PM" : "AM" })}
					>
						{parts.period}
					</Button>
				</>
			) : (
				<>
					<span className="auto-time-sep" aria-hidden="true">
						:
					</span>
					<TimeDigitInput
						value={parts.minute}
						min={0}
						max={59}
						pad
						disabled={disabled}
						ariaLabel={t("settings.automationsPage.minute")}
						onCommit={(next) => patchTime({ minute: next })}
					/>
				</>
			)}
		</div>
	);
}
