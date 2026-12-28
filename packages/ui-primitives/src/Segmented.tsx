/**
 * 分段互斥选择器原语。
 *
 * 统一承载「多选一」的切换控件（时间预设、排期方式、视图切换与筛选胶囊等），
 * 暴露标准 `radiogroup` / `radio` 语义与方向键 roving focus，外观与尺寸档位由
 * `styles/primitives.css` 决定。
 */
import { type KeyboardEvent, type ReactNode, useRef } from "react";

/** 分段控件视觉变体：`bar` 带轨槽底，`pill` 为独立胶囊组。 */
export type SegmentedVariant = "bar" | "pill";

/** 分段控件尺寸档位。 */
export type SegmentedSize = "sm" | "md";

/** 单个分段的选项描述。 */
export interface SegmentedOption<T extends string> {
	/** 稳定选项值 */
	value: T;
	/** 显示内容 */
	label: ReactNode;
	/** 是否禁用该选项 */
	disabled?: boolean;
	/** 独立可访问名 */
	ariaLabel?: string;
}

/** `Segmented` 参数。 */
export interface SegmentedProps<T extends string> {
	/** 选项清单 */
	options: readonly SegmentedOption<T>[];
	/** 当前选中值 */
	value: T;
	/** 切换选中值回调 */
	onChange: (value: T) => void;
	/** 视觉变体，缺省 `bar` */
	variant?: SegmentedVariant;
	/** 尺寸档位，缺省 `sm` */
	size?: SegmentedSize;
	/** 是否整体禁用 */
	disabled?: boolean;
	/** 分组可访问名 */
	ariaLabel?: string;
	/** 额外的业务类名 */
	className?: string;
	/** 额外透传给每个选项按钮的类名（用于兼容迁移期的布局钩子） */
	itemClassName?: string;
	/** 选中项附加类名 */
	activeItemClassName?: string;
}

/** 渲染 `radiogroup` 分段互斥选择器。 */
export function Segmented<T extends string>({
	options,
	value,
	onChange,
	variant = "bar",
	size = "sm",
	disabled = false,
	ariaLabel,
	className,
	itemClassName,
	activeItemClassName,
}: SegmentedProps<T>): ReactNode {
	const refs = useRef<(HTMLButtonElement | null)[]>([]);
	const activeIndex = Math.max(
		0,
		options.findIndex((item) => item.value === value),
	);

	const handleKeyDown = (index: number, event: KeyboardEvent<HTMLButtonElement>): void => {
		if (disabled || options.length === 0) {
			return;
		}
		let nextIndex: number | undefined;
		if (event.key === "ArrowRight" || event.key === "ArrowDown") {
			nextIndex = (index + 1) % options.length;
		} else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
			nextIndex = (index - 1 + options.length) % options.length;
		} else if (event.key === "Home") {
			nextIndex = 0;
		} else if (event.key === "End") {
			nextIndex = options.length - 1;
		}
		if (nextIndex === undefined) {
			return;
		}
		event.preventDefault();
		const target = options[nextIndex];
		if (target !== undefined && !target.disabled) {
			if (target.value !== value) {
				onChange(target.value);
			}
			refs.current[nextIndex]?.focus();
		}
	};

	return (
		<div
			role="radiogroup"
			aria-label={ariaLabel}
			aria-disabled={disabled || undefined}
			data-variant={variant}
			data-size={size}
			className={className === undefined ? "ui-segmented" : `ui-segmented ${className}`}
		>
			{options.map((option, index) => {
				const selected = option.value === value;
				const itemDisabled = disabled || option.disabled === true;
				const cls = ["ui-segmented-item", itemClassName, selected ? activeItemClassName : undefined]
					.filter((part): part is string => part !== undefined && part.length > 0)
					.join(" ");
				return (
					// biome-ignore lint/a11y/useSemanticElements: 分段控件用按钮实现方向键 roving focus
					<button
						key={option.value}
						ref={(el) => {
							refs.current[index] = el;
						}}
						type="button"
						role="radio"
						aria-checked={selected}
						aria-label={option.ariaLabel}
						tabIndex={index === activeIndex ? 0 : -1}
						disabled={itemDisabled}
						data-selected={selected ? "true" : undefined}
						className={cls}
						onClick={() => {
							if (!itemDisabled && option.value !== value) {
								onChange(option.value);
							}
						}}
						onKeyDown={(event) => handleKeyDown(index, event)}
					>
						{option.label}
					</button>
				);
			})}
		</div>
	);
}
