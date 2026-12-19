/**
 * 自动化时间字段的纯逻辑：12 小时制与 24 小时制互转、数字输入的提交与步进。
 *
 * 不依赖 React 或 DOM；组件只做焦点与渲染，判定口径都在这里。
 */

/** 一次输入里可能出现的时钟各段。 */
export interface ClockParts {
	/** 12 小时制的小时（1..12） */
	hour12: number;
	/** 分钟（0..59） */
	minute: number;
	/** 上午或下午 */
	period: "AM" | "PM";
}

/** 把 24 小时制拆成 12 小时制各段。 */
export function clockPartsOf(hour: number, minute: number): ClockParts {
	const normalizedHour = Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : 9;
	const normalizedMinute = Number.isInteger(minute) && minute >= 0 && minute <= 59 ? minute : 0;
	return {
		hour12: normalizedHour % 12 === 0 ? 12 : normalizedHour % 12,
		minute: normalizedMinute,
		period: normalizedHour >= 12 ? "PM" : "AM",
	};
}

/** 把 12 小时制各段合回 24 小时制的小时（0..23）。 */
export function hour24Of(parts: ClockParts): number {
	if (parts.period === "AM") {
		return parts.hour12 === 12 ? 0 : parts.hour12;
	}
	return parts.hour12 === 12 ? 12 : parts.hour12 + 12;
}

/** 两位补零。 */
export function pad2(value: number): string {
	return String(value).padStart(2, "0");
}

/** 把数字夹到 [min, max] 的整数；非有限数取 min。 */
export function clampInt(value: number, min: number, max: number): number {
	if (!Number.isFinite(value)) {
		return min;
	}
	return Math.min(max, Math.max(min, Math.trunc(value)));
}

/** 提交输入文本时的取值：空串取 min，非数字保持原值，其余夹到范围内。 */
export function resolveDigitCommit(raw: string, value: number, min: number, max: number): number {
	const trimmed = raw.trim();
	if (trimmed === "") {
		return min;
	}
	const parsed = Number(trimmed);
	if (!Number.isFinite(parsed)) {
		return value;
	}
	return clampInt(parsed, min, max);
}

/** 上下方向键步进：优先按正在输入的文本算，到边界回绕。 */
export function resolveDigitStep(
	raw: string,
	value: number,
	min: number,
	max: number,
	delta: 1 | -1,
): number {
	const trimmed = raw.trim();
	const parsed = trimmed === "" ? Number.NaN : Number(trimmed);
	const base = Number.isFinite(parsed) ? clampInt(parsed, min, max) : value;
	if (delta === 1) {
		return base >= max ? min : base + 1;
	}
	return base <= min ? max : base - 1;
}
