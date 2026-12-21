import { describe, expect, it } from "vitest";
import {
	clampSidebarWidth,
	normalizeSettledHeight,
	readSettledHeight,
	readSidebarCollapsed,
	readSidebarWidth,
	SIDEBAR_DEFAULT_WIDTH,
	SIDEBAR_MAX_WIDTH,
	SIDEBAR_MIN_WIDTH,
	type SidebarStorage,
	writeSettledHeight,
	writeSidebarCollapsed,
	writeSidebarWidth,
} from "./sidebar-state.ts";

function memoryStorage(
	initial: Record<string, string> = {},
): SidebarStorage & { values: Map<string, string> } {
	const values = new Map(Object.entries(initial));
	return {
		values,
		getItem: (key) => values.get(key) ?? null,
		setItem: (key, value) => {
			values.set(key, value);
		},
	};
}

describe("侧栏宽度", () => {
	it("收回上下限", () => {
		expect(clampSidebarWidth(100)).toBe(SIDEBAR_MIN_WIDTH);
		expect(clampSidebarWidth(9999)).toBe(SIDEBAR_MAX_WIDTH);
		expect(clampSidebarWidth(300.4)).toBe(300);
		expect(clampSidebarWidth(Number.NaN)).toBe(SIDEBAR_DEFAULT_WIDTH);
	});

	it("没存过或用的是读不懂的值时用缺省宽度", () => {
		expect(readSidebarWidth(memoryStorage())).toBe(SIDEBAR_DEFAULT_WIDTH);
		expect(readSidebarWidth(memoryStorage({ "facet.sidebar.width": "很宽" }))).toBe(SIDEBAR_DEFAULT_WIDTH);
	});

	it("写入时同样收回上下限", () => {
		const storage = memoryStorage();
		writeSidebarWidth(storage, 100);
		expect(storage.values.get("facet.sidebar.width")).toBe(String(SIDEBAR_MIN_WIDTH));
		expect(readSidebarWidth(storage)).toBe(SIDEBAR_MIN_WIDTH);
	});

	it("读写侧栏收起意图，默认展开", () => {
		const storage = memoryStorage();
		expect(readSidebarCollapsed(storage)).toBe(false);
		writeSidebarCollapsed(storage, true);
		expect(storage.values.get("facet.sidebar.collapsed")).toBe("1");
		expect(readSidebarCollapsed(storage)).toBe(true);
		writeSidebarCollapsed(storage, false);
		expect(readSidebarCollapsed(storage)).toBe(false);
	});
});

describe("收起区高度", () => {
	it("没存过、空串或读不懂时回到缺省高度", () => {
		expect(readSettledHeight(memoryStorage())).toBeUndefined();
		expect(readSettledHeight(memoryStorage({ "facet.sidebar.settledHeight": "" }))).toBeUndefined();
		expect(readSettledHeight(memoryStorage({ "facet.sidebar.settledHeight": "很高" }))).toBeUndefined();
	});

	it("写入后读得回来，低于下限按最小值收住", () => {
		const storage = memoryStorage();
		writeSettledHeight(storage, 240.4);
		expect(storage.values.get("facet.sidebar.settledHeight")).toBe("240");
		expect(readSettledHeight(storage)).toBe(240);
		expect(normalizeSettledHeight(10)).toBe(normalizeSettledHeight(0));
		expect(normalizeSettledHeight(10)).toBeGreaterThan(0);
	});

	it("复位成缺省高度时清掉偏好", () => {
		const storage = memoryStorage();
		writeSettledHeight(storage, 200);
		writeSettledHeight(storage, undefined);
		expect(storage.values.get("facet.sidebar.settledHeight")).toBe("");
		expect(readSettledHeight(storage)).toBeUndefined();
	});
});
