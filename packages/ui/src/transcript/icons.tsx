/**
 * 界面用的操作图标。统一 20x20 实心路径（`fill="currentColor"`），尺寸由调用处给。
 */
import type { SVGProps } from "react";
import { ICON_SIZE } from "../styles/visual-contract.ts";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function FilledSvg({ size = ICON_SIZE.md, children, ...rest }: IconProps) {
	return (
		<svg
			className="ui-icon"
			width={size}
			height={size}
			viewBox="0 0 20 20"
			fill="currentColor"
			aria-hidden="true"
			{...rest}
		>
			{children}
		</svg>
	);
}

/** 发送。 */
export function SendIcon({ size, ...rest }: IconProps) {
	return (
		<FilledSvg size={size} {...rest}>
			<path d="M9.47 3.97a.75.75 0 0 1 1.06 0l5 5a.75.75 0 1 1-1.06 1.06l-3.72-3.72V16a.75.75 0 0 1-1.5 0V6.31L5.53 10.03a.75.75 0 1 1-1.06-1.06l5-5Z" />
		</FilledSvg>
	);
}

/** 回到底部。 */
export function ArrowDownIcon({ size, ...rest }: IconProps) {
	return (
		<FilledSvg size={size} {...rest}>
			<path d="M10 3.25a.75.75 0 0 1 .75.75v9.69l3.72-3.72a.75.75 0 1 1 1.06 1.06l-5 5a.75.75 0 0 1-1.06 0l-5-5a.75.75 0 1 1 1.06-1.06l3.72 3.72V4a.75.75 0 0 1 .75-.75Z" />
		</FilledSvg>
	);
}

/** 停止：红色圆角方块，外围边界由按钮自己画。 */
export function StopIcon({ size, ...rest }: IconProps) {
	return (
		<FilledSvg size={size} {...rest}>
			<rect x="3.5" y="3.5" width="13" height="13" rx="2.5" fill="var(--status-err-fg)" />
		</FilledSvg>
	);
}
