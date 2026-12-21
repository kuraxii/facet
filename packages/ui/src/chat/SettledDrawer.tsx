/**
 * 侧栏底部的收起区。
 *
 * 默认折叠；展开后每条压为单行标题，点击查阅历史，悬停或聚焦时右侧浮出内嵌的展开（回到活跃
 * 区）按钮，右键打开归档与删除菜单。展开时高度固定（没拖过时用下限那档，不按内容撑开），
 * 上沿的分隔条可以上下拖出高度，把上面的会话队列顶上去，拖过之后按记住的高度（双击分隔条回
 * 到缺省高度）。收起区会长期累积，所以分页：首屏 10 条，底部计数入口每次再露 25 条。已展开
 * 页数与拖出来的高度只存端本地——它们是视口偏好，不是会话事实。
 */
import { Archive, RotateCcw, Trash2 } from "lucide-react";
import {
	type CSSProperties,
	memo,
	type ReactNode,
	useCallback,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { IconButton } from "../common/IconButton.tsx";
import { ListRow } from "../common/ListRow.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { mountPageLayer } from "../layer-dom.ts";
import { pageLayerStack, shouldHandleLayerEscape } from "../layer-stack.ts";
import { LAYOUT_PX } from "../layout/layout-contract.ts";
import { useModalDepth } from "../modal.tsx";
import { ICON_SIZE, VISUAL_PX } from "../styles/visual-contract.ts";
import { ChevronIcon } from "../transcript/chevron.tsx";
import type { SidebarSettledItem } from "./inbox-model.ts";
import { SettledSash } from "./SettledSash.tsx";
import type { MenuPosition } from "./SidebarMenus.tsx";

export interface SettledDrawerProps {
	/** 已收起的条目，由主机定序 */
	items: readonly SidebarSettledItem[];
	/** 当前选中的联合键 */
	activeKey: string | undefined;
	/** 点击查看某条已收起会话 */
	onSelect: (item: SidebarSettledItem) => void;
	/** 点击恢复回活跃 Inbox */
	onReopen: (item: SidebarSettledItem) => void;
	/** 点击归档：冻结并移出侧栏，之后只在设置的归档页里恢复 */
	onArchive?: (item: SidebarSettledItem) => Promise<void> | void;
	/** 点击删除：物理移除会话文件 */
	onDelete?: (item: SidebarSettledItem) => Promise<void> | void;
	/** 展开后的高度；缺省用下限那档 */
	height?: number | undefined;
	/** 拖动上沿分隔条松手时提交高度；双击复位传 undefined（回到缺省高度）；不给时不显示分隔条 */
	onHeightChange?: ((height: number | undefined) => void) | undefined;
}

/** 展开后没拖过时的高度，取拖动下限那一档。 */
const SETTLED_DEFAULT_HEIGHT = LAYOUT_PX.sidebar.settledMinHeight;

/** 首屏露多少条。 */
const FIRST_PAGE = 10;

/** 底部入口每按一次多露多少条。 */
const NEXT_PAGE = 25;

/** 收起区的一行：标题可点，悬停或聚焦时右侧内嵌展开动作，右键打开操作菜单。 */
export interface SettledRowProps {
	/** 这一行对应的会话 */
	item: SidebarSettledItem;
	/** 是不是当前打开着的那一条 */
	isActive: boolean;
	/** 点击查阅历史 */
	onSelect: (item: SidebarSettledItem) => void;
	/** 展开回活跃区 */
	onReopen: (item: SidebarSettledItem) => void;
	/** 归档；不给时不显示这一项 */
	onArchive?: (item: SidebarSettledItem) => Promise<void> | void;
	/** 删除；不给时不显示这一项 */
	onDelete?: (item: SidebarSettledItem) => Promise<void> | void;
}

interface SettledRowMenuProps {
	item: SidebarSettledItem;
	/** 右键光标的初始视口坐标，挂载后按实际菜单尺寸夹进视口 */
	position: MenuPosition;
	onClose: (restoreFocus: boolean) => void;
	onArchive?: (item: SidebarSettledItem) => Promise<void> | void;
	onDelete?: (item: SidebarSettledItem) => Promise<void> | void;
}

/** 收起区右键操作菜单：Portal 到 `document.body` 并接入 `pageLayerStack`，承接归档与删除确认。 */
function SettledRowMenu({ item, position, onClose, onArchive, onDelete }: SettledRowMenuProps): ReactNode {
	const { t } = useI18n();
	const id = useId();
	const depth = useModalDepth();
	const menuRef = useRef<HTMLDivElement>(null);
	const layerIdRef = useRef<symbol>(Symbol(`settled-menu-${id}`));
	const [isDeleting, setIsDeleting] = useState(false);
	const [isBusy, setIsBusy] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);

	useLayoutEffect(() => {
		const menuElement = menuRef.current;
		if (menuElement !== null) {
			// 收起区贴近侧栏底部，空间不足时优先向上翻折，避免菜单超出窗口底边
			const rect = menuElement.getBoundingClientRect();
			const edge = VISUAL_PX.popover.menuEdge;
			if (rect.width > 0 || rect.height > 0) {
				const maxLeft = Math.max(edge, window.innerWidth - rect.width - edge);
				const left = Math.max(edge, Math.min(position.x, maxLeft));
				const fitsBelow = position.y + rect.height <= window.innerHeight - edge;
				const top = fitsBelow
					? Math.max(edge, position.y)
					: Math.max(edge, Math.min(position.y - rect.height, window.innerHeight - rect.height - edge));
				menuElement.style.left = `${left}px`;
				menuElement.style.top = `${top}px`;
			}
		}
		const unmountLayer = mountPageLayer(
			{
				id: layerIdRef.current,
				kind: "popup",
				depth,
				onClose: () => onClose(true),
			},
			menuRef.current,
		);
		const onDocumentPointerDown = (event: PointerEvent): void => {
			if (!pageLayerStack.isTop(layerIdRef.current)) {
				return;
			}
			const target = event.target;
			if (!(target instanceof Node)) {
				return;
			}
			if (menuRef.current?.contains(target) === true) {
				return;
			}
			onClose(false);
		};
		const onScroll = (event: Event): void => {
			const target = event.target;
			if (target instanceof Node && menuRef.current?.contains(target) === true) {
				return;
			}
			onClose(false);
		};
		const frame = requestAnimationFrame(() => {
			menuRef.current?.querySelector<HTMLButtonElement>(".sb-menu-item")?.focus();
		});
		document.addEventListener("pointerdown", onDocumentPointerDown);
		window.addEventListener("scroll", onScroll, { passive: true, capture: true });
		return () => {
			cancelAnimationFrame(frame);
			document.removeEventListener("pointerdown", onDocumentPointerDown);
			window.removeEventListener("scroll", onScroll, { capture: true });
			unmountLayer();
		};
	}, [depth, onClose, position.x, position.y]);

	const run = async (work: () => Promise<void> | void): Promise<void> => {
		setIsBusy(true);
		setError(undefined);
		try {
			await work();
			onClose(false);
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : String(failure));
		} finally {
			setIsBusy(false);
		}
	};

	const menuNode = (
		<div
			ref={menuRef}
			role="menu"
			aria-label={t("sidebar.sessionMenu")}
			className="settled-menu"
			style={{ left: position.x, top: position.y }}
			onContextMenu={(event) => event.preventDefault()}
			onKeyDown={(event) => {
				if (
					event.key === "Escape" &&
					shouldHandleLayerEscape(pageLayerStack, layerIdRef.current, event.defaultPrevented)
				) {
					event.preventDefault();
					event.stopPropagation();
					onClose(true);
				}
			}}
		>
			{isDeleting && onDelete !== undefined ? (
				<div className="sb-confirm">
					<span className="sb-confirm-text">{t("sidebar.deleteSessionHint")}</span>
					<div className="sb-confirm-actions">
						<button
							type="button"
							className="sb-opt-action is-danger"
							disabled={isBusy}
							onClick={() => void run(async () => await onDelete(item))}
						>
							{t("common.delete")}
						</button>
						<button type="button" className="sb-opt-action" onClick={() => setIsDeleting(false)}>
							{t("common.cancel")}
						</button>
					</div>
				</div>
			) : (
				<div className="sb-menu-actions">
					{onArchive === undefined ? null : (
						<button
							type="button"
							role="menuitem"
							className="sb-menu-item settled-menu-item"
							disabled={isBusy}
							onClick={() => void run(async () => await onArchive(item))}
						>
							<Archive size={ICON_SIZE.sm} aria-hidden="true" />
							<span>{t("inbox.archive")}</span>
						</button>
					)}
					{onDelete === undefined ? null : (
						<button
							type="button"
							role="menuitem"
							className="sb-menu-item settled-menu-item is-danger"
							disabled={isBusy}
							onClick={() => setIsDeleting(true)}
						>
							<Trash2 size={ICON_SIZE.sm} aria-hidden="true" />
							<span>{t("common.delete")}</span>
						</button>
					)}
				</div>
			)}
			{error === undefined ? null : <p className="sb-menu-error">{error}</p>}
		</div>
	);

	return typeof document === "undefined" ? menuNode : createPortal(menuNode, document.body);
}

