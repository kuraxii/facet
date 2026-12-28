/**
 * 面板与列表里的统一状态提示原语（空态、读取提示、错误提示）。
 *
 * 收口各处重复的 `.chg-note` / `.panel-empty` / `git.module.css` `.note` 风格，
 * 用 `data-tone` 与 `data-align` 表达语义，样式统一在 `styles/primitives.css`。
 */
import type { HTMLAttributes, ReactNode } from "react";

/** 提示语义色调。 */
export type StateNoteTone = "muted" | "error";

/** 提示文本对齐方式。 */
export type StateNoteAlign = "start" | "center";

/** 状态提示组件的参数。 */
export interface StateNoteProps extends HTMLAttributes<HTMLParagraphElement> {
	/** 语义色调，缺省 `"muted"` */
	tone?: StateNoteTone;
	/** 对齐方式，缺省 `"start"` */
	align?: StateNoteAlign;
	/** 可选的行内操作控件（如重试按钮） */
	action?: ReactNode;
}

/** 统一的状态提示段落。 */
export function StateNote({
	tone = "muted",
	align = "start",
	action,
	className,
	children,
	...rest
}: StateNoteProps): ReactNode {
	const classes = className === undefined ? "ui-state-note" : `ui-state-note ${className}`;
	return (
		<p className={classes} data-tone={tone} data-align={align} {...rest}>
			{children}
			{action === undefined || action === null ? null : (
				<span className="ui-state-note-action">{action}</span>
			)}
		</p>
	);
}
