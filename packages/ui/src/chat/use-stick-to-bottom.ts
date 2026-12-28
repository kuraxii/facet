/**
 * 滚动跟随。
 *
 * 贴底时内容变化自动跟到底部；用户向上滚动后脱离跟随，由界面给出回底入口。
 * 所有回底均为瞬时定位，避免与流式内容增长竞态打断。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { measureStaleRows } from "../transcript/row-measure.ts";
import { onScrollJumpAway } from "../transcript/scroll-settle.ts";

/** 距底部多少像素以内仍算贴底。 */
const PIN_THRESHOLD = 24;

/** 高 DPI 与缩放取整下仍视为紧贴底部的亚像素容差，像素。 */
const BOTTOM_EPSILON = 1.5;

/** 判定 `scrollTop` 确实产生移动的最小阈值，过滤亚像素抖动。 */
const SCROLL_UP_EPSILON = 0.5;

/** 触摸手指向下划动（驱动页面上滚）的最小位移阈值，像素。 */
const TOUCH_SLOP_PX = 2;

/**
 * 尺寸变化停下来多久之后才重新读一次几何，毫秒。
 *
 * 拖窗口 / 拉分隔条时尺寸每帧都在变，每帧读一次 `scrollHeight / scrollTop / clientHeight` 会把
 * 尚未结算的布局逼成同步布局。等手停下来再读一次；中间那点渐隐状态不变也看不出来。
 */
const RESIZE_SETTLE_MS = 150;

/** 切回会话时要恢复的滚动位置。 */
export interface ScrollRestore {
	/** 距内容顶部的像素 */
	readonly top: number;
	/** 保存时是否贴在底部 */
	readonly atBottom: boolean;
}

/** 滚动区两侧还有没有可滚的内容。 */
export interface ScrollEdges {
	/** 顶部还能往上滚 */
	readonly top: boolean;
	/** 底部还能往下滚 */
	readonly bottom: boolean;
}

/** 滚动跟随的句柄。 */
export interface StickToBottom {
	/** 挂到滚动容器上 */
	scrollRef: (node: HTMLDivElement | null) => void;
	/** 滚动容器本身，正文定位与对话导航要用 */
	element: HTMLDivElement | null;
	/** 当前是否贴底 */
	isPinned: boolean;
	/** 两侧是否还有可滚内容：对话视口据此决定边缘渐隐要不要淡入 */
	edges: ScrollEdges;
	/** 回到底部并恢复跟随 */
	scrollToBottom: (behavior?: ScrollBehavior) => void;
}

/** 计算容器当前距底部的像素距离。 */
function distanceFromBottom(element: HTMLElement): number {
	return element.scrollHeight - element.scrollTop - element.clientHeight;
}

/** 容器此刻贴底时 `scrollTop` 的目标值。 */
function bottomTop(element: HTMLElement): number {
	return Math.max(0, element.scrollHeight - element.clientHeight);
}

/**
 * 判断事件命中节点到主滚动容器之间是否存在当前还能往上滚的内层可滚区域。
 *
 * 若内层代码框/思考块自身还没滚到顶，向上滚轮应先由内层消费，不误脱离主栏粘底；
 * 仅在 `scrollTop > 0` 时才读取样式，零开销放行绝大多数常规文本。
 */
function hasScrollableAncestorUp(target: EventTarget | null, boundary: HTMLElement): boolean {
	let node: HTMLElement | null =
		target instanceof HTMLElement ? target : target instanceof Node ? target.parentElement : null;
	while (node !== null && node !== boundary) {
		if (node.scrollTop > 0) {
			const overflowY = window.getComputedStyle(node).overflowY;
			if (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") {
				return true;
			}
		}
		node = node.parentElement;
	}
	return false;
}

/**
 * 跟随滚动容器底部。
 *
 * contentKey 变化时若处于贴底则重新滚到底；resetKey 变化时强制回到贴底，用于切换会话。
 * 容器内容高度变化（图片、代码高亮等异步渲染）时，贴底状态下同样跟到底。
 */
