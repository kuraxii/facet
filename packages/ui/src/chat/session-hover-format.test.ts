import { describe, expect, it } from "vitest";
import { formatSessionUpdatedAt } from "./session-hover-format.ts";

describe("formatSessionUpdatedAt", () => {
	const now = new Date(2026, 11, 28, 16, 0, 0).getTime();

	it("无效时间戳返回空串", () => {
		expect(formatSessionUpdatedAt(0, "zh-CN", now)).toBe("");
		expect(formatSessionUpdatedAt(-100, "en", now)).toBe("");
		expect(formatSessionUpdatedAt(Number.NaN, "en", now)).toBe("");
		expect(formatSessionUpdatedAt(Number.POSITIVE_INFINITY, "zh-CN", now)).toBe("");
	});

	it("同年省略年份并保留月日与时分", () => {
		const ts = new Date(2026, 11, 25, 14, 15, 0).getTime();
		const zh = formatSessionUpdatedAt(ts, "zh-CN", now);
		const en = formatSessionUpdatedAt(ts, "en", now);
		expect(zh).not.toContain("2026");
		expect(zh).toContain("12");
		expect(zh).toContain("25");
		expect(zh).toContain("14:15");
		expect(en).not.toContain("2026");
		expect(en).toContain("25");
		expect(en).toContain("14:15");
	});

	it("跨年补全年份", () => {
		const ts = new Date(2025, 0, 5, 9, 5, 0).getTime();
		const zh = formatSessionUpdatedAt(ts, "zh-CN", now);
		const en = formatSessionUpdatedAt(ts, "en", now);
		expect(zh).toContain("2025");
		expect(zh).toContain("09:05");
		expect(en).toContain("2025");
		expect(en).toContain("09:05");
	});
});
