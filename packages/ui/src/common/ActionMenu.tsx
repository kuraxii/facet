/**
 * 锚点定位的 `⋯` 更多操作弹出菜单。
 *
 * 统一承载卡片右上角的次级动作列表：通过 Portal 挂到 `document.body`、接入 `pageLayerStack`
 * 与 `useOverlayPresence` 进出场动效，使用 CSS Anchor Positioning 贴合触发器右缘并在下方不足时自动上翻。
 */
import { MoreHorizontal } from "lucide-react";
import { type CSSProperties, Fragment, type ReactNode, useCallback, useRef, useState } from "react";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { IconButton } from "./IconButton.tsx";
import { MenuItem } from "./MenuItem.tsx";
import { Popover } from "./Popover.tsx";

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
	const [isOpen, setIsOpen] = useState(false);
	const triggerRef = useRef<HTMLButtonElement>(null);

	const close = useCallback((restoreFocus: boolean): void => {
		setIsOpen(false);
		if (restoreFocus) {
			triggerRef.current?.focus();
		}
	}, []);

	if (items.length === 0) {
		return null;
	}

	const safeAnchor = `--ui-action-menu-${anchorKey.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
	const triggerStyle = { anchorName: safeAnchor } as CSSProperties;
	const classes = menuClassName === undefined ? "ui-action-menu" : `ui-action-menu ${menuClassName}`;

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
			<Popover
				open={isOpen}
				onClose={close}
				triggerRef={triggerRef}
				anchorName={safeAnchor}
				layerName={`action-menu-${anchorKey}`}
				role="menu"
				aria-label={ariaLabel}
				className={classes}
			>
				{items.map((item, index) => (
					<Fragment key={item.id}>
						{item.dividerBefore && index > 0 ? <hr className="ui-action-menu-divider" /> : null}
						<MenuItem
							tone={item.tone === "danger" ? "danger" : "default"}
							disabled={item.disabled}
							onClick={() => {
								close(false);
								item.onSelect();
							}}
						>
							{item.icon}
							<span className="ui-action-menu-label">{item.label}</span>
						</MenuItem>
					</Fragment>
				))}
			</Popover>
		</>
	);
}
