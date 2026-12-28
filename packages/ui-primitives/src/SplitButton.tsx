/**
 * 拆分按钮容器原语。
 *
 * 由外层统一承担高度、外边框、外缘圆角与 `overflow: hidden` 裁切；内部并排的
 * `Button` / `IconButton` 自动复位边框与圆角，消除内侧拼缝处的双层圆角与悬停缺口。
 *
 * 样式见 `styles/primitives.css` 里的 `.ui-split-btn`。
 */
import type { HTMLAttributes, Ref } from "react";

/** 拆分按钮外观变体。 */
export type SplitButtonVariant = "outline" | "ghost" | "primary";

/** 拆分按钮高度档位（对应 `--control-xs` / `--control-sm` / `--control-md`）。 */
export type SplitButtonSize = "xs" | "sm" | "md";

/** 拆分按钮外缘圆角档位（对应 `--radius-md` / `--radius-pill`）。 */
export type SplitButtonRadius = "md" | "pill";

/** 拆分按钮容器的参数。 */
export interface SplitButtonProps extends HTMLAttributes<HTMLDivElement> {
	/** 外观变体，缺省 `"outline"` */
	variant?: SplitButtonVariant;
	/** 高度档位，缺省 `"sm"` */
	size?: SplitButtonSize;
	/** 外缘圆角档位，缺省 `"md"` */
	radius?: SplitButtonRadius;
	/** 关联下拉菜单是否展开（`outline` / `ghost` 变体展开时保持边框高亮） */
	open?: boolean;
	ref?: Ref<HTMLDivElement>;
}

/** 拆分按钮组容器。 */
export function SplitButton({
	variant = "outline",
	size = "sm",
	radius = "md",
	open = false,
	role = "group",
	className,
	ref,
	...rest
}: SplitButtonProps) {
	const classes = className === undefined ? "ui-split-btn" : `ui-split-btn ${className}`;
	return (
		<div
			ref={ref}
			role={role}
			data-variant={variant}
			data-size={size}
			data-radius={radius}
			data-open={open ? "true" : undefined}
			className={classes}
			{...rest}
		/>
	);
}
