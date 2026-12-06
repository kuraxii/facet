/**
 * 悬浮菜单、选区动作条与评论浮层的视口定位与生命周期收敛。
 *
 * 几何位置计算保持纯函数，方便在无 DOM 环境单测；浏览器下的层级栈注册、外点关闭与尺寸重测
 * 收进统一 Hook，避免几个浮层组件重复绑定相同的全局监听。
 */
import { type RefObject, useEffect, useId, useLayoutEffect, useMemo, useState } from "react";
import { mountPageLayer } from "../layer-dom.ts";
import { useModalDepth } from "../modal.tsx";

/** 浮层固定坐标。 */
export interface FloatingPoint {
	/** 视口横坐标 */
	readonly x: number;
	/** 视口纵坐标 */
	readonly y: number;
}

/** 浮层贴边钳位后的 CSS 落点。 */
export interface PlacedPosition {
	readonly left: number;
	readonly top: number;
}

/** `useLayoutEffect` 在服务端渲染时退化为 `useEffect`，避免 SSR 警告。 */
export const useIsomorphicLayoutEffect = typeof document !== "undefined" ? useLayoutEffect : useEffect;

/** 读取 `:root` 上的像素级长度变量；缺失或非数字时回退。 */
export function readRootCssLength(name: string, fallback: number): number {
	if (typeof document === "undefined") {
		return fallback;
	}
	const value = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
	return Number.isFinite(value) ? value : fallback;
}

/** 把从锚点向右下展开的浮层收进视口边距以内。 */
export function clampPopupPoint(
	anchor: FloatingPoint,
	size: { readonly width: number; readonly height: number },
	edge: number,
	viewport: { readonly width: number; readonly height: number },
): PlacedPosition {
	const maxLeft = Math.max(edge, viewport.width - size.width - edge);
	const maxTop = Math.max(edge, viewport.height - size.height - edge);
	return {
		left: Math.max(edge, Math.min(anchor.x, maxLeft)),
		top: Math.max(edge, Math.min(anchor.y, maxTop)),
	};
}

/** 把选区动作条居中贴在锚点上方；上方放不下时自动翻到下方。 */
export function clampSelectionPillPoint(
	anchor: FloatingPoint,
	size: { readonly width: number; readonly height: number },
	edge: number,
	gap: number,
	viewport: { readonly width: number; readonly height: number },
): PlacedPosition {
	const maxLeft = Math.max(edge, viewport.width - size.width - edge);
	const centeredLeft = anchor.x - size.width / 2;
	const aboveTop = anchor.y - size.height - gap;
	const belowTop = anchor.y + gap;
	const maxTop = Math.max(edge, viewport.height - size.height - edge);
	const top = aboveTop >= edge ? aboveTop : Math.min(belowTop, maxTop);
	return {
		left: Math.max(edge, Math.min(centeredLeft, maxLeft)),
		top: Math.max(edge, top),
	};
}

/** 浮层统一的关闭与层级栈接管参数。 */
export interface UseFloatingLayerOptions {
	/** 当前是否显示 */
	readonly open: boolean;
	/** 浮层根节点引用 */
	readonly elementRef: RefObject<HTMLElement | null>;
	/** 层级调试标签 */
	readonly label: string;
	/** 滚动时是否自动关闭（右键菜单需要，输入型浮层保持打开） */
	readonly closeOnScroll: boolean;
	/** 关闭回调 */
	readonly onClose: () => void;
}

/**
 * 把 Portal 浮层接入全局层级栈，并处理外点点击、`resize` 与可选滚动关闭。
 *
 * `Escape` 统一由 `mountPageLayer` 接管，保证只关栈顶一层，不会误伤外层 Modal/抽屉。
 */
export function useFloatingLayer({
	open,
	elementRef,
	label,
	closeOnScroll,
	onClose,
}: UseFloatingLayerOptions): void {
	const modalDepth = useModalDepth();
	const instanceId = useId();
	const layerId = useMemo(() => Symbol(`${label}:${instanceId}`), [instanceId, label]);

	useEffect(() => {
		if (!open) {
			return;
		}
		const unregister = mountPageLayer(
			{
				id: layerId,
				kind: "popup",
				depth: modalDepth + 1,
				onClose,
			},
			elementRef.current,
		);
		const onPointerDown = (event: PointerEvent): void => {
			const node = elementRef.current;
			const target = event.target;
			if (node !== null && target instanceof Node && node.contains(target)) {
				return;
			}
			onClose();
		};
		document.addEventListener("pointerdown", onPointerDown);
		window.addEventListener("resize", onClose);
		if (closeOnScroll) {
			window.addEventListener("scroll", onClose, { passive: true, capture: true });
		}
		return () => {
			unregister();
			document.removeEventListener("pointerdown", onPointerDown);
			window.removeEventListener("resize", onClose);
			if (closeOnScroll) {
				window.removeEventListener("scroll", onClose, { capture: true });
			}
		};
	}, [closeOnScroll, elementRef, layerId, modalDepth, onClose, open]);
}

/** 量出元素真实尺寸并把浮层落点贴边收进当前视口。 */
export function useClampedPopupPosition(
	open: boolean,
	anchor: FloatingPoint | undefined,
	elementRef: RefObject<HTMLElement | null>,
	fallbackEdge: number,
): PlacedPosition | undefined {
	const [placed, setPlaced] = useState<PlacedPosition | undefined>(undefined);

	useIsomorphicLayoutEffect(() => {
		if (!open || anchor === undefined) {
			setPlaced(undefined);
			return;
		}
		const node = elementRef.current;
		if (node === null) {
			return;
		}
		const edge = readRootCssLength("--text-menu-edge", fallbackEdge);
		const rect = node.getBoundingClientRect();
		setPlaced(
			clampPopupPoint(anchor, rect, edge, {
				width: window.innerWidth,
				height: window.innerHeight,
			}),
		);
	}, [anchor, elementRef, fallbackEdge, open]);

	return placed;
}

/**
 * 为非交互容器挂载原生 `contextmenu` 监听，避免在静态容器上直接绑定交互属性。
 */
export function useElementContextMenu(
	elementRef: RefObject<HTMLElement | null>,
	onContextMenu: (event: MouseEvent) => void,
	enabled = true,
): void {
	const handlerRef = useMemo(() => ({ current: onContextMenu }), [onContextMenu]);
	handlerRef.current = onContextMenu;

	useEffect(() => {
		const element = elementRef.current;
		if (!enabled || element === null) {
			return;
		}
		const listener = (event: MouseEvent): void => {
			handlerRef.current(event);
		};
		element.addEventListener("contextmenu", listener);
		return () => element.removeEventListener("contextmenu", listener);
	}, [elementRef, enabled, handlerRef]);
}
