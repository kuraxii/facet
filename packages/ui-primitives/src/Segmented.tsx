/**
 * 分段互斥选择器原语。
 *
 * 统一承载「多选一」的切换控件（发送键位、主题模式、排期方式与筛选胶囊等），
 * 暴露标准 `radiogroup` / `radio` 语义与方向键 roving focus；`bar` 变体自带跟随选中项
 * 平滑滑动的底层滑块（首帧静默落位、后续切换按实际宽高插值），外观由 `styles/primitives.css` 决定。
 */
import {
	type CSSProperties,
	type KeyboardEvent,
	type ReactNode,
	useCallback,
	useLayoutEffect,
	useRef,
	useState,
} from "react";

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

/** 滑块几何快照（相对 `radiogroup` 容器内边距盒）。 */
interface ThumbRect {
	readonly left: number;
	readonly top: number;
	readonly width: number;
	readonly height: number;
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
	const groupRef = useRef<HTMLDivElement | null>(null);
	const refs = useRef<(HTMLButtonElement | null)[]>([]);
	const hasMeasuredRef = useRef(false);
	const [thumb, setThumb] = useState<ThumbRect | null>(null);
	const [animated, setAnimated] = useState(false);

	const activeIndex = Math.max(
		0,
		options.findIndex((item) => item.value === value),
	);

	const measureThumb = useCallback(() => {
		if (variant !== "bar") {
			setThumb(null);
			return;
		}
		const target = refs.current[activeIndex];
		if (target === null || target === undefined || target.offsetWidth === 0) {
			setThumb(null);
			return;
		}
		const next: ThumbRect = {
			left: target.offsetLeft,
			top: target.offsetTop,
			width: target.offsetWidth,
			height: target.offsetHeight,
		};
		setThumb((prev) =>
			prev !== null &&
			prev.left === next.left &&
			prev.top === next.top &&
			prev.width === next.width &&
			prev.height === next.height
				? prev
				: next,
		);
		if (hasMeasuredRef.current) {
			setAnimated(true);
		} else {
			hasMeasuredRef.current = true;
		}
	}, [activeIndex, variant]);

	useLayoutEffect(() => {
		measureThumb();
		if (variant !== "bar" || typeof ResizeObserver === "undefined") {
			return;
		}
		const group = groupRef.current;
		if (group === null) {
			return;
		}
		const observer = new ResizeObserver(measureThumb);
		observer.observe(group);
		return () => observer.disconnect();
	}, [measureThumb, variant]);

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

	const thumbStyle =
		thumb === null
			? undefined
			: ({
					"--seg-x": `${thumb.left}px`,
					"--seg-y": `${thumb.top}px`,
					"--seg-w": `${thumb.width}px`,
					"--seg-h": `${thumb.height}px`,
				} as CSSProperties);

	return (
		<div
			ref={groupRef}
			role="radiogroup"
			aria-label={ariaLabel}
			aria-disabled={disabled || undefined}
			data-variant={variant}
			data-size={size}
			data-has-thumb={thumb !== null ? "true" : undefined}
			className={className === undefined ? "ui-segmented" : `ui-segmented ${className}`}
		>
			{thumb === null ? null : (
				<span
					className="ui-segmented-thumb"
					aria-hidden="true"
					data-animated={animated ? "true" : undefined}
					style={thumbStyle}
				/>
			)}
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
