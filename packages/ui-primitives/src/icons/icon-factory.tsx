/**
 * 20x20 实心路径（`fill="currentColor"`）图标工厂与统一类型。
 *
 * 所有界面图标共用 20x20 `viewBox` 与实心填充路径（零 `stroke`），避免不同渲染尺寸下的
 * 描边缩放断层与亚像素发虚；颜色一律继承父级 `currentColor`。
 */
import type { ComponentType, SVGProps } from "react";
import { ICON_SIZE } from "../visual-contract.ts";

/** 通用图标组件属性。 */
export interface IconProps extends SVGProps<SVGSVGElement> {
	/** 渲染边长（px），建议取自 `ICON_SIZE` */
	size?: number;
}

/** 通用图标组件类型，供导航表、插件图标映射表等消费方引用。 */
export type IconComponent = ComponentType<IconProps>;

function toKebabName(name: string): string {
	return name
		.replace(/([a-z0-9])([A-Z])/g, "$1-$2")
		.replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
		.replace(/([a-zA-Z])(\d)/g, "$1-$2")
		.toLowerCase();
}

interface FilledIconSvgProps extends IconProps {
	iconName: string;
	paths: readonly string[];
	fillRule: "nonzero" | "evenodd";
}

function FilledIconSvg({
	size = ICON_SIZE.md,
	className,
	iconName,
	paths,
	fillRule,
	...rest
}: FilledIconSvgProps) {
	const mergedClass = className === undefined ? "ui-icon" : `ui-icon ${className}`;
	return (
		<svg
			className={mergedClass}
			width={size}
			height={size}
			viewBox="0 0 20 20"
			fill="currentColor"
			data-icon={iconName}
			aria-hidden="true"
			{...rest}
		>
			{paths.map((d, index) => (
				// 静态路径清单顺序恒定
				// biome-ignore lint/suspicious/noArrayIndexKey: 图标路径顺序固定且不可重排
				<path key={index} d={d} fillRule={fillRule} clipRule={fillRule} />
			))}
		</svg>
	);
}

/** 构造一枚 20x20 实心路径图标组件。 */
export function createFilledIcon(
	displayName: string,
	paths: readonly string[],
	fillRule: "nonzero" | "evenodd" = "nonzero",
): IconComponent {
	const iconName = toKebabName(displayName);
	// 仅在模块初始化阶段构造静态图标组件，不会在渲染期间调用
	// biome-ignore lint/correctness/noComponentHookFactories: 模块级图标工厂
	const Icon: IconComponent = (props) => (
		<FilledIconSvg {...props} iconName={iconName} paths={paths} fillRule={fillRule} />
	);
	Icon.displayName = displayName;
	return Icon;
}