export function useStickToBottom(
	contentKey: unknown,
	resetKey: unknown,
	options: { restore?: (key: unknown) => ScrollRestore | undefined } = {},
): StickToBottom {
	const [element, setElement] = useState<HTMLDivElement | null>(null);
	const restoreRef = useRef(options.restore);
	restoreRef.current = options.restore;
	const pinnedRef = useRef(true);
	/** 最近一次 `onScroll` 或程序写入记录的 `scrollTop`，用于在帧回调前捕捉同步上滚 */
	const lastScrollTopRef = useRef(0);
	/** 上一次 `readGeometry` 或程序写入后的 `scrollTop`，用于判断阈值缓冲带内的滚动方向 */
	const geoScrollTopRef = useRef(0);
	const [isPinned, setIsPinned] = useState(true);
	/** 边缘状态：只在真的翻面时 setState，滚动过程中不产生无谓渲染 */
	const edgesRef = useRef<ScrollEdges>({ top: false, bottom: false });
	const [edges, setEdges] = useState<ScrollEdges>(edgesRef.current);

	const applyEdges = useCallback((next: ScrollEdges) => {
		if (edgesRef.current.top === next.top && edgesRef.current.bottom === next.bottom) {
			return;
		}
		edgesRef.current = next;
		setEdges(next);
	}, []);

	const scrollRef = useCallback((node: HTMLDivElement | null) => {
		setElement(node);
	}, []);

	const applyPinned = useCallback((value: boolean) => {
		if (pinnedRef.current === value) {
			return;
		}
		pinnedRef.current = value;
		setIsPinned(value);
	}, []);

	const syncScrollTop = useCallback((top: number) => {
		lastScrollTopRef.current = top;
		geoScrollTopRef.current = top;
	}, []);

	/** 立即解除自动粘底，防止下一帧流式提交把视口拽回底部。 */
	const breakFollow = useCallback(() => {
		applyPinned(false);
	}, [applyPinned]);

	const jumpToBottom = useCallback(() => {
		if (!element) {
			return;
		}
		const maxTop = bottomTop(element);
		element.scrollTop = maxTop;
		syncScrollTop(maxTop);
	}, [element, syncScrollTop]);

	/**
	 * 合并核验与贴底跟随为单次几何读取（`scrollTop` / `scrollHeight` / `clientHeight`）：
	 * - 用户在 `onScroll` 尚未派发前已完成上滚时立即脱离跟随；
	 * - 若只是底部内容变矮导致浏览器夹小 `scrollTop`（`distance <= BOTTOM_EPSILON`），则保持贴底；
	 * - 仍处于贴底态且未紧贴底部时直接写 `scrollTop = maxTop`，不额外回读 DOM。
	 */
	const followBottomIfPinned = useCallback((): void => {
		if (!element || !pinnedRef.current) {
			return;
		}
		const top = element.scrollTop;
		const maxTop = Math.max(0, element.scrollHeight - element.clientHeight);
		const distance = maxTop - top;
		if (top < lastScrollTopRef.current - SCROLL_UP_EPSILON && distance > BOTTOM_EPSILON) {
			breakFollow();
			syncScrollTop(top);
			return;
		}
		if (Math.abs(distance) > SCROLL_UP_EPSILON) {
			element.scrollTop = maxTop;
			syncScrollTop(maxTop);
		}
	}, [element, breakFollow, syncScrollTop]);

	const scrollToBottom = useCallback(
		(behavior: ScrollBehavior = "auto") => {
			if (!element) {
				return;
			}
			if (behavior === "smooth") {
				// 起跳前把离屏脏行量准，避免 content-visibility 估算高度导致落点偏离底部
				measureStaleRows(element);
			}
			applyPinned(true);
			jumpToBottom();
		},
		[element, applyPinned, jumpToBottom],
	);

	// 切换会话时恢复保存的位置；没有记录或原来贴底时回到贴底
	useLayoutEffect(() => {
		const saved = restoreRef.current?.(resetKey);
		if (saved !== undefined && !saved.atBottom && element !== null) {
			applyPinned(false);
			element.scrollTop = saved.top;
			syncScrollTop(element.scrollTop);
			return;
		}
		applyPinned(true);
		jumpToBottom();
	}, [resetKey, element, applyPinned, jumpToBottom, syncScrollTop]);

	// 内容变化时跟随：有内容包裹层且支持 ResizeObserver 时交由其在布局后绘制前跟底，
	// 避免流式每 token 触发同步 scrollHeight 回流；仅在缺省降级时才在此同步跟底。
	// biome-ignore lint/correctness/useExhaustiveDependencies: 内容标识只作降级跟随信号，不参与计算
	useLayoutEffect(() => {
		if (element === null || (element.firstElementChild !== null && typeof ResizeObserver === "function")) {
			return;
		}
		followBottomIfPinned();
	}, [contentKey, element, followBottomIfPinned]);

	useEffect(() => {
		if (!element) {
			return;
		}
		/** 排着的几何帧：同一帧里的多次滚动事件只读一次 */
		let frame = 0;
		const readGeometry = (): void => {
			frame = 0;
			const top = element.scrollTop;
			const distance = element.scrollHeight - top - element.clientHeight;
			applyEdges({ top: top > PIN_THRESHOLD, bottom: distance > PIN_THRESHOLD });
			const geoDelta = top - geoScrollTopRef.current;
			geoScrollTopRef.current = top;
			lastScrollTopRef.current = top;
			if (distance <= BOTTOM_EPSILON) {
				applyPinned(true);
				return;
			}
			if (distance > PIN_THRESHOLD) {
				applyPinned(false);
				return;
			}
			// 在 (BOTTOM_EPSILON, PIN_THRESHOLD] 缓冲带内按方向滞后判定，避免刚往上划几像素就被吸回底部
			if (geoDelta > SCROLL_UP_EPSILON) {
				applyPinned(true);
			} else if (geoDelta < -SCROLL_UP_EPSILON) {
				applyPinned(false);
			}
		};
		const scheduleRead = (): void => {
			if (frame === 0) {
				frame = requestAnimationFrame(readGeometry);
			}
		};
		const onScroll = (): void => {
			const top = element.scrollTop;
			const movedUp = top < lastScrollTopRef.current - SCROLL_UP_EPSILON;
			lastScrollTopRef.current = top;
			// 仅在贴底期间检测到向上位移才同步读距底距离，其余滚动不额外触发布局
			if (movedUp && pinnedRef.current && distanceFromBottom(element) > BOTTOM_EPSILON) {
				breakFollow();
			}
			scheduleRead();
		};
		const onWheel = (event: WheelEvent): void => {
			if (event.deltaY < 0 && element.scrollTop > 0 && !hasScrollableAncestorUp(event.target, element)) {
				breakFollow();
			}
		};
		let touchStartY: number | null = null;
		const onTouchStart = (event: TouchEvent): void => {
			touchStartY = event.touches.length === 1 ? (event.touches[0]?.clientY ?? null) : null;
		};
		const onTouchMove = (event: TouchEvent): void => {
			if (touchStartY === null || event.touches.length !== 1) {
				return;
			}
			const currentY = event.touches[0]?.clientY;
			if (
				currentY !== undefined &&
				currentY - touchStartY > TOUCH_SLOP_PX &&
				element.scrollTop > 0 &&
				!hasScrollableAncestorUp(event.target, element)
			) {
				breakFollow();
				touchStartY = null;
			}
		};
		element.addEventListener("scroll", onScroll, { passive: true });
		element.addEventListener("wheel", onWheel, { passive: true });
		element.addEventListener("touchstart", onTouchStart, { passive: true });
		element.addEventListener("touchmove", onTouchMove, { passive: true });
		const stopJumpWatch = onScrollJumpAway(element, breakFollow);
		const content = element.firstElementChild;
		let settleTimer = 0;
		const scheduleSettledRead = (): void => {
			window.clearTimeout(settleTimer);
			settleTimer = window.setTimeout(readGeometry, RESIZE_SETTLE_MS);
		};
		const observer = new ResizeObserver(() => {
			followBottomIfPinned();
			scheduleSettledRead();
		});
		if (content) {
			observer.observe(content);
		}
		observer.observe(element);
		// 刚挂上时先量一次基线，之后都走帧批处理
		readGeometry();
		return () => {
			if (frame !== 0) {
				cancelAnimationFrame(frame);
				frame = 0;
			}
			window.clearTimeout(settleTimer);
			stopJumpWatch();
			element.removeEventListener("scroll", onScroll);
			element.removeEventListener("wheel", onWheel);
			element.removeEventListener("touchstart", onTouchStart);
			element.removeEventListener("touchmove", onTouchMove);
			observer.disconnect();
		};
	}, [element, applyEdges, applyPinned, breakFollow, followBottomIfPinned]);

	return { scrollRef, element, isPinned, edges, scrollToBottom };
}
