import { describe, expect, it } from "vitest";
import {
	resolveCompactStatusChips,
	STATUS_LABELS_BUDGET_PX,
	STATUS_LABELS_HYSTERESIS_PX,
} from "./composer-status-layout.ts";

describe("resolveCompactStatusChips", () => {
	const base = {
		leftNaturalWidth: 260,
		baseSendWidth: 80,
		gapsWidth: 16,
	};
	const minFullWidth = base.leftNaturalWidth + base.baseSendWidth + STATUS_LABELS_BUDGET_PX + base.gapsWidth;

	it("模型与思考深度完全展开且留足固定预算时显示状态文字", () => {
		expect(
			resolveCompactStatusChips({
				...base,
				rowWidth: minFullWidth,
				currentlyCompact: false,
			}),
		).toBe(false);
	});

	it("空间不足以同时完整展开模型、思考深度与状态文字时收起文字", () => {
		expect(
			resolveCompactStatusChips({
				...base,
				rowWidth: minFullWidth - 1,
				currentlyCompact: false,
			}),
		).toBe(true);
	});

	it("已收起时需额外富余达到滞回阈值才恢复文字，防止临界宽度来回跳变", () => {
		expect(
			resolveCompactStatusChips({
				...base,
				rowWidth: minFullWidth + STATUS_LABELS_HYSTERESIS_PX - 1,
				currentlyCompact: true,
			}),
		).toBe(true);
		expect(
			resolveCompactStatusChips({
				...base,
				rowWidth: minFullWidth + STATUS_LABELS_HYSTERESIS_PX,
				currentlyCompact: true,
			}),
		).toBe(false);
	});

	it("无有效容器宽度时保持当前状态不变", () => {
		expect(
			resolveCompactStatusChips({
				...base,
				rowWidth: 0,
				currentlyCompact: false,
			}),
		).toBe(false);
		expect(
			resolveCompactStatusChips({
				...base,
				rowWidth: 0,
				currentlyCompact: true,
			}),
		).toBe(true);
	});
});
