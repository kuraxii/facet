/**
 * MCP 服务器卡片右上角的 `⋯` 更多操作菜单（基于通用 `ActionMenu` 原语）。
 */
import { KeyRound, LogOut, Pencil, RotateCcw, Trash2 } from "@facet/ui-primitives/icons";
import type { ReactNode } from "react";
import { ActionMenu, type ActionMenuItem } from "../common/ActionMenu.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";

/** MCP 服务器更多操作菜单参数。 */
export interface McpServerMoreMenuProps {
	/** 用于派生唯一 CSS 锚点名的稳定键 */
	anchorKey: string;
	/** 服务器显示名 */
	serverName: string;
	/** 编辑服务器定义；不可直接编辑时不传 */
	onEdit?: () => void;
	/** 清除项目级轻量化覆写并还原全局配置 */
	onResetOverride?: () => void;
	/** 已授权服务重新发起 OAuth 登录 */
	onSignIn?: () => void;
	/** 清除已保存的 OAuth Token */
	onSignOut?: () => void;
	/** 删除服务器定义；不可直接删除时不传 */
	onRemove?: () => void;
}

export function McpServerMoreMenu({
	anchorKey,
	serverName,
	onEdit,
	onResetOverride,
	onSignIn,
	onSignOut,
	onRemove,
}: McpServerMoreMenuProps): ReactNode {
	const { t } = useI18n();
	const items: ActionMenuItem[] = [];
	if (onEdit !== undefined) {
		items.push({
			id: "edit",
			label: t("settings.mcpPage.editServer"),
			icon: <Pencil size={ICON_SIZE.sm} aria-hidden="true" />,
			onSelect: onEdit,
		});
	}
	if (onResetOverride !== undefined) {
		items.push({
			id: "reset-override",
			label: t("settings.mcpPage.resetOverride"),
			icon: <RotateCcw size={ICON_SIZE.sm} aria-hidden="true" />,
			onSelect: onResetOverride,
		});
	}
	if (onSignIn !== undefined) {
		items.push({
			id: "sign-in",
			label: t("settings.mcpPage.signIn"),
			icon: <KeyRound size={ICON_SIZE.sm} aria-hidden="true" />,
			onSelect: onSignIn,
		});
	}
	if (onSignOut !== undefined) {
		items.push({
			id: "sign-out",
			label: t("settings.mcpPage.signOut"),
			icon: <LogOut size={ICON_SIZE.sm} aria-hidden="true" />,
			onSelect: onSignOut,
		});
	}
	if (onRemove !== undefined) {
		items.push({
			id: "remove",
			label: t("common.delete"),
			icon: <Trash2 size={ICON_SIZE.sm} aria-hidden="true" />,
			tone: "danger",
			dividerBefore: true,
			onSelect: onRemove,
		});
	}
	return (
		<ActionMenu
			anchorKey={`mcp-${anchorKey}`}
			ariaLabel={t("settings.mcpPage.moreActions", { name: serverName })}
			items={items}
		/>
	);
}
