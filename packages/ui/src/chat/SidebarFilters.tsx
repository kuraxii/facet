/**
 * 侧栏主机 / 项目筛选按钮与菜单。
 *
 * 两个图标按钮放在会话列表上方，分别打开主机与项目菜单；菜单项显示图标、名称、数量与
 * 选中对勾，接入全局浮层生命周期（外点 / Esc / 滚动收起）。
 */
import { Check, Folder, Monitor, Server } from "@facet/ui-primitives/icons";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useFloatingLayer } from "../common/floating-position.ts";
import { IconButton } from "../common/IconButton.tsx";
import { ListRow } from "../common/ListRow.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import type {
	HostFilterOptions,
	ProjectFilter,
	ProjectFilterOptions,
	SidebarFilterState,
} from "./inbox-filter.ts";

/** 筛选栏参数。 */
export interface SidebarFiltersProps {
	state: SidebarFilterState;
	hostOptions: HostFilterOptions;
	projectOptions: ProjectFilterOptions;
	onHostChange: (endpoint: string | undefined) => void;
	onProjectChange: (project: ProjectFilter) => void;
}

type FilterMenu = "host" | "project";

interface FilterOptionRowProps {
	selected: boolean;
	icon?: ReactNode;
	label: string;
	count: number;
	onClick: () => void;
}

function FilterOptionRow({ selected, icon, label, count, onClick }: FilterOptionRowProps): ReactNode {
	return (
		<ListRow
			as="button"
			variant="menu"
			size="sm"
			selected={selected}
			role="menuitemradio"
			aria-checked={selected}
			className="sb-filter-item"
			onClick={onClick}
		>
			<span className="sb-filter-item-icon" aria-hidden="true">
				{icon}
			</span>
			<span className="sb-filter-item-label ell">{label}</span>
			<span className="sb-filter-item-count">{count}</span>
			<span className="sb-filter-item-check" aria-hidden="true">
				{selected ? <Check size={ICON_SIZE.md} /> : null}
			</span>
		</ListRow>
	);
}

export function SidebarFilters({
	state,
	hostOptions,
	projectOptions,
	onHostChange,
	onProjectChange,
}: SidebarFiltersProps): ReactNode {
	const { t } = useI18n();
	const [menu, setMenu] = useState<FilterMenu | undefined>(undefined);
	const popRef = useRef<HTMLDivElement | null>(null);
	const close = useCallback(() => setMenu(undefined), []);

	useFloatingLayer({
		open: menu !== undefined,
		elementRef: popRef,
		label: "sidebar-filter-menu",
		closeOnScroll: true,
		onClose: close,
	});

	useEffect(() => {
		if (menu === undefined) {
			return;
		}
		const frame = requestAnimationFrame(() => {
			popRef.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"]')?.focus();
		});
		return () => cancelAnimationFrame(frame);
	}, [menu]);

	return (
		<div className="sb-filters">
			<span className="sb-filters-title">{t("sidebar.recents")}</span>
			<div className="sb-filter-actions">
				<div className="sb-filter">
					<IconButton
						variant="ghost"
						size="xs"
						aria-label={t("sidebar.filterHost")}
						aria-haspopup="menu"
						aria-expanded={menu === "host"}
						active={state.host !== undefined}
						onClick={() => setMenu((current) => (current === "host" ? undefined : "host"))}
					>
						<Server size={ICON_SIZE.md} />
					</IconButton>
					{menu === "host" ? (
						<div
							ref={popRef}
							className="sb-pop sb-filter-menu"
							role="menu"
							aria-label={t("sidebar.filterHost")}
						>
							<FilterOptionRow
								selected={state.host === undefined}
								label={t("sidebar.allHosts")}
								count={hostOptions.all}
								onClick={() => {
									onHostChange(undefined);
									close();
								}}
							/>
							{hostOptions.items.map((item) => (
								<FilterOptionRow
									key={item.endpoint}
									selected={state.host === item.endpoint}
									icon={item.isLocal ? <Monitor size={ICON_SIZE.md} /> : <Server size={ICON_SIZE.md} />}
									label={item.label}
									count={item.count}
									onClick={() => {
										onHostChange(item.endpoint);
										close();
									}}
								/>
							))}
						</div>
					) : null}
				</div>
				<div className="sb-filter">
					<IconButton
						variant="ghost"
						size="xs"
						aria-label={t("sidebar.filterProject")}
						aria-haspopup="menu"
						aria-expanded={menu === "project"}
						active={state.project.kind !== "all"}
						onClick={() => setMenu((current) => (current === "project" ? undefined : "project"))}
					>
						<Folder size={ICON_SIZE.md} />
					</IconButton>
					{menu === "project" ? (
						<div
							ref={popRef}
							className="sb-pop sb-filter-menu"
							role="menu"
							aria-label={t("sidebar.filterProject")}
						>
							<FilterOptionRow
								selected={state.project.kind === "all"}
								label={t("sidebar.allProjects")}
								count={projectOptions.all}
								onClick={() => {
									onProjectChange({ kind: "all" });
									close();
								}}
							/>
							{projectOptions.items.map((item) => (
								<FilterOptionRow
									key={item.name}
									selected={state.project.kind === "project" && state.project.name === item.name}
									icon={<Folder size={ICON_SIZE.md} />}
									label={item.name}
									count={item.count}
									onClick={() => {
										onProjectChange({ kind: "project", name: item.name });
										close();
									}}
								/>
							))}
							{projectOptions.noProject > 0 || state.project.kind === "none" ? (
								<FilterOptionRow
									selected={state.project.kind === "none"}
									icon={<Folder size={ICON_SIZE.md} />}
									label={t("inbox.noProject")}
									count={projectOptions.noProject}
									onClick={() => {
										onProjectChange({ kind: "none" });
										close();
									}}
								/>
							) : null}
						</div>
					) : null}
				</div>
			</div>
		</div>
	);
}
