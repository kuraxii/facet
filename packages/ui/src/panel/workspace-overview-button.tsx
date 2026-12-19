/**
 * 主区顶栏 Overview 按钮与快捷概览浮层。
 *
 * 位于外部分裂打开按钮右侧，点击后弹出工作区工具清单：可直接跳转/打开右侧栏对应功能，
 * 并在 Review 一行展示当前仓库的 `+added −removed` 变更行统计。
 */
import { EllipsisVertical, PanelRightClose, PanelRightOpen, RotateCw, SquareText } from "lucide-react";
import {
	type CSSProperties,
	type KeyboardEvent as ReactKeyboardEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { Badge } from "../common/Badge.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { ListRow } from "../common/ListRow.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { mountPageLayer } from "../layer-dom.ts";
import { pageLayerStack, shouldHandleLayerEscape } from "../layer-stack.ts";
import { useModalDepth } from "../modal.tsx";
import { ICON_SIZE, VISUAL_PX } from "../styles/visual-contract.ts";
import { useHoverTip } from "../tip.tsx";
import { ChromeIconButton } from "./chrome-icon-button.tsx";
import { hasReviewDiffStats, orderOverviewItems, type ReviewOverviewStats } from "./workspace-overview.ts";
import type { WorkspaceTabId, WorkspaceTabItem } from "./workspace-tab-bar.tsx";

/** `WorkspaceOverviewButton` 的参数。 */
export interface WorkspaceOverviewButtonProps {
	/** 工作区可打开的工具列表 */
	readonly items: readonly WorkspaceTabItem[];
	/** 右侧栏当前是否展开 */
	readonly isPanelOpen: boolean;
	/** 当前激活的工具标签 */
	readonly activeTab: WorkspaceTabId | null;
	/** Review 变更统计 */
	readonly reviewStats?: ReviewOverviewStats;
	/** 是否允许从更多操作里切换右侧栏开合 */
	readonly canTogglePanel?: boolean;
	/** 打开并切到指定工作区工具 */
	readonly onOpenTab: (id: WorkspaceTabId) => void;
	/** 打开 Overview 浮层时触发一次按需刷新 */
	readonly onOpenOverview?: () => void;
	/** 显式刷新 Review 变更统计 */
	readonly onRefreshReview?: () => void;
	/** 切换右侧栏开合 */
	readonly onTogglePanel?: () => void;
}

const MENU_EDGE = VISUAL_PX.popover.menuEdge;
const MENU_OFFSET = VISUAL_PX.popover.menuOffset;

/** 按触发按钮右对齐并夹紧进视口范围。 */
function placeMenuBelowRight(anchor: HTMLElement, menu: HTMLElement): { left: number; top: number } {
	const anchorRect = anchor.getBoundingClientRect();
	const rect = menu.getBoundingClientRect();
	return {
		left: Math.max(
			MENU_EDGE,
			Math.min(anchorRect.right - rect.width, window.innerWidth - rect.width - MENU_EDGE),
		),
		top: Math.max(
			MENU_EDGE,
			Math.min(anchorRect.bottom + MENU_OFFSET, window.innerHeight - rect.height - MENU_EDGE),
		),
	};
}

/** 在菜单容器内用方向键循环移动焦点。 */
function handleMenuArrowNavigation(
	event: ReactKeyboardEvent<HTMLDivElement>,
	menu: HTMLDivElement | null,
): void {
	if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") {
		return;
	}
	if (menu === null) {
		return;
	}
	const options = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')];
	if (options.length === 0) {
		return;
	}
	event.preventDefault();
	const active = document.activeElement;
	const index = active instanceof HTMLElement ? options.indexOf(active) : -1;
	const next =
		event.key === "Home"
			? options[0]
			: event.key === "End"
				? options[options.length - 1]
				: options[
						(Math.max(index, 0) + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length
					];
	next?.focus();
}

/** 主区顶栏 Overview 按钮与快捷概览浮层。 */
export function WorkspaceOverviewButton({
	items,
	isPanelOpen,
	activeTab,
	reviewStats,
	canTogglePanel = false,
	onOpenTab,
	onOpenOverview,
	onRefreshReview,
	onTogglePanel,
}: WorkspaceOverviewButtonProps): ReactNode {
	const { t } = useI18n();
	const tip = useHoverTip();
	const depth = useModalDepth();
	const [isOpen, setIsOpen] = useState(false);
	const [moreOpen, setMoreOpen] = useState(false);
	const [placed, setPlaced] = useState<{ left: number; top: number } | undefined>(undefined);
	const [morePlaced, setMorePlaced] = useState<{ left: number; top: number } | undefined>(undefined);

	const triggerRef = useRef<HTMLButtonElement | null>(null);
	const menuRef = useRef<HTMLDivElement | null>(null);
	const moreRef = useRef<HTMLButtonElement | null>(null);
	const moreMenuRef = useRef<HTMLDivElement | null>(null);
	const overviewLayerId = useRef<symbol>(Symbol("workspace-overview"));
	const moreLayerId = useRef<symbol>(Symbol("workspace-overview-more"));

	const orderedItems = useMemo(() => orderOverviewItems(items), [items]);
	const hasActions = onRefreshReview !== undefined || (canTogglePanel && onTogglePanel !== undefined);

	const closeMore = useCallback((restoreFocus: boolean): void => {
		setMoreOpen(false);
		setMorePlaced(undefined);
		if (restoreFocus) {
			moreRef.current?.focus();
		}
	}, []);

	const closeOverview = useCallback((restoreFocus: boolean): void => {
		setMoreOpen(false);
		setMorePlaced(undefined);
		setIsOpen(false);
		setPlaced(undefined);
		if (restoreFocus) {
			triggerRef.current?.focus();
		}
	}, []);

	// 注册 Overview 主浮层到页面层级栈，保证 Esc、外点与模态隔离顺序一致
	useLayoutEffect(() => {
		if (!isOpen) {
			return;
		}
		const unmountLayer = mountPageLayer(
			{
				id: overviewLayerId.current,
				kind: "popup",
				depth,
				onClose: () => closeOverview(true),
			},
			menuRef.current,
		);
		const onPointerDown = (event: PointerEvent): void => {
			if (!pageLayerStack.isTop(overviewLayerId.current)) {
				return;
			}
			const target = event.target;
			if (!(target instanceof Node)) {
				return;
			}
			if (menuRef.current?.contains(target) === true || triggerRef.current?.contains(target) === true) {
				return;
			}
			closeOverview(false);
		};
		const onResize = (): void => closeOverview(false);
		const frame = requestAnimationFrame(() => {
			const menu = menuRef.current;
			if (menu === null) {
				return;
			}
			const preferred =
				activeTab === null
					? undefined
					: menu.querySelector<HTMLElement>(`[data-tab="${activeTab}"]:not(:disabled)`);
			(preferred ?? menu.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)'))?.focus();
		});
		document.addEventListener("pointerdown", onPointerDown);
		window.addEventListener("resize", onResize);
		return () => {
			cancelAnimationFrame(frame);
			document.removeEventListener("pointerdown", onPointerDown);
			window.removeEventListener("resize", onResize);
			unmountLayer();
		};
	}, [activeTab, closeOverview, depth, isOpen]);

	// 注册右上角 `⋮` 二级菜单到更高一层，Esc 时先关掉二级菜单再关 Overview
	useLayoutEffect(() => {
		if (!isOpen || !moreOpen) {
			return;
		}
		const unmountLayer = mountPageLayer(
			{
				id: moreLayerId.current,
				kind: "popup",
				depth: depth + 1,
				onClose: () => closeMore(true),
			},
			moreMenuRef.current,
		);
		const onPointerDown = (event: PointerEvent): void => {
			if (!pageLayerStack.isTop(moreLayerId.current)) {
				return;
			}
			const target = event.target;
			if (!(target instanceof Node)) {
				return;
			}
			if (moreMenuRef.current?.contains(target) === true || moreRef.current?.contains(target) === true) {
				return;
			}
			closeMore(false);
		};
		const onResize = (): void => closeMore(false);
		const frame = requestAnimationFrame(() => {
			moreMenuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
		});
		document.addEventListener("pointerdown", onPointerDown);
		window.addEventListener("resize", onResize);
		return () => {
			cancelAnimationFrame(frame);
			document.removeEventListener("pointerdown", onPointerDown);
			window.removeEventListener("resize", onResize);
			unmountLayer();
		};
	}, [closeMore, depth, isOpen, moreOpen]);

	useLayoutEffect(() => {
		if (!isOpen) {
			setPlaced(undefined);
			return;
		}
		const anchor = triggerRef.current;
		const menu = menuRef.current;
		if (anchor === null || menu === null) {
			return;
		}
		setPlaced(placeMenuBelowRight(anchor, menu));
	}, [isOpen]);

	useLayoutEffect(() => {
		if (!isOpen || !moreOpen) {
			setMorePlaced(undefined);
			return;
		}
		const anchor = moreRef.current;
		const menu = moreMenuRef.current;
		if (anchor === null || menu === null) {
			return;
		}
		setMorePlaced(placeMenuBelowRight(anchor, menu));
	}, [isOpen, moreOpen]);

	// Overview 内数据随会话切换失效时同步收起二级菜单
	useEffect(() => {
		if (!hasActions && moreOpen) {
			setMoreOpen(false);
		}
	}, [hasActions, moreOpen]);

	const onOverviewKeyDown = useCallback(
		(event: ReactKeyboardEvent<HTMLDivElement>): void => {
			if (
				event.key === "Escape" &&
				shouldHandleLayerEscape(pageLayerStack, overviewLayerId.current, event.defaultPrevented)
			) {
				event.preventDefault();
				event.stopPropagation();
				closeOverview(true);
				return;
			}
			handleMenuArrowNavigation(event, menuRef.current);
		},
		[closeOverview],
	);

	const onMoreKeyDown = useCallback(
		(event: ReactKeyboardEvent<HTMLDivElement>): void => {
			if (
				event.key === "Escape" &&
				shouldHandleLayerEscape(pageLayerStack, moreLayerId.current, event.defaultPrevented)
			) {
				event.preventDefault();
				event.stopPropagation();
				closeMore(true);
				return;
			}
			handleMenuArrowNavigation(event, moreMenuRef.current);
		},
		[closeMore],
	);

	const menuStyle =
		placed === undefined
			? undefined
			: ({ left: `${placed.left}px`, top: `${placed.top}px` } as CSSProperties);
	const moreMenuStyle =
		morePlaced === undefined
			? undefined
			: ({ left: `${morePlaced.left}px`, top: `${morePlaced.top}px` } as CSSProperties);

	const showReviewDiff = hasReviewDiffStats(reviewStats);

	return (
		<>
			<ChromeIconButton
				ref={triggerRef}
				className="chrome-overview-btn"
				active={isOpen}
				aria-haspopup="menu"
				aria-expanded={isOpen}
				aria-label={t("panel.overview")}
				{...tip.handlers(t("panel.overview"))}
				onClick={() => {
					if (isOpen) {
						closeOverview(true);
						return;
					}
					setPlaced(undefined);
					setIsOpen(true);
					onOpenOverview?.();
				}}
			>
				<SquareText size={ICON_SIZE.md} />
			</ChromeIconButton>

			{!isOpen
				? null
				: createPortal(
						<div
							ref={menuRef}
							className="chrome-overview-menu"
							role="menu"
							aria-label={t("panel.overview")}
							style={{ ...menuStyle, visibility: placed === undefined ? "hidden" : undefined }}
							onKeyDown={onOverviewKeyDown}
						>
							<div className="chrome-overview-head">
								<span className="chrome-overview-title">{t("panel.overview")}</span>
								{!hasActions ? null : (
									<IconButton
										ref={moreRef}
										variant="ghost"
										size="xs"
										radius="pill"
										className="chrome-overview-more"
										active={moreOpen}
										aria-haspopup="menu"
										aria-expanded={moreOpen}
										aria-label={t("panel.overviewMore")}
										onClick={() => {
											if (moreOpen) {
												closeMore(true);
												return;
											}
											setMorePlaced(undefined);
											setMoreOpen(true);
										}}
									>
										<EllipsisVertical size={ICON_SIZE.sm} />
									</IconButton>
								)}
							</div>
							{orderedItems.map((item) => {
								const isReview = item.id === "changes";
								const isSelected = isPanelOpen && activeTab === item.id;
								return (
									<ListRow
										as="button"
										key={item.id}
										variant="list"
										size="md"
										role="menuitem"
										className="chrome-overview-item"
										data-tab={item.id}
										active={isSelected}
										disabled={item.disabled === true}
										onClick={() => {
											onOpenTab(item.id);
											closeOverview(false);
										}}
									>
										<span className="chrome-overview-icon">{item.icon}</span>
										<span className="chrome-overview-label">{item.label}</span>
										{isReview && showReviewDiff && reviewStats !== undefined ? (
											<span className="chrome-overview-stats">
												<b className="chrome-overview-add">+{reviewStats.added}</b>
												<b className="chrome-overview-del">−{reviewStats.removed}</b>
											</span>
										) : null}
										{item.badge === undefined || item.badge === 0 || item.badge === "" ? null : (
											<Badge>{item.badge}</Badge>
										)}
									</ListRow>
								);
							})}
						</div>,
						document.body,
					)}

			{!isOpen || !moreOpen
				? null
				: createPortal(
						<div
							ref={moreMenuRef}
							className="chrome-open-menu chrome-overview-actions-menu"
							role="menu"
							aria-label={t("panel.overviewMore")}
							style={{ ...moreMenuStyle, visibility: morePlaced === undefined ? "hidden" : undefined }}
							onKeyDown={onMoreKeyDown}
						>
							{onRefreshReview === undefined ? null : (
								<ListRow
									as="button"
									variant="menu"
									role="menuitem"
									className="chrome-open-menu-item"
									onClick={() => {
										closeMore(true);
										onRefreshReview();
									}}
								>
									<RotateCw size={ICON_SIZE.sm} />
									<span className="chrome-open-menu-label">{t("panel.refreshChanges")}</span>
								</ListRow>
							)}
							{!canTogglePanel || onTogglePanel === undefined ? null : (
								<ListRow
									as="button"
									variant="menu"
									role="menuitem"
									className="chrome-open-menu-item"
									onClick={() => {
										closeOverview(false);
										onTogglePanel();
									}}
								>
									{isPanelOpen ? (
										<PanelRightClose size={ICON_SIZE.sm} />
									) : (
										<PanelRightOpen size={ICON_SIZE.sm} />
									)}
									<span className="chrome-open-menu-label">
										{isPanelOpen ? t("panel.collapsePanel") : t("panel.expandPanel")}
									</span>
								</ListRow>
							)}
						</div>,
						document.body,
					)}

			{tip.render()}
		</>
	);
}
