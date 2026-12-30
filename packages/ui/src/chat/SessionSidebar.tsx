/**
 * Task Inbox 会话侧栏。
 *
 * 顶部为 `+ 新建会话` 入口；主区平铺跨主机的紧凑会话行（默认单行，连接外部主机时双行显示 Host），
 * 悬停在会话行上时于侧栏右侧弹出详情浮窗；底部收起 `Settled` 归档抽屉与页脚设置按钮。
 */

import type { PluginSummary } from "@facet/protocol";
import { AlarmClock, Plus, Settings } from "@facet/ui-primitives/icons";
import { type MouseEvent, memo, useCallback, useEffect, useState } from "react";
import { Button } from "../common/Button.tsx";
import { ConfirmDialog } from "../common/ConfirmDialog.tsx";
import { ListRow } from "../common/ListRow.tsx";
import { PromptDialog } from "../common/PromptDialog.tsx";
import { VirtualScrollArea } from "../common/virtual-scroll-area.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { SHELL_DATA_ATTRS } from "../layout/layout-contract.ts";
import { PaneResizer } from "../panel/pane-resizer.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { useHoverTip } from "../tip.tsx";
import { InboxCard } from "./InboxCard.tsx";
import { isSidebarFilterActive } from "./inbox-filter.ts";
import type { SidebarSettledItem, SidebarTaskCard } from "./inbox-model.ts";
import { SessionHoverCard } from "./SessionHoverCard.tsx";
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
	onAutoRenameSession?: (endpoint: string, path: string) => Promise<void>;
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
	/** 是否已连接至少一台外部主机（开启双行模式显示 Host） */
	hasRemoteHost?: boolean;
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
	onAutoRenameSession,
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
	hasRemoteHost = false,
	settledHeight,
	onSettledHeightChange,
}: SessionSidebarProps) {
	const { t } = useI18n();
	const [sessionMenu, setSessionMenu] = useState<
		{ card: SidebarTaskCard; position: MenuPosition } | undefined
	>(undefined);
	const [pendingDelete, setPendingDelete] = useState<
		{ endpoint: string; file: string; title: string } | undefined
	>(undefined);
	const [isDeleting, setIsDeleting] = useState(false);
	const [deleteError, setDeleteError] = useState<string | undefined>(undefined);
	const [pendingRename, setPendingRename] = useState<
		{ endpoint: string; file: string; title: string } | undefined
	>(undefined);
	const [isRenaming, setIsRenaming] = useState(false);
	const [renameError, setRenameError] = useState<string | undefined>(undefined);
	const [autoRenamingKeys, setAutoRenamingKeys] = useState<ReadonlySet<string>>(() => new Set());
	const filtered = useSidebarFilter(activeCards, settledItems);
	const isFiltered = isSidebarFilterActive(filtered.state);
	const showHostRow = hasRemoteHost || activeCards.some((card) => !card.isLocal);
	const {
		handlers: cardTipHandlers,
		render: renderCardTip,
		hide: hideCardTip,
	} = useHoverTip({ placement: "right", flush: true, delayMs: 280, warmSwitch: true });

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
			hideCardTip();
			onSelectTarget(card.endpoint, card.file, card.cwd);
		},
		[hideCardTip, onSelectTarget],
	);

	const handleSettle = useCallback(
		(card: SidebarTaskCard) => {
			hideCardTip();
			onSettle(card);
		},
		[hideCardTip, onSettle],
	);

	const openSettled = useCallback(
		(item: SidebarSettledItem) => {
			onSelectTarget(item.endpoint, item.file, item.cwd);
		},
		[onSelectTarget],
	);

	const openContextMenu = useCallback(
		(card: SidebarTaskCard, event: MouseEvent<HTMLElement>) => {
			event.preventDefault();
			hideCardTip();
			setSessionMenu({ card, position: menuPositionOf(event) });
		},
		[hideCardTip],
	);
	const closeSessionMenu = useCallback(() => setSessionMenu(undefined), []);

	const liveMenuCard =
		sessionMenu === undefined
			? undefined
			: (activeCards.find((card) => card.key === sessionMenu.card.key) ?? sessionMenu.card);

	const menuSession: SidebarSession | undefined =
		liveMenuCard === undefined
			? undefined
			: {
					path: liveMenuCard.file,
					title: liveMenuCard.title,
					modified: liveMenuCard.updatedAt,
					timeText: liveMenuCard.timeText,
					isRunning: liveMenuCard.attention === "running" || liveMenuCard.attention === "needs_approval",
					bucket: "done",
					project: liveMenuCard.projectName,
					cwd: liveMenuCard.cwd,
					host: liveMenuCard.hostLabel,
					isPinned: liveMenuCard.isPinned,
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
				{(() => {
					const isNewSessionOpen =
						activeKey === undefined &&
						!isAutomationsOpen &&
						!isPluginsOpen &&
						activePluginPage === undefined &&
						!isSettingsOpen;
					return (
						<Button
							variant="ghost"
							size="md"
							className={isNewSessionOpen ? "sb-automations is-open" : "sb-automations"}
							aria-pressed={isNewSessionOpen}
							onClick={onStartNew}
							disabled={!canCreate}
						>
							<Plus size={ICON_SIZE.md} />
							<span>{t("common.newSession")}</span>
						</Button>
					);
				})()}
				{onOpenAutomations === undefined ? null : (
					<Button
						variant="ghost"
						size="md"
						className={isAutomationsOpen ? "sb-automations is-open" : "sb-automations"}
						aria-pressed={isAutomationsOpen}
						onClick={onOpenAutomations}
					>
						<AlarmClock size={ICON_SIZE.md} />
						<span>{t("settings.automations")}</span>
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
				<VirtualScrollArea
					className="sb-queue"
					inset="var(--sidebar-edge)"
					items={filtered.cards}
					estimateSize={showHostRow ? 54 : 36}
					overscan={SIDEBAR_OVERSCAN}
					initialRect={{ width: 0, height: 800 }}
					dynamicHeight
					canvasClassName="sb-canvas inbox-canvas"
					itemClassName={(_card, index) =>
						index === filtered.cards.length - 1
							? "sb-item is-inbox is-last scroll-row"
							: "sb-item is-inbox scroll-row"
					}
					getItemKey={(card) => card.key}
					beforeCanvas={
						filtered.cards.length === 0 ? (
							<p className="sb-empty">{isFiltered ? t("inbox.emptyFiltered") : t("inbox.empty")}</p>
						) : null
					}
					renderItem={(card) => (
						<InboxCard
							card={card}
							isActive={card.key === activeKey}
							showHostRow={showHostRow}
							{...(sessionMenu === undefined
								? {
										hoverHandlers: cardTipHandlers(
											<SessionHoverCard card={card} agentIcon={agentIcons?.get(card.agentId)} />,
										),
									}
								: {})}
							onSelect={openCard}
							onSettle={handleSettle}
							onContextMenu={openContextMenu}
						/>
					)}
				/>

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
					onRename={() => {
						setRenameError(undefined);
						setPendingRename({
							endpoint: sessionMenu.card.endpoint,
							file: sessionMenu.card.file,
							title: menuSession.title,
						});
					}}
					onAutoRename={
						onAutoRenameSession === undefined
							? undefined
							: async (path) => {
									const key = sessionMenu.card.key;
									setAutoRenamingKeys((current) => {
										const next = new Set(current);
										next.add(key);
										return next;
									});
									try {
										await onAutoRenameSession(sessionMenu.card.endpoint, path);
									} finally {
										setAutoRenamingKeys((current) => {
											const next = new Set(current);
											next.delete(key);
											return next;
										});
									}
								}
					}
					isAutoRenaming={autoRenamingKeys.has(sessionMenu.card.key)}
					onDelete={() => {
						setDeleteError(undefined);
						setPendingDelete({
							endpoint: sessionMenu.card.endpoint,
							file: sessionMenu.card.file,
							title: sessionMenu.card.title,
						});
					}}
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

			<PromptDialog
				open={pendingRename !== undefined}
				title={t("sidebar.renameSessionTitle")}
				initialValue={pendingRename?.title ?? ""}
				placeholder={t("sidebar.sessionName")}
				confirmLabel={t("common.rename")}
				maxLength={128}
				busy={isRenaming}
				error={renameError}
				onCancel={() => {
					setPendingRename(undefined);
					setRenameError(undefined);
				}}
				onConfirm={(raw) => {
					const target = pendingRename;
					if (target === undefined) {
						return;
					}
					const trimmed = raw.trim();
					setIsRenaming(true);
					setRenameError(undefined);
					void (
						onRenameSession?.(target.endpoint, target.file, trimmed.length > 0 ? trimmed : undefined) ??
						Promise.resolve()
					)
						.then(() => {
							setPendingRename(undefined);
						})
						.catch((failure: unknown) => {
							setRenameError(failure instanceof Error ? failure.message : String(failure));
						})
						.finally(() => {
							setIsRenaming(false);
						});
				}}
			/>

			<ConfirmDialog
				open={pendingDelete !== undefined}
				tone="danger"
				title={t("sidebar.deleteSessionTitle")}
				description={t("sidebar.deleteSessionBody", {
					title: pendingDelete?.title || t("sidebar.untitled"),
				})}
				confirmLabel={t("common.delete")}
				busy={isDeleting}
				error={deleteError}
				onCancel={() => {
					setPendingDelete(undefined);
					setDeleteError(undefined);
				}}
				onConfirm={() => {
					const target = pendingDelete;
					if (target === undefined) {
						return;
					}
					setIsDeleting(true);
					setDeleteError(undefined);
					void (onDeleteSession?.(target.endpoint, target.file) ?? Promise.resolve())
						.then(() => {
							setPendingDelete(undefined);
						})
						.catch((failure: unknown) => {
							setDeleteError(failure instanceof Error ? failure.message : String(failure));
						})
						.finally(() => {
							setIsDeleting(false);
						});
				}}
			/>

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
			{renderCardTip()}
		</aside>
	);
});
