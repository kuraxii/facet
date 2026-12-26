/**
 * 侧栏顶部 `.sb-actions` 中的插件入口区域。
 *
 * 固定顺序：`插件` 总入口 → 最多 2 个已固定（Pinned）插件页快捷项 → 存在溢出页时出现 `更多` 浮层按钮。
 * 这样既支持高频插件（如 IM 机器人）一键直达，又防止装多插件后挤压会话收件箱。
 */
import type { PluginSummary } from "@facet/protocol";
import { LayoutGrid, Puzzle } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../common/Button.tsx";
import { ListRow } from "../common/ListRow.tsx";
import { StatusDot, type StatusDotTone } from "../common/StatusDot.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { PluginIcon } from "./plugin-icon.tsx";
import { partitionSidebarPlugins, type SidebarPluginPageItem } from "./plugins-model.ts";

/** 当前激活的插件页面标识。 */
export interface ActivePluginPageRef {
	/** 插件标识 */
	pluginId: string;
	/** 页面标识 */
	pageId: string;
}

/** 侧栏插件入口参数。 */
export interface SidebarPluginActionsProps {
	/** 打开插件中心列表页 */
	onOpenPlugins?: () => void;
	/** 当前主栏是否处于插件中心列表/详情页 */
	isPluginsOpen?: boolean;
	/** 本机已安装插件清单 */
	plugins?: readonly PluginSummary[];
	/** 当前主栏正在展示的插件页面 */
	activePluginPage?: ActivePluginPageRef;
	/** 打开某个插件页面 */
	onOpenPluginPage?: (pluginId: string, pageId: string) => void;
}

function badgeDotTone(tone?: "accent" | "ok" | "warn" | "err"): StatusDotTone {
	if (tone === "err") return "err";
	if (tone === "warn") return "warn";
	if (tone === "ok") return "ok";
	return "accent";
}

function renderItemTrailing(item: SidebarPluginPageItem): ReactNode {
	const count = item.badge?.count;
	if (count !== undefined && count > 0) {
		return <span className="sb-plugin-count mono">{count}</span>;
	}
	if (item.badge?.tone !== undefined && item.badge.tone !== "ok") {
		return <StatusDot tone={badgeDotTone(item.badge.tone)} />;
	}
	return null;
}

/** 渲染侧栏中的插件入口、固定快捷项与「更多」溢出菜单。 */
export function SidebarPluginActions({
	onOpenPlugins,
	isPluginsOpen = false,
	plugins = [],
	activePluginPage,
	onOpenPluginPage,
}: SidebarPluginActionsProps): ReactNode {
	const { t } = useI18n();
	const [moreOpen, setMoreOpen] = useState(false);
	const moreRef = useRef<HTMLDivElement>(null);

	const { pinnedItems, overflowItems, hasPluginIssue } = useMemo(
		() => partitionSidebarPlugins(plugins),
		[plugins],
	);

	useEffect(() => {
		if (!moreOpen) {
			return;
		}
		const onPointerDown = (event: PointerEvent): void => {
			if (moreRef.current !== null && !moreRef.current.contains(event.target as Node)) {
				setMoreOpen(false);
			}
		};
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key === "Escape") {
				event.preventDefault();
				setMoreOpen(false);
			}
		};
		document.addEventListener("pointerdown", onPointerDown);
		document.addEventListener("keydown", onKeyDown, true);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
			document.removeEventListener("keydown", onKeyDown, true);
		};
	}, [moreOpen]);

	const isItemActive = (item: SidebarPluginPageItem): boolean =>
		activePluginPage?.pluginId === item.pluginId && activePluginPage?.pageId === item.pageId;

	if (onOpenPlugins === undefined && pinnedItems.length === 0 && overflowItems.length === 0) {
		return null;
	}

	return (
		<>
			{onOpenPlugins === undefined ? null : (
				<Button
					variant="ghost"
					size="md"
					className={isPluginsOpen ? "sb-automations sb-plugin-btn is-open" : "sb-automations sb-plugin-btn"}
					aria-pressed={isPluginsOpen}
					onClick={onOpenPlugins}
				>
					<Puzzle size={ICON_SIZE.md} />
					<span className="sb-plugin-label ell">{t("sidebar.plugins")}</span>
					{hasPluginIssue ? <StatusDot tone="err" /> : null}
				</Button>
			)}

			{pinnedItems.map((item) => {
				const active = isItemActive(item);
				return (
					<Button
						key={`${item.pluginId}:${item.pageId}`}
						variant="ghost"
						size="md"
						className={active ? "sb-automations sb-plugin-btn is-open" : "sb-automations sb-plugin-btn"}
						aria-pressed={active}
						onClick={() => onOpenPluginPage?.(item.pluginId, item.pageId)}
					>
						<PluginIcon name={item.icon} size={ICON_SIZE.md} />
						<span className="sb-plugin-label ell">{item.title}</span>
						{renderItemTrailing(item)}
					</Button>
				);
			})}

			{overflowItems.length === 0 ? null : (
				<div className="sb-plugin-more" ref={moreRef}>
					<Button
						variant="ghost"
						size="md"
						className={moreOpen ? "sb-automations sb-plugin-btn is-open" : "sb-automations sb-plugin-btn"}
						aria-expanded={moreOpen}
						onClick={() => setMoreOpen((open) => !open)}
					>
						<LayoutGrid size={ICON_SIZE.md} />
						<span className="sb-plugin-label ell">{t("sidebar.morePlugins")}</span>
					</Button>
					{moreOpen ? (
						<div className="sb-pop sb-plugin-menu" role="menu">
							{overflowItems.map((item) => {
								const active = isItemActive(item);
								return (
									<ListRow
										key={`${item.pluginId}:${item.pageId}`}
										as="button"
										size="sm"
										active={active}
										className="sb-plugin-menu-item"
										role="menuitem"
										onClick={() => {
											setMoreOpen(false);
											onOpenPluginPage?.(item.pluginId, item.pageId);
										}}
									>
										<PluginIcon name={item.icon} size={ICON_SIZE.md} />
										<span className="sb-plugin-label ell">{item.title}</span>
										{renderItemTrailing(item)}
									</ListRow>
								);
							})}
						</div>
					) : null}
				</div>
			)}
		</>
	);
}
