/**
 * 语义状态圆点。
 *
 * 统一模型探测、MCP 状态、自动化运行记录等处的圆点指示，不再在各样式表里各写一套尺寸与配色。
 */
import type { HTMLAttributes, ReactNode } from "react";

/** 状态圆点的语义色档位。 */
export type StatusDotTone = "ok" | "run" | "accent" | "warn" | "err" | "muted" | "off";

/** 状态圆点的参数。 */
export interface StatusDotProps extends HTMLAttributes<HTMLElement> {
	/** 语义色档位，缺省 `ok` */
	tone?: StatusDotTone;
	/** 是否播放脉动呼吸动效（进行中态） */
	pulse?: boolean;
	/** 额外的业务类名 */
	className?: string;
}

/** 语义状态圆点。 */
export function StatusDot({
	tone = "ok",
	pulse = false,
	className,
	role,
	...rest
}: StatusDotProps): ReactNode {
	const base = pulse ? "ui-status-dot is-pulse" : "ui-status-dot";
	return (
		<i
			className={className === undefined ? base : `${base} ${className}`}
			data-tone={tone}
			role={role}
			aria-hidden={role === undefined ? true : undefined}
			{...rest}
		/>
	);
}
