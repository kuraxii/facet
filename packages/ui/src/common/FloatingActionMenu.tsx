/**
 * 贴光标弹出的通用动作菜单。
 *
 * 复用 `.text-menu` 与 `ListRow`（`variant="menu"`），通过 Portal 挂到 `document.body` 并接入
 * `mountPageLayer`：保证 `Escape` 只关栈顶、外点与滚动自动收起，同时不受祖先 `overflow`/`contain` 裁剪。
 */
import { type ReactNode, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { VISUAL_PX } from "../styles/visual-contract.ts";
import { useClampedPopupPosition, useFloatingLayer } from "./floating-position.ts";
import { ListRow } from "./ListRow.tsx";

/** 悬浮菜单的单个条目。 */
export interface FloatingActionItem {
	/** 唯一键 */
	readonly id: string;
	/** 菜单项文案 */
	readonly label: string;
	/** 点击该项时执行（执行后菜单自动关闭） */
	readonly onSelect: () => void;
}

/** 贴光标悬浮菜单的参数。 */
export interface FloatingActionMenuProps {
	/** 是否打开 */
	readonly open: boolean;
	/** 光标横坐标 */
	readonly x: number;
	/** 光标纵坐标 */
	readonly y: number;
	/** 菜单项列表（为空时不挂载） */
	readonly items: readonly FloatingActionItem[];
	/** 关闭菜单回调 */
	readonly onClose: () => void;
}

/** 贴光标弹出的动作菜单，接入全局页面层级栈。 */
export function FloatingActionMenu({ open, x, y, items, onClose }: FloatingActionMenuProps): ReactNode {
	const menuRef = useRef<HTMLDivElement>(null);
	const isOpen = open && items.length > 0 && typeof document !== "undefined";
	const anchor = useMemo(() => (isOpen ? { x, y } : undefined), [isOpen, x, y]);

	useFloatingLayer({
		open: isOpen,
		elementRef: menuRef,
		label: "floating-action-menu",
		closeOnScroll: true,
		onClose,
	});

	const placed = useClampedPopupPosition(isOpen, anchor, menuRef, VISUAL_PX.popover.textMenuEdge);

	// 菜单展开后把焦点移到第一项，方便键盘继续操作
	useEffect(() => {
		if (!isOpen) {
			return;
		}
		const frame = requestAnimationFrame(() => {
			menuRef.current?.querySelector("button")?.focus();
		});
		return () => cancelAnimationFrame(frame);
	}, [isOpen]);

	if (!isOpen) {
		return null;
	}

	return createPortal(
		<div
			ref={menuRef}
			className="text-menu"
			role="menu"
			style={{ left: placed?.left ?? x, top: placed?.top ?? y }}
		>
			{items.map((item) => (
				<ListRow
					key={item.id}
					as="button"
					variant="menu"
					size="sm"
					role="menuitem"
					className="text-menu-item"
					onClick={() => {
						onClose();
						item.onSelect();
					}}
				>
					{item.label}
				</ListRow>
			))}
		</div>,
		document.body,
	);
}