export const SettledRow = memo(function SettledRow({
	item,
	isActive,
	onSelect,
	onReopen,
	onArchive,
	onDelete,
}: SettledRowProps): ReactNode {
	const { t } = useI18n();
	const rowRef = useRef<HTMLButtonElement>(null);
	const [menuPosition, setMenuPosition] = useState<MenuPosition | undefined>(undefined);
	const hasMenu = onArchive !== undefined || onDelete !== undefined;

	const closeMenu = useCallback((restoreFocus: boolean): void => {
		setMenuPosition(undefined);
		if (restoreFocus) {
			rowRef.current?.focus();
		}
	}, []);

	return (
		<li className="settled-item">
			<ListRow
				ref={rowRef}
				as="button"
				size="xs"
				className="settled-main"
				active={isActive}
				onClick={() => onSelect(item)}
				onContextMenu={
					hasMenu
						? (event) => {
								event.preventDefault();
								setMenuPosition({ x: event.clientX, y: event.clientY });
							}
						: undefined
				}
			>
				<span className="settled-title ell">{item.title}</span>
			</ListRow>
			<IconButton
				size="xs"
				className="settled-reopen"
				aria-label={t("inbox.reopen")}
				onClick={() => onReopen(item)}
			>
				<RotateCcw size={ICON_SIZE.sm} />
			</IconButton>
			{hasMenu && menuPosition !== undefined ? (
				<SettledRowMenu
					item={item}
					position={menuPosition}
					onClose={closeMenu}
					onArchive={onArchive}
					onDelete={onDelete}
				/>
			) : null}
		</li>
	);
});

