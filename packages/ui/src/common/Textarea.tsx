/**
 * 多行文本框。
 *
 * 统一所有表单与弹窗里的多行输入（简介、环境变量、JSON 导入、提示词、提交说明、扩展编辑）：
 * 复用 `.ui-input` 的语义底色/边框/禁用/校验态，固定关闭原生 `resize` 角标并挂 `scroll-y`
 * 使用自定义细滚动条；缺省按内容自适应高度（`field-sizing: content`），需要由外层容器撑满时
 * 传 `autoSize={false}`。多行富文本输入区（`.composer`）不套这一层。
 */
import type { ReactNode, Ref, TextareaHTMLAttributes } from "react";
import type { InputVariant } from "./Input.tsx";

/** 多行文本框的参数。 */
export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
	/** 视觉变体：`ghost` 用于已经嵌在带框容器里的多行编辑区 */
	variant?: InputVariant;
	/** 是否按内容自动增高（`field-sizing: content`），缺省 `true` */
	autoSize?: boolean;
	/** 校验失败：边框转错误色，不改文字 */
	invalid?: boolean;
	/** 额外的业务类名 */
	className?: string;
	ref?: Ref<HTMLTextAreaElement>;
}

/** 多行文本框。 */
export function Textarea({
	variant = "default",
	autoSize = true,
	invalid = false,
	className,
	...rest
}: TextareaProps): ReactNode {
	const classes =
		className === undefined ? "ui-input ui-textarea scroll-y" : `ui-input ui-textarea scroll-y ${className}`;
	return (
		<textarea
			data-variant={variant}
			data-autosize={autoSize ? "true" : undefined}
			data-invalid={invalid ? "true" : undefined}
			className={classes}
			aria-invalid={invalid ? true : undefined}
			{...rest}
		/>
	);
}
