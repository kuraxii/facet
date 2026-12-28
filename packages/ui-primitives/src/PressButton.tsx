/**
 * 无样式交互底座按钮原语。
 *
 * 仅用于内容画布内的非控件点击区（图片预览缩略图、行内引用 mention、Commit 哈希等），
 * 统一保证 `type="button"` 与完整原生属性透传，不附加任何按钮几何样式。
 */
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";

/** 无样式交互按钮参数。 */
export interface PressButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
	/** 领域画布类名 */
	className?: string;
	ref?: Ref<HTMLButtonElement>;
	children?: ReactNode;
}

/** 无样式语义点击区按钮。 */
export function PressButton({ type = "button", className, children, ...rest }: PressButtonProps): ReactNode {
	return (
		<button type={type} className={className} {...rest}>
			{children}
		</button>
	);
}