export const SettledDrawer = memo(function SettledDrawer({
	items,
	activeKey,
	onSelect,
	onReopen,
	onArchive,
	onDelete,
	height,
	onHeightChange,
}: SettledDrawerProps): ReactNode {
	const { t } = useI18n();
	const [isOpen, setIsOpen] = useState(false);
	const [visible, setVisible] = useState(FIRST_PAGE);

	if (items.length === 0) {
		return null;
	}

	const shown = items.slice(0, visible);
	// 展开就有一个确定的高度：没拖过时用下限那档，不再按内容撑开，免得从自适应高度起拖时数值对不上
	const effectiveHeight = isOpen ? (height ?? SETTLED_DEFAULT_HEIGHT) : undefined;

	return (
		<section
			className={isOpen ? "settled-drawer is-open" : "settled-drawer"}
			aria-label={t("inbox.settled")}
			style={
				{
					"--settled-height": effectiveHeight === undefined ? undefined : `${effectiveHeight}px`,
				} as CSSProperties
			}
		>
			{effectiveHeight !== undefined && onHeightChange !== undefined ? (
				<SettledSash
					height={effectiveHeight}
					onHeightChange={onHeightChange}
					label={t("sidebar.resizeSettled")}
				/>
			) : null}
			<button
				type="button"
				className="settled-toggle"
				aria-expanded={isOpen}
				onClick={() => setIsOpen((open) => !open)}
			>
				<Archive size={ICON_SIZE.sm} />
				<span className="settled-label">{t("inbox.settled")}</span>
				<span className="settled-count mono">{items.length}</span>
				<ChevronIcon isOpen={isOpen} />
			</button>
			<div className="settled-body">
				<ul className="scroll-y settled-list">
					{shown.map((item) => (
						<SettledRow
							key={item.key}
							item={item}
							isActive={item.key === activeKey}
							onSelect={onSelect}
							onReopen={onReopen}
							onArchive={onArchive}
							onDelete={onDelete}
						/>
					))}
					{items.length > visible ? (
						<li className="settled-item">
							<ListRow
								as="button"
								size="xs"
								className="settled-main settled-more"
								onClick={() => setVisible((current) => current + NEXT_PAGE)}
							>
								<span className="settled-title mono">
									{t("inbox.showMore", { count: Math.min(NEXT_PAGE, items.length - visible) })}
								</span>
								<span className="settled-time mono">
									{visible} / {items.length}
								</span>
							</ListRow>
						</li>
					) : null}
				</ul>
			</div>
		</section>
	);
});
