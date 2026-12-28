/**
 * 胶囊与下拉触发器原语。
 *
 * 保持 `.chip` 及其领域触发器语义独立于 `Button`，默认 `type="button"` 并以 `data-active`
 * 表达激活态；具体外观由现有 `.chip` 或调用方语义类名承担。
 */
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";

/** 胶囊触发器参数。 */
export interface ChipButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
	/** 是否处于选中 / 激活态 */
	active?: boolean;
	/** 语义类名，缺省 `"chip"` */
	className?: string;
	ref?: Ref<HTMLButtonElement>;
	children?: ReactNode;
}

/** 胶囊或下拉菜单触发器按钮。 */
export function ChipButton({
	active = false,
	type = "button",
	className = "chip",
	children,
	...rest
}: ChipButtonProps): ReactNode {
	return (
		<button type={type} data-active={active ? "true" : undefined} className={className} {...rest}>
			{children}
		</button>
	);
}
