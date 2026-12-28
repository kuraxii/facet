/**
 * 标签页按钮原语。
 *
 * 统一封装 `role="tab"`、`type="button"`、`aria-selected` 与 `data-selected`，供工作区标签栏、
 * 终端标签栏、扩展表单题签与对话大纲刻度共用。
 */
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";

/** 标签页按钮参数。 */
export interface TabButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "role"> {
	/** 是否为当前选中标签 */
	selected?: boolean;
	/** 业务语义类名 */
	className?: string;
	ref?: Ref<HTMLButtonElement>;
	children?: ReactNode;
}

/** 标签页切换按钮。 */
export function TabButton({
	selected,
	type = "button",
	className,
	children,
	...rest
}: TabButtonProps): ReactNode {
	return (
		<button
			type={type}
			role="tab"
			aria-selected={selected}
			data-selected={selected ? "true" : undefined}
			className={className}
			{...rest}
		>
			{children}
		</button>
	);
}
