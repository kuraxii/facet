/**
 * 侧栏筛选状态与派生列表。
 *
 * 持有当前主机 / 项目筛选并把过滤结果与菜单选项一起算好；状态只在当前窗口内保留，
 * 不写本地存储也不影响主机数据。
 */
import { useCallback, useMemo, useState } from "react";
import {
	buildHostFilterOptions,
	buildProjectFilterOptions,
	filterInbox,
	INITIAL_SIDEBAR_FILTER,
	type ProjectFilter,
	type SidebarFilterState,
} from "./inbox-filter.ts";
import type { SidebarSettledItem, SidebarTaskCard } from "./inbox-model.ts";

export interface SidebarFilterView {
	state: SidebarFilterState;
	setHost: (endpoint: string | undefined) => void;
	setProject: (project: ProjectFilter) => void;
	cards: readonly SidebarTaskCard[];
	settled: readonly SidebarSettledItem[];
	hostOptions: ReturnType<typeof buildHostFilterOptions>;
	projectOptions: ReturnType<typeof buildProjectFilterOptions>;
}

export function useSidebarFilter(
	cards: readonly SidebarTaskCard[],
	settled: readonly SidebarSettledItem[],
): SidebarFilterView {
	const [state, setState] = useState<SidebarFilterState>(INITIAL_SIDEBAR_FILTER);
	const filtered = useMemo(() => filterInbox(cards, settled, state), [cards, settled, state]);
	const hostOptions = useMemo(() => buildHostFilterOptions(cards, settled, state), [cards, settled, state]);
	const projectOptions = useMemo(
		() => buildProjectFilterOptions(cards, settled, state),
		[cards, settled, state],
	);
	const setHost = useCallback((endpoint: string | undefined) => {
		setState((current) => ({ ...current, host: endpoint }));
	}, []);
	const setProject = useCallback((project: ProjectFilter) => {
		setState((current) => ({ ...current, project }));
	}, []);
	return {
		state,
		setHost,
		setProject,
		cards: filtered.cards,
		settled: filtered.settled,
		hostOptions,
		projectOptions,
	};
}
