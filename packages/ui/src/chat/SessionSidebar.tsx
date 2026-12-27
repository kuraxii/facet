/**
 * Task Inbox 会话侧栏。
 *
 * 顶部为 `+ 新建会话` 入口；主区平铺跨主机的 3 行活跃任务卡（不按时间或项目树拆分）；
 * 底部收起 `Settled` 归档抽屉与页脚设置按钮。
 */

import type { PluginSummary } from "@facet/protocol";
import { useVirtualizer } from "@tanstack/react-virtual";
import { AlarmClock, Plus, Settings } from "lucide-react";
import { type MouseEvent, memo, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../common/Button.tsx";
import { ListRow } from "../common/ListRow.tsx";
import { ScrollArea } from "../common/scroll-area.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { SHELL_DATA_ATTRS } from "../layout/layout-contract.ts";
import { PaneResizer } from "../panel/pane-resizer.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { InboxCard } from "./InboxCard.tsx";
import { isSidebarFilterActive } from "./inbox-filter.ts";
import type { SidebarSettledItem, SidebarTaskCard } from "./inbox-model.ts";
import { SettledDrawer } from "./SettledDrawer.tsx";
import { SidebarFilters } from "./SidebarFilters.tsx";
import { type MenuPosition, menuPositionOf, SessionMenu } from "./SidebarMenus.tsx";
import type { SidebarSession } from "./sidebar-model.ts";
import { type ActivePluginPageRef, SidebarPluginActions } from "./sidebar-plugin-actions.tsx";
import { SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from "./sidebar-state.ts";
import { useSidebarFilter } from "./use-sidebar-filter.ts";

/** 视口外预渲染的任务卡片数 */
const SIDEBAR_OVERSCAN = 12;

export interface SessionSidebarProps {
	/** 活跃任务卡片（来自全部已连主机与离线缓存） */
	activeCards: readonly SidebarTaskCard[];
	/** 已归档条目 */
	settledItems: readonly SidebarSettledItem[];
	/** 当前正在查看的任务联合键 `endpoint::file` */
	activeKey: string | undefined;
	/** 选中一条任务或已归档会话 */
	onSelectTarget: (endpoint: string, file: string, knownCwd?: string) => void;
	/** 手动 Settle 某条任务（无确认框） */
	onSettle: (card: SidebarTaskCard) => void;
	/** 从 Settled 恢复某条会话 */
	onReopen: (item: SidebarSettledItem) => void;
	/** 进入新建会话草稿引导页 */
	onStartNew: () => void;
	/** 是否可新建会话（本机就绪） */
	canCreate: boolean;
	/** 打开搜索浮窗 */
	onOpenSearch: () => void;
	/** 侧栏宽（px） */
	width?: number;
	onWidthChange?: (width: number) => void;
	maxWidth?: number;
	onDraggingChange?: (isDragging: boolean) => void;
	onDragCollapse?: () => void;
	/** 会话右键与收起区行动作（按 endpoint 路由到对应主机） */
	onRenameSession?: (endpoint: string, path: string, name: string | undefined) => Promise<void>;
	onDeleteSession?: (endpoint: string, path: string) => Promise<void>;
	onRevealSessionFolder?: (endpoint: string, cwd: string) => Promise<void>;
	onArchiveSession?: (endpoint: string, path: string) => Promise<void>;
	/** 置顶或取消置顶某条会话 */
	onPinSession?: (endpoint: string, path: string, pinned: boolean) => Promise<void>;
	/** 收起区拖出来的高度；缺省用下限那档 */
	settledHeight: number | undefined;
	/** 拖动收起区分隔条松手时提交新高度；双击复位传 undefined */
	onSettledHeightChange: (height: number | undefined) => void;
	/** 打开设置页面 */
	onOpenSettings?: () => void;
	isSettingsOpen?: boolean;
	/** 打开自动化弹窗 */
	onOpenAutomations?: () => void;
	isAutomationsOpen?: boolean;
	/** 打开插件中心 */
	onOpenPlugins?: () => void;
	isPluginsOpen?: boolean;
	/** 已安装宿主插件列表（用于侧栏固定入口与更多菜单） */
	plugins?: readonly PluginSummary[];
	/** 代理后端声明的图标映射（`agentId -> icon`） */
	agentIcons?: ReadonlyMap<string, string>;
	/** 当前正在展示的插件页面 */
	activePluginPage?: ActivePluginPageRef;
	/** 打开指定插件页面 */
	onOpenPluginPage?: (pluginId: string, pageId: string) => void;
}

export const SessionSidebar = memo(function SessionSidebar({
	activeCards,
	settledItems,
	activeKey,
	onSelectTarget,
	onSettle,
	onReopen,
	onStartNew,
	canCreate,
	onOpenSearch,
	width,
	onWidthChange,
	maxWidth,
	onDraggingChange,
	onDragCollapse,
	onRenameSession,
	onDeleteSession,
	onRevealSessionFolder,
	onArchiveSession,
	onPinSession,
	onOpenSettings,
	isSettingsOpen = false,
	onOpenAutomations,
	isAutomationsOpen = false,
	onOpenPlugins,
	isPluginsOpen = false,
	plugins,
	agentIcons,
	activePluginPage,
	onOpenPluginPage,
	settledHeight,
	onSettledHeightChange,
}: SessionSidebarProps) {
	const { t } = useI18n();
	const [sessionMenu, setSessionMenu] = useState<
		{ card: SidebarTaskCard; position: MenuPosition } | undefined
	>(undefined);
	const queueRef = useRef<HTMLDivElement>(null);
	const filtered = useSidebarFilter(activeCards, settledItems);
	const isFiltered = isSidebarFilterActive(filtered.state);

	const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
		count: filtered.cards.length,
		getScrollElement: () => queueRef.current,
		overscan: SIDEBAR_OVERSCAN,
		initialRect: { width: 0, height: 800 },
		estimateSize: () => 84,
		measureElement: (element) => element.getBoundingClientRect().height,
	});
	const virtualItems = virtualizer.getVirtualItems();
	const totalSize = virtualizer.getTotalSize();

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
				event.preventDefault();
				onOpenSearch();
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [onOpenSearch]);

	const openCard = useCallback(
		(card: SidebarTaskCard) => {
			onSelectTarget(card.endpoint, card.file, card.cwd);
		},
		[onSelectTarget],
	);

	const openSettled = useCallback(
		(item: SidebarSettledItem) => {
			onSelectTarget(item.endpoint, item.file, item.cwd);
		},
		[onSelectTarget],
	);

	const openContextMenu = useCallback((card: SidebarTaskCard, event: MouseEvent<HTMLDivElement>) => {
		event.preventDefault();
		setSessionMenu({ card, position: menuPositionOf(event) });
	}, []);
	const closeSessionMenu = useCallback(() => setSessionMenu(undefined), []);

	const menuSession: SidebarSession | undefined =
		sessionMenu === undefined
			? undefined
			: {
					path: sessionMenu.card.file,
					title: sessionMenu.card.title,
					modified: sessionMenu.card.updatedAt,
					timeText: sessionMenu.card.timeText,
					isRunning: sessionMenu.card.attention === "running",
					bucket: "done",
					project: sessionMenu.card.projectName,
					cwd: sessionMenu.card.cwd,
					host: sessionMenu.card.hostLabel,
					isPinned: sessionMenu.card.isPinned,
				};

	return (
		<aside className="sb">
			{onWidthChange === undefined ? null : (
				<PaneResizer
					className="sb-resizer"
					label={t("panel.resizeSidebar")}
					width={width ?? SIDEBAR_MIN_WIDTH}
					min={SIDEBAR_MIN_WIDTH}
					max={maxWidth ?? SIDEBAR_MAX_WIDTH}
					cssVar="--sidebar-width"
					side="end"
					onWidthChange={onWidthChange}
					onDraggingChange={onDraggingChange}
					collapseThreshold={SIDEBAR_MIN_WIDTH / 2}
					{...(onDragCollapse === undefined ? {} : { onCollapse: onDragCollapse })}
					collapsePreviewAttr={SHELL_DATA_ATTRS.sidebarDragCollapsed}
					activeAttr={SHELL_DATA_ATTRS.sidebarResizerActive}
				/>
			)}
			<div className="sb-actions">
				<Button variant="secondary" size="md" className="sb-new" onClick={onStartNew} disabled={!canCreate}>
					<Plus size={ICON_SIZE.md} />
					{t("common.newSession")}
				</Button>
				{onOpenAutomations === undefined ? null : (
					<Button
						variant="ghost"
						size="md"
						className={isAutomationsOpen ? "sb-automations is-open" : "sb-automations"}
						aria-pressed={isAutomationsOpen}
						onClick={onOpenAutomations}
					>
						<AlarmClock size={ICON_SIZE.md} />
						{t("settings.automations")}
					</Button>
				)}
				<SidebarPluginActions
					{...(onOpenPlugins === undefined ? {} : { onOpenPlugins })}
					isPluginsOpen={isPluginsOpen}
					{...(plugins === undefined ? {} : { plugins })}
					{...(activePluginPage === undefined ? {} : { activePluginPage })}
					{...(onOpenPluginPage === undefined ? {} : { onOpenPluginPage })}
				/>
			</div>

			<SidebarFilters
				state={filtered.state}
				hostOptions={filtered.hostOptions}
				projectOptions={filtered.projectOptions}
				onHostChange={filtered.setHost}
				onProjectChange={filtered.setProject}
			/>

			<div className="sb-body">
				<ScrollArea className="sb-queue" inset="var(--sidebar-edge)" ref={queueRef}>
					{filtered.cards.length === 0 ? (
						<p className="sb-empty">{isFiltered ? t("inbox.emptyFiltered") : t("inbox.empty")}</p>
					) : null}
					<div className="sb-canvas inbox-canvas" style={{ height: totalSize }}>
						{virtualItems.map((item) => {
							const card = filtered.cards[item.index];
							if (card === undefined) {
								return null;
							}
							return (
								<div
									key={card.key}
									className={
										item.index === filtered.cards.length - 1
											? "sb-item is-inbox is-last scroll-row"
											: "sb-item is-inbox scroll-row"
									}
									data-index={item.index}
									ref={virtualizer.measureElement}
									style={{ transform: `translateY(${item.start}px)` }}
								>
									<InboxCard
										card={card}
										agentIcon={agentIcons?.get(card.agentId)}
										isActive={card.key === activeKey}
										onSelect={openCard}
										onSettle={onSettle}
										onContextMenu={openContextMenu}
									/>
								</div>
							);
						})}
					</div>
				</ScrollArea>

				<SettledDrawer
					items={filtered.settled}
					activeKey={activeKey}
					onSelect={openSettled}
					onReopen={onReopen}
					height={settledHeight}
					onHeightChange={onSettledHeightChange}
					onArchive={
						onArchiveSession === undefined
							? undefined
							: async (item) => await onArchiveSession(item.endpoint, item.file)
					}
					onDelete={
						onDeleteSession === undefined
							? undefined
							: async (item) => await onDeleteSession(item.endpoint, item.file)
					}
				/>
			</div>

			{menuSession === undefined || sessionMenu === undefined ? null : (
				<SessionMenu
					session={menuSession}
					position={sessionMenu.position}
					onClose={closeSessionMenu}
					onRename={async (path, name) =>
						await (onRenameSession?.(sessionMenu.card.endpoint, path, name) ?? Promise.resolve())
					}
					onDelete={async (path) =>
						await (onDeleteSession?.(sessionMenu.card.endpoint, path) ?? Promise.resolve())
					}
					onReveal={async () => {
						if (sessionMenu.card.cwd !== undefined) {
							await onRevealSessionFolder?.(sessionMenu.card.endpoint, sessionMenu.card.cwd);
						}
					}}
					onArchive={async (path) =>
						await (onArchiveSession?.(sessionMenu.card.endpoint, path) ?? Promise.resolve())
					}
					onPin={async (path, pinned) =>
						await (onPinSession?.(sessionMenu.card.endpoint, path, pinned) ?? Promise.resolve())
					}
				/>
			)}

			<footer className="sb-foot">
				<ListRow
					as="button"
					size="md"
					active={isSettingsOpen}
					className="sb-settings"
					aria-pressed={isSettingsOpen}
					onClick={() => onOpenSettings?.()}
				>
					<Settings size={ICON_SIZE.md} />
					<span className="ell">{t("sidebar.settings")}</span>
				</ListRow>
			</footer>
		</aside>
	);
});
