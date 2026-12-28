/**
 * 折叠区触发头原语。
 *
 * 统一承载所有展开 / 收起标题按钮（高级设置折叠、消息思考块、工具调用组、文件头等），
 * 自带 `type="button"`、`aria-expanded` 与旋转箭头指示器，外观由 `styles/primitives.css` 决定。
 */
import { ChevronRight } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { ICON_SIZE } from "../styles/visual-contract.ts";

/** 折叠触发头尺寸档位。 */
export type DisclosureSize = "sm" | "md";

/** 折叠触发头参数。 */
export interface DisclosureProps extends ButtonHTMLAttributes<HTMLButtonElement> {
	/** 是否处于展开态 */
	open: boolean;
	/** 高度档位，缺省 `sm` */
	size?: DisclosureSize;
	/** 是否渲染内置旋转箭头指示器，缺省 `true` */
	indicator?: boolean;
	/** 额外的业务类名 */
	className?: string;
	ref?: Ref<HTMLButtonElement>;
	children?: ReactNode;
}

/** 折叠区触发头按钮。 */
export function Disclosure({
	open,
	size = "sm",
	indicator = true,
	type = "button",
	className,
	children,
	...rest
}: DisclosureProps): ReactNode {
	return (
		<button
			type={type}
			aria-expanded={open}
			data-open={open ? "true" : undefined}
			data-size={size}
			className={className === undefined ? "ui-disclosure" : `ui-disclosure ${className}`}
			{...rest}
		>
			{indicator ? <ChevronRight size={ICON_SIZE.sm} className="ui-disclosure-chevron" /> : null}
			{children}
		</button>
	);
}
