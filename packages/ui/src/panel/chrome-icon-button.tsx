/**
 * 顶栏与面板头部共用的圆形图标按钮。
 *
 * 统一走 `IconButton` 原语：ghost 变体、默认圆角方形（`radius-md`），尺寸默认 `sm`，
 * 并附带 `.chrome-toggle` 类名供顶栏样式命中。各处不再重复写 variant / radius /
 * chrome-toggle 这几项；窗口右上角三个系统按钮不走这里，仍是正圆。
 */
import type { ReactNode } from "react";
import { IconButton, type IconButtonProps } from "../common/IconButton.tsx";

/** 圆形顶栏图标按钮参数：variant 与 radius 由本组件固定。 */
export type ChromeIconButtonProps = Omit<
	IconButtonProps,
	"variant" | "radius" | "aria-label" | "aria-labelledby" | "title"
> &
	(
		| { "aria-label": string; title?: string }
		| { "aria-labelledby": string; title?: string }
		| { title: string }
	);

export function ChromeIconButton({ className, ...rest }: ChromeIconButtonProps): ReactNode {
	return (
		<IconButton
			variant="ghost"
			className={className === undefined ? "chrome-toggle" : `chrome-toggle ${className}`}
			{...rest}
		/>
	);
}
