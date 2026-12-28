/**
 * 虚拟化滚动容器。
 *
 * 在 `ScrollArea` 上封装 `@tanstack/react-virtual` 的 `useVirtualizer`，收口自有滚动容器的
 * 虚拟列表样板：外层滚动容器 + 总高度画布 + 绝对定位行（`translateY`）。
 *
 * - 定高场景（`dynamicHeight` 默认 `false`）：不绑 `measureElement`，没有逐行 `ResizeObserver`，
 *   总高度在 `estimateSize` 为数字时按纯算术 `items.length * estimateSize` 计算。
 * - 不定高场景（`dynamicHeight={true}`）：为每一项挂上 `data-index` 与 `measureElement`，
 *   让虚拟化器按实测高度修正后续项偏移。
 *
 * 外层统一滚动容器驱动、带 `scrollMargin` 与选区钉住的子级虚拟化（如 `GitPatch`）不在此列，
 * 直接使用 `ScrollArea` + `useVirtualizer`。
 */
import { useVirtualizer } from "@tanstack/react-virtual";
import { type Key, type ReactNode, type Ref, useCallback, useImperativeHandle, useRef } from "react";
import { ScrollArea, type ScrollAreaProps } from "./scroll-area.tsx";

/** 暴露给调用方的虚拟滚动控制句柄。 */
export interface VirtualScrollAreaHandle {
	/** 将指定下标的条目滚动进视口 */
	scrollToIndex: (index: number, options?: { align?: "auto" | "start" | "center" | "end" }) => void;
	/** 强制虚拟化器重新测量条目尺寸 */
	measure: () => void;
	/** 取得底层滚动容器 DOM 节点 */
	getScrollElement: () => HTMLDivElement | null;
}

/** 虚拟化滚动容器的参数。 */
export interface VirtualScrollAreaProps<T> extends Omit<ScrollAreaProps, "children"> {
	/** 要虚拟化渲染的数据列表 */
	items: readonly T[];
	/** 单项预估高度（像素），或按索引返回预估高度的函数 */
	estimateSize: number | ((index: number) => number);
	/** 条目稳定 React key；缺省使用虚拟化器内部 key（索引） */
	getItemKey?: (item: T, index: number) => Key;
	/** 视口外额外预渲染的条目数 */
	overscan?: number;
	/** 首帧尚未量到容器尺寸时的初始可见窗口 */
	initialRect?: { width: number; height: number };
	/** 是否按实测高度动态测量每一项；缺省 `false`（定高纯算术定位） */
	dynamicHeight?: boolean;
	/** 虚拟画布元素标签，缺省 `"div"` */
	canvasAs?: "div" | "ol" | "ul";
	/** 虚拟画布附加类名 */
	canvasClassName?: string;
	/** 单项包装元素标签，缺省 `"div"` */
	itemAs?: "div" | "li";
	/** 单项包装元素类名，支持按条目与索引动态计算 */
	itemClassName?: string | ((item: T, index: number) => string);
	/** 画布之前插入的内容（如空态提示） */
	beforeCanvas?: ReactNode;
	/** 画布之后插入的内容（如触底分页哨兵、加载提示、悬浮提示） */
	afterCanvas?: ReactNode;
	/** 对外暴露的虚拟滚动控制句柄 */
	handleRef?: Ref<VirtualScrollAreaHandle>;
	/** 单项内容渲染函数 */
	renderItem: (item: T, index: number) => ReactNode;
}

/** 把 DOM 节点同步写入 callback ref 或 RefObject。 */
function assignRef<T>(target: Ref<T> | undefined, value: T | null): void {
	if (typeof target === "function") {
		target(value);
	} else if (target !== undefined && target !== null) {
		target.current = value;
	}
}

/** 测量动态高度条目的当前渲染高度。 */
const measureElementHeight = (element: Element): number => element.getBoundingClientRect().height;

/** 基于 `ScrollArea` 的虚拟化列表容器。 */
export function VirtualScrollArea<T>({
	items,
	estimateSize,
	getItemKey,
	overscan,
	initialRect,
	dynamicHeight = false,
	canvasAs = "div",
	canvasClassName,
	itemAs = "div",
	itemClassName,
	beforeCanvas,
	afterCanvas,
	handleRef,
	renderItem,
	ref,
	...scrollProps
}: VirtualScrollAreaProps<T>): ReactNode {
	const scrollRef = useRef<HTMLDivElement | null>(null);
	const externalRef = useRef(ref);
	externalRef.current = ref;
	const itemsRef = useRef(items);
	itemsRef.current = items;
	const estimateSizeRef = useRef(estimateSize);
	estimateSizeRef.current = estimateSize;
	const getItemKeyRef = useRef(getItemKey);
	getItemKeyRef.current = getItemKey;

	// 以下回调全部保持永久稳定引用，避免父组件传内联函数时触发 virtualizer 整表重建或重绑 DOM ref
	const mergedScrollRef = useCallback((node: HTMLDivElement | null) => {
		scrollRef.current = node;
		assignRef(externalRef.current, node);
	}, []);
	const getScrollElement = useCallback(() => scrollRef.current, []);
	const estimateFn = useCallback((index: number) => {
		const estimate = estimateSizeRef.current;
		return typeof estimate === "number" ? estimate : estimate(index);
	}, []);
	const keyFn = useCallback((index: number) => {
		const item = itemsRef.current[index];
		const resolver = getItemKeyRef.current;
		if (resolver !== undefined && item !== undefined) {
			return resolver(item, index);
		}
		return index;
	}, []);

	const virtualizer = useVirtualizer<HTMLDivElement, HTMLElement>({
		count: items.length,
		getScrollElement,
		estimateSize: estimateFn,
		...(overscan === undefined ? {} : { overscan }),
		...(initialRect === undefined ? {} : { initialRect }),
		...(getItemKey === undefined ? {} : { getItemKey: keyFn }),
		...(dynamicHeight ? { measureElement: measureElementHeight } : {}),
	});

	useImperativeHandle(
		handleRef,
		() => ({
			scrollToIndex: (index, options) => {
				virtualizer.scrollToIndex(index, options);
			},
			measure: () => {
				virtualizer.measure();
			},
			getScrollElement: () => scrollRef.current,
		}),
		[virtualizer],
	);

	const virtualItems = virtualizer.getVirtualItems();
	const totalSize =
		items.length === 0
			? 0
			: !dynamicHeight && typeof estimateSize === "number"
				? items.length * estimateSize
				: virtualizer.getTotalSize();

	const CanvasTag = canvasAs;
	const ItemTag = itemAs;

	return (
		<ScrollArea ref={mergedScrollRef} {...scrollProps}>
			{beforeCanvas}
			<CanvasTag className={canvasClassName} style={{ height: totalSize }}>
				{virtualItems.map((virtualItem) => {
					const item = items[virtualItem.index];
					if (item === undefined) {
						return null;
					}
					const className =
						typeof itemClassName === "function" ? itemClassName(item, virtualItem.index) : itemClassName;
					const itemKey = getItemKey !== undefined ? getItemKey(item, virtualItem.index) : virtualItem.key;
					return (
						<ItemTag
							key={itemKey}
							className={className}
							{...(dynamicHeight ? { "data-index": virtualItem.index, ref: virtualizer.measureElement } : {})}
							style={{ transform: `translateY(${virtualItem.start}px)` }}
						>
							{renderItem(item, virtualItem.index)}
						</ItemTag>
					);
				})}
			</CanvasTag>
			{afterCanvas}
		</ScrollArea>
	);
}
