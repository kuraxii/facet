/**
 * 滚动容器。
 *
 * Chromium 把滚动条画在容器的内边距里：容器只要有横向内边距，滚动条就跟着离开容器边缘。
 * 占满一整栏的列表（侧栏会话、变更树、设置页正文）因此要把横向留白交给里面的行，自己
 * 只留纵向内边距。
 *
 * 这两个组件把这条约定收成一处：`ScrollArea` 负责滚动行为，`ScrollRow` 负责横向留白。
 * 弹层（命令列表、搜索下拉、项目选择）不在此列：它们的留白要跟着弹层自己的内边距走。
 *
 * 样式见 `styles/base.css` 里的 `.scroll-y` 与 `.scroll-row`。
 */
import type { CSSProperties, HTMLAttributes, ReactNode, Ref } from "react";

/** 滚动容器允许滚动的轴向。 */
export type ScrollAreaAxis = "y" | "x" | "both";

/** 滚动条显示模式：统一细滚动条或隐藏（保留滚动能力）。 */
export type ScrollAreaScrollbar = "thin" | "hidden";

/** 滚动容器的参数。 */
export interface ScrollAreaProps extends HTMLAttributes<HTMLDivElement> {
	/** 允许滚动的轴向，缺省仅纵向滚动 */
	axis?: ScrollAreaAxis;
	/** 滚动条外观模式，缺省使用全仓统一细滚动条 */
	scrollbar?: ScrollAreaScrollbar;
	/** 行相对容器边缘的横向留白，写进 `--scroll-inset`；不传时用容器类自己声明的值 */
	inset?: string;
	/** 是否始终预留纵向滚动条沟槽，缺省预留，滚动条出现时内容不跳动（`axis="x"` 无纵向沟槽） */
	gutter?: boolean;
	ref?: Ref<HTMLDivElement>;
	children?: ReactNode;
}

/** 轴向对应的基础滚动类名。 */
const AXIS_CLASS: Readonly<Record<ScrollAreaAxis, string>> = {
	y: "scroll-y",
	x: "scroll-x",
	both: "scroll-both",
};

/** 通用滚动容器。滚动条贴着容器边缘，纵向与双向默认预留沟槽防止内容左右跳动。 */
export function ScrollArea({
	axis = "y",
	scrollbar = "thin",
	inset,
	gutter = true,
	className,
	style,
	ref,
	...rest
}: ScrollAreaProps) {
	const parts = [AXIS_CLASS[axis]];
	if (scrollbar === "hidden") {
		parts.push("scroll-hidden");
	}
	if (className !== undefined && className.length > 0) {
		parts.push(className);
	}
	const classes = parts.join(" ");
	const disableGutter = !gutter && axis !== "x";
	const hasCustomProps = inset !== undefined || disableGutter;
	const mergedStyle: CSSProperties | undefined =
		!hasCustomProps && style === undefined
			? undefined
			: ({
					...style,
					...(inset === undefined ? {} : { "--scroll-inset": inset }),
					...(disableGutter ? { "--scroll-gutter": "auto" } : {}),
				} as CSSProperties);
	return (
		<div
			ref={ref}
			className={classes}
			{...(mergedStyle === undefined ? {} : { style: mergedStyle })}
			{...rest}
		/>
	);
}

/** 滚动区域里的一行。横向留白取容器的 `--scroll-inset`，右侧扣掉滚动条沟槽。 */
export function ScrollRow({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
	return (
		<div className={className === undefined ? "scroll-row" : `scroll-row ${className}`} {...rest}>
			{children}
		</div>
	);
}
