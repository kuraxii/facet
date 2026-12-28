/**
 * 弹出菜单项原语。
 *
 * 统一承载所有浮层菜单里的单行动作项（包括 `ActionMenu`、芯片下拉、侧栏上下文菜单与工具栏菜单），
 * 几何、悬停、选中与危险色均由 `styles/primitives.css` 决定，业务层不另写菜单项样式。
 */
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";

/** 菜单项语义色档位。 */
export type MenuItemTone = "default" | "danger";

/** 菜单项参数。 */
export interface MenuItemProps extends ButtonHTMLAttributes<HTMLButtonElement> {
	/** 语义色档位，缺省 `default` */
	tone?: MenuItemTone;
	/** 是否处于当前选中态 */
	selected?: boolean;
	/** 额外的业务类名 */
	className?: string;
	ref?: Ref<HTMLButtonElement>;
	children?: ReactNode;
}

/** 弹出菜单里的单个动作项。 */
export function MenuItem({
	tone = "default",
	selected = false,
	type = "button",
	role = "menuitem",
	className,
	children,
	...rest
}: MenuItemProps): ReactNode {
	return (
		<button
			type={type}
			role={role}
			data-tone={tone}
			data-selected={selected ? "true" : undefined}
			className={className === undefined ? "ui-menu-item" : `ui-menu-item ${className}`}
			{...rest}
		>
			{children}
		</button>
	);
}
