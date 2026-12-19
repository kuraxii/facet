/**
 * 侧栏主机与项目筛选的纯数据逻辑。
 *
 * 过滤只影响侧栏展示：活跃任务卡与收起区一起按主机端点、项目名筛选；选项计数随另一维
 * 当前筛选联动，保证菜单里每个数字都是点下去之后能看到的会话数。项目名为空串的会话
 * 归到「无项目」。
 */
import type { SidebarSettledItem, SidebarTaskCard } from "./inbox-model.ts";

/** 项目筛选：全部、无项目或某个项目名。 */
export type ProjectFilter = { kind: "all" } | { kind: "none" } | { kind: "project"; name: string };

/** 侧栏筛选状态。 */
export interface SidebarFilterState {
	/** 选中的主机端点；undefined 表示全部主机 */
	host: string | undefined;
	/** 选中的项目筛选 */
	project: ProjectFilter;
}

/** 未筛选的初始状态。 */
export const INITIAL_SIDEBAR_FILTER: SidebarFilterState = {
	host: undefined,
	project: { kind: "all" },
};

/** 是否有任何筛选生效。 */
export function isSidebarFilterActive(state: SidebarFilterState): boolean {
	return state.host !== undefined || state.project.kind !== "all";
}

type InboxItem =
	| Pick<SidebarTaskCard, "endpoint" | "hostLabel" | "isLocal" | "projectName">
	| Pick<SidebarSettledItem, "endpoint" | "hostLabel" | "isLocal" | "projectName">;

function matchesHost(item: InboxItem, host: string | undefined): boolean {
	return host === undefined || item.endpoint === host;
}

function matchesProject(item: InboxItem, project: ProjectFilter): boolean {
	if (project.kind === "all") {
		return true;
	}
	if (project.kind === "none") {
		return item.projectName.length === 0;
	}
	return item.projectName === project.name;
}

/** 过滤后的活跃卡片与收起区条目。 */
export function filterInbox(
	cards: readonly SidebarTaskCard[],
	settled: readonly SidebarSettledItem[],
	state: SidebarFilterState,
): { cards: SidebarTaskCard[]; settled: SidebarSettledItem[] } {
	return {
		cards: cards.filter((item) => matchesHost(item, state.host) && matchesProject(item, state.project)),
		settled: settled.filter((item) => matchesHost(item, state.host) && matchesProject(item, state.project)),
	};
}

/** 主机筛选菜单里的一项。 */
export interface HostFilterOption {
	/** 主机端点 */
	endpoint: string;
	/** 展示名 */
	label: string;
	/** 是否本机 */
	isLocal: boolean;
	/** 在当前项目筛选下这台主机的会话数 */
	count: number;
}

/** 主机菜单数据。 */
export interface HostFilterOptions {
	/** 当前项目筛选下的全部会话数 */
	all: number;
	items: readonly HostFilterOption[];
}

/** 按当前项目筛选生成主机选项与计数。 */
export function buildHostFilterOptions(
	cards: readonly SidebarTaskCard[],
	settled: readonly SidebarSettledItem[],
	state: SidebarFilterState,
): HostFilterOptions {
	const allItems: InboxItem[] = [...cards, ...settled];
	const matching = allItems.filter((item) => matchesProject(item, state.project));
	const meta = new Map<string, { label: string; isLocal: boolean; count: number }>();
	for (const item of allItems) {
		const existing = meta.get(item.endpoint);
		if (existing === undefined) {
			meta.set(item.endpoint, { label: item.hostLabel, isLocal: item.isLocal, count: 0 });
		} else if (item.hostLabel.length > 0) {
			existing.label = item.hostLabel;
		}
	}
	for (const item of matching) {
		const entry = meta.get(item.endpoint);
		if (entry !== undefined) {
			entry.count += 1;
		}
	}
	if (state.host !== undefined && !meta.has(state.host)) {
		meta.set(state.host, { label: state.host, isLocal: false, count: 0 });
	}
	const items = [...meta.entries()]
		.map(([endpoint, entry]) => ({ endpoint, ...entry }))
		.sort((left, right) => {
			if (left.isLocal !== right.isLocal) {
				return left.isLocal ? -1 : 1;
			}
			return left.label.localeCompare(right.label);
		});
	return { all: matching.length, items };
}

/** 项目筛选菜单里的一项。 */
export interface ProjectFilterOption {
	/** 项目展示名 */
	name: string;
	/** 在当前主机筛选下的会话数 */
	count: number;
}

/** 项目菜单数据。 */
export interface ProjectFilterOptions {
	/** 当前主机筛选下的全部会话数 */
	all: number;
	/** 无项目会话数 */
	noProject: number;
	items: readonly ProjectFilterOption[];
}

/** 按当前主机筛选生成项目选项与计数。 */
export function buildProjectFilterOptions(
	cards: readonly SidebarTaskCard[],
	settled: readonly SidebarSettledItem[],
	state: SidebarFilterState,
): ProjectFilterOptions {
	const allItems: InboxItem[] = [...cards, ...settled];
	const matching = allItems.filter((item) => matchesHost(item, state.host));
	const counts = new Map<string, number>();
	let noProject = 0;
	for (const item of matching) {
		if (item.projectName.length === 0) {
			noProject += 1;
			continue;
		}
		counts.set(item.projectName, (counts.get(item.projectName) ?? 0) + 1);
	}
	if (state.project.kind === "project" && !counts.has(state.project.name)) {
		counts.set(state.project.name, 0);
	}
	const items = [...counts.entries()]
		.map(([name, count]) => ({ name, count }))
		.sort((left, right) => right.count - left.count || left.name.localeCompare(right.name));
	return { all: matching.length, noProject, items };
}
