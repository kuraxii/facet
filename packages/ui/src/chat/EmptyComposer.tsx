/**
 * 居中输入区外壳。
 *
 * 欢迎页与空会话共用：`.empty-composer` 提供宽度上限与左对齐，避免外层 `.empty-main`
 * 的居中样式渗进输入域。顶部的草稿选择器由调用方按需传入，输入框本身仍是同一个 `Composer`。
 */
import type { ReactNode } from "react";

export interface EmptyComposerProps {
	/** 输入区上方的附加选择器（欢迎页的 Host / 项目 / Agent 选择） */
	selectors?: ReactNode;
	/** 输入框内容，通常是 `Composer` */
	children: ReactNode;
}

export function EmptyComposer({ selectors, children }: EmptyComposerProps): ReactNode {
	return (
		<div className="empty-composer">
			{selectors}
			{children}
		</div>
	);
}
