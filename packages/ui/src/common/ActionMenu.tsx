/**
 * 锚点定位的 `⋯` 更多操作弹出菜单。
 *
 * 统一承载卡片右上角的次级动作列表：通过 Portal 挂到 `document.body`、接入 `pageLayerStack`
 * 与 `useOverlayPresence` 进出场动效，使用 CSS Anchor Positioning 贴合触发器右缘并在下方不足时自动上翻。
 */
import { MoreHorizontal } from "lucide-react";
import {
	type CSSProperties,
	Fragment,
	type ReactNode,
	useCallback,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { mountPageLayer } from "../layer-dom.ts";
import { pageLayerStack, shouldHandleLayerEscape } from "../layer-stack.ts";
import { useModalDepth } from "../modal.tsx";
import { useOverlayPresence } from "../overlay-presence.ts";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { IconButton } from "./IconButton.tsx";

/** 弹出菜单里的单个动作项。 */
export interface ActionMenuItem {
	/** 稳定键 */
	id: string;
	/** 显示文字 */
	label: string;
	/** 前置图标 */
	icon?: ReactNode;
	/** 危险操作（删除等）使用错误语义色 */
	tone?: "default" | "danger";
	/** 在该项上方显示一条分隔线 */
	dividerBefore?: boolean;
	/** 是否禁用 */
	disabled?: boolean;
	/** 点击触发 */
	onSelect: () => void;
}

/** 锚点更多操作菜单的参数。 */
export interface ActionMenuProps {
	/** 用于派生唯一 CSS 锚点名的稳定键 */
	anchorKey: string;
	/** 触发按钮与菜单的可访问名 */
	ariaLabel: string;
	/** 菜单项列表；为空时不渲染触发器 */
	items: readonly ActionMenuItem[];
	/** 额外的菜单容器类名 */
	menuClassName?: string;
}

/** 锚点定位的 `⋯` 更多操作菜单。 */
export function ActionMenu({ anchorKey, ariaLabel, items, menuClassName }: ActionMenuProps): ReactNode {
	const depth = useModalDepth();
	const [isOpen, setIsOpen] = useState(false);
	const presence = useOverlayPresence(isOpen, "--dur-fast");
	const triggerRef = useRef<HTMLButtonElement>(null);
	const menuRef = useRef<HTMLDivElement>(null);
	const layerIdRef = useRef<symbol>(Symbol(`action-menu-${anchorKey}`));

	const close = useCallback((restoreFocus: boolean): void => {
		setIsOpen(false);
		if (restoreFocus) {
			triggerRef.current?.focus();
		}
	}, []);

	useLayoutEffect(() => {
		if (!isOpen) {
			return;
		}
		const unmountLayer = mountPageLayer(
			{
				id: layerIdRef.current,
				kind: "popup",
				depth,
				onClose: () => close(true),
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
			if (menuRef.current?.contains(target) === true || triggerRef.current?.contains(target) === true) {
				return;
			}
			close(false);
		};
		document.addEventListener("pointerdown", onDocumentPointerDown);
		return () => {
			document.removeEventListener("pointerdown", onDocumentPointerDown);
			unmountLayer();
		};
	}, [close, depth, isOpen]);

	if (items.length === 0) {
		return null;
	}

	const safeAnchor = `--ui-action-menu-${anchorKey.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
	const triggerStyle = { anchorName: safeAnchor } as CSSProperties;
	const menuStyle = { positionAnchor: safeAnchor } as CSSProperties;
	const classes =
		menuClassName === undefined ? "ui-action-menu menu-pop" : `ui-action-menu menu-pop ${menuClassName}`;

	const menuNode = presence.mounted ? (
		<div
			ref={menuRef}
			role="menu"
			aria-label={ariaLabel}
			className={classes}
			data-closing={presence.closing ? "true" : undefined}
			style={menuStyle}
			onKeyDown={(event) => {
				if (
					event.key === "Escape" &&
					shouldHandleLayerEscape(pageLayerStack, layerIdRef.current, event.defaultPrevented)
				) {
					event.preventDefault();
					event.stopPropagation();
					close(true);
				}
			}}
		>
			{items.map((item, index) => (
				<Fragment key={item.id}>
					{item.dividerBefore && index > 0 ? <hr className="ui-action-menu-divider" /> : null}
					<button
						type="button"
						role="menuitem"
						disabled={item.disabled}
						className={item.tone === "danger" ? "ui-action-menu-item is-danger" : "ui-action-menu-item"}
						onClick={() => {
							close(false);
							item.onSelect();
						}}
					>
						{item.icon}
						<span className="ui-action-menu-label">{item.label}</span>
					</button>
				</Fragment>
			))}
		</div>
	) : null;

	return (
		<>
			<IconButton
				ref={triggerRef}
				size="sm"
				active={isOpen}
				style={triggerStyle}
				aria-haspopup="menu"
				aria-expanded={isOpen}
				aria-label={ariaLabel}
				onClick={() => setIsOpen((open) => !open)}
			>
				<MoreHorizontal size={ICON_SIZE.md} />
			</IconButton>
			{menuNode === null || typeof document === "undefined" ? null : createPortal(menuNode, document.body)}
		</>
	);
}
