/**
 * 主机卡片右上角的 `⋯` 动作菜单（基于通用 `ActionMenu` 原语）。
 */
import { Pencil, SlidersHorizontal, Trash2 } from "@facet/ui-primitives/icons";
import type { ReactNode } from "react";
import { ActionMenu, type ActionMenuItem } from "../common/ActionMenu.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";

export interface HostMoreMenuProps {
	/** 主机稳定标识，用来派生唯一 CSS 锚点名 */
	hostId: string;
	/** 主机显示名 */
	hostName: string;
	/** 打开 SSH 参数配置弹窗；非 SSH 主机不传以隐藏该项 */
	onConfigure?: () => void;
	/** 进入改名状态 */
	onStartRename: () => void;
	/** 从清单删除 */
	onRemove: () => void;
}

export function HostMoreMenu({
	hostId,
	hostName,
	onConfigure,
	onStartRename,
	onRemove,
}: HostMoreMenuProps): ReactNode {
	const { t } = useI18n();
	const items: ActionMenuItem[] = [];
	if (onConfigure !== undefined) {
		items.push({
			id: "configure",
			label: t("settings.hostsPage.configure"),
			icon: <SlidersHorizontal size={ICON_SIZE.sm} aria-hidden="true" />,
			onSelect: onConfigure,
		});
	}
	items.push(
		{
			id: "rename",
			label: t("host.rename"),
			icon: <Pencil size={ICON_SIZE.sm} aria-hidden="true" />,
			onSelect: onStartRename,
		},
		{
			id: "remove",
			label: t("common.delete"),
			icon: <Trash2 size={ICON_SIZE.sm} aria-hidden="true" />,
			tone: "danger",
			dividerBefore: true,
			onSelect: onRemove,
		},
	);
	return (
		<ActionMenu
			anchorKey={`host-${hostId}`}
			ariaLabel={t("settings.hostsPage.moreActions", { name: hostName })}
			items={items}
			menuClassName="set-host-more-menu"
		/>
	);
}
