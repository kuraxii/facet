import { describe, expect, it } from "vitest";
import {
	buildHostFilterOptions,
	buildProjectFilterOptions,
	filterInbox,
	INITIAL_SIDEBAR_FILTER,
	isSidebarFilterActive,
	type SidebarFilterState,
} from "./inbox-filter.ts";
import type { SidebarSettledItem, SidebarTaskCard } from "./inbox-model.ts";

function card(
	overrides: Partial<SidebarTaskCard> & Pick<SidebarTaskCard, "key" | "endpoint">,
): SidebarTaskCard {
	return {
		file: `${overrides.key}.jsonl`,
		hostLabel: overrides.endpoint === "local" ? "This computer" : overrides.endpoint,
		isLocal: overrides.endpoint === "local",
		hostOnline: true,
		projectName: "facet",
		projectMonogram: "FA",
		cwd: "/work/facet",
		title: "会话",
		agentId: "pi",
		attention: "idle",
		bucket: "done",
		isPinned: false,
		updatedAt: 1,
		timeText: "now",
		...overrides,
	};
}

function settled(
	overrides: Partial<SidebarSettledItem> & Pick<SidebarSettledItem, "key" | "endpoint">,
): SidebarSettledItem {
	return {
		file: `${overrides.key}.jsonl`,
		hostLabel: overrides.endpoint === "local" ? "This computer" : overrides.endpoint,
		isLocal: overrides.endpoint === "local",
		hostOnline: true,
		projectName: "facet",
		projectMonogram: "FA",
		cwd: "/work/facet",
		title: "已收起",
		agentId: "pi",
		settledAt: 1,
		timeText: "now",
		...overrides,
	};
}

const cards = [
	card({ key: "local::a", endpoint: "local", projectName: "facet" }),
	card({ key: "laptop::b", endpoint: "laptop", projectName: "facet" }),
	card({ key: "laptop::c", endpoint: "laptop", projectName: "" }),
];
const settledItems = [settled({ key: "laptop::d", endpoint: "laptop", projectName: "other" })];

function state(overrides: Partial<SidebarFilterState> = {}): SidebarFilterState {
	return { ...INITIAL_SIDEBAR_FILTER, ...overrides };
}

describe("侧栏主机 / 项目筛选", () => {
	it("按主机与项目过滤活跃卡片和收起区", () => {
		expect(isSidebarFilterActive(INITIAL_SIDEBAR_FILTER)).toBe(false);
		const byHost = state({ host: "laptop" });
		expect(isSidebarFilterActive(byHost)).toBe(true);
		expect(filterInbox(cards, settledItems, byHost).cards.map((item) => item.key)).toEqual([
			"laptop::b",
			"laptop::c",
		]);
		expect(filterInbox(cards, settledItems, byHost).settled.map((item) => item.key)).toEqual(["laptop::d"]);

		const byProject = state({ project: { kind: "project", name: "facet" } });
		expect(filterInbox(cards, settledItems, byProject).cards.map((item) => item.key)).toEqual([
			"local::a",
			"laptop::b",
		]);
		expect(filterInbox(cards, settledItems, byProject).settled).toEqual([]);

		const both = state({ host: "laptop", project: { kind: "none" } });
		expect(filterInbox(cards, settledItems, both).cards.map((item) => item.key)).toEqual(["laptop::c"]);
		expect(filterInbox(cards, settledItems, both).settled).toEqual([]);
	});

	it("主机选项计数按当前项目筛选联动，本机排第一", () => {
		const all = buildHostFilterOptions(cards, settledItems, INITIAL_SIDEBAR_FILTER);
		expect(all.all).toBe(4);
		expect(all.items).toEqual([
			{ endpoint: "local", label: "This computer", isLocal: true, count: 1 },
			{ endpoint: "laptop", label: "laptop", isLocal: false, count: 3 },
		]);

		const facetOnly = buildHostFilterOptions(
			cards,
			settledItems,
			state({ project: { kind: "project", name: "facet" } }),
		);
		expect(facetOnly.all).toBe(2);
		expect(facetOnly.items.map((item) => item.count)).toEqual([1, 1]);
	});

	it("项目选项计数按当前主机筛选联动，保留已选但已无会话的项目", () => {
		const all = buildProjectFilterOptions(cards, settledItems, INITIAL_SIDEBAR_FILTER);
		expect(all.all).toBe(4);
		expect(all.noProject).toBe(1);
		expect(all.items).toEqual([
			{ name: "facet", count: 2 },
			{ name: "other", count: 1 },
		]);

		const laptop = buildProjectFilterOptions(cards, settledItems, state({ host: "laptop" }));
		expect(laptop.all).toBe(3);
		expect(laptop.items).toEqual([
			{ name: "facet", count: 1 },
			{ name: "other", count: 1 },
		]);

		const missing = buildProjectFilterOptions(
			cards,
			settledItems,
			state({ host: "local", project: { kind: "project", name: "other" } }),
		);
		expect(missing.items).toContainEqual({ name: "other", count: 0 });
	});
});
