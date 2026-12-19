/**
 * 自动化时间字段的纯逻辑用例：12/24 小时互转与数字输入的提交、步进。
 */
import { describe, expect, it } from "vitest";
import { clampInt, clockPartsOf, hour24Of, resolveDigitCommit, resolveDigitStep } from "./automation-time.ts";

describe("自动化时间纯逻辑", () => {
	it("24 小时制与 12 小时制互转，午夜与中午各归 12", () => {
		expect(clockPartsOf(0, 5)).toEqual({ hour12: 12, minute: 5, period: "AM" });
		expect(clockPartsOf(9, 0)).toEqual({ hour12: 9, minute: 0, period: "AM" });
		expect(clockPartsOf(12, 30)).toEqual({ hour12: 12, minute: 30, period: "PM" });
		expect(clockPartsOf(23, 59)).toEqual({ hour12: 11, minute: 59, period: "PM" });

		expect(hour24Of({ hour12: 12, minute: 0, period: "AM" })).toBe(0);
		expect(hour24Of({ hour12: 9, minute: 0, period: "AM" })).toBe(9);
		expect(hour24Of({ hour12: 12, minute: 0, period: "PM" })).toBe(12);
		expect(hour24Of({ hour12: 11, minute: 59, period: "PM" })).toBe(23);
	});

	it("提交输入：空串取最小值，非数字保持原值，其余夹到范围内", () => {
		expect(resolveDigitCommit("", 9, 0, 59)).toBe(0);
		expect(resolveDigitCommit("  ", 9, 1, 12)).toBe(1);
		expect(resolveDigitCommit("abc", 5, 0, 59)).toBe(5);
		expect(resolveDigitCommit("42", 5, 0, 59)).toBe(42);
		expect(resolveDigitCommit("75", 5, 0, 59)).toBe(59);
		expect(clampInt(Number.NaN, 3, 9)).toBe(3);
	});

	it("方向键步进按当前文本算并在边界回绕", () => {
		expect(resolveDigitStep("", 9, 0, 59, 1)).toBe(10);
		expect(resolveDigitStep("", 9, 0, 59, -1)).toBe(8);
		expect(resolveDigitStep("12", 1, 1, 12, 1)).toBe(1);
		expect(resolveDigitStep("1", 5, 1, 12, -1)).toBe(12);
	});
});
