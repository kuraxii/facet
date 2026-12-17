/**
 * 滚动跟随。
 *
 * 贴底时内容变化自动跟到底部；用户向上滚动后脱离跟随，由界面给出回底入口。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "../styles/reduced-motion.ts";
import { measureStaleRows } from "../transcript/row-measure.ts";
import { markScrollSettling, onScrollJumpAway } from "../transcript/scroll-settle.ts";

/** 距底部多少像素以内仍算贴底。 */
const PIN_THRESHOLD = 24;

/** 高 DPI 与缩放取整下仍视为紧贴底部的亚像素容差，像素。 */
const BOTTOM_EPSILON = 1.5;

/** 判定 `scrollTop` 确实产生移动的最小阈值，过滤亚像素抖动。 */
const SCROLL_UP_EPSILON = 0.5;

/** 触摸手指向下划动（驱动页面上滚）的最小位移阈值，像素。 */
const TOUCH_SLOP_PX = 2;

/** 平滑回底的最长飞行时长，毫秒；动画按距离插值，超过它也强制收尾。 */
const SMOOTH_SETTLE_MS = 1200;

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
 * 平滑回底的时长：短距离快些、长距离慢些，上限 700ms。
 *
 * 动画由本 hook 自己按帧推进，不再每次内容长高都重新调用 `scrollTo`：
 * 反复重启浏览器原生平滑滚动会不断打断缓动，看起来中途卡顿。
 */
function smoothDuration(distance: number): number {
	if (distance <= 0) {
		return 0;
	}
	return Math.min(700, 160 + Math.sqrt(distance) * 9);
}

/** 缓入缓出的二次曲线，起止速度都为零。 */
function easeInOutQuad(progress: number): number {
	return progress < 0.5 ? 2 * progress * progress : 1 - (-2 * progress + 2) ** 2 / 2;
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
	const animatingRef = useRef(false);
	/** 当前平滑回底瞄准的文档高度，用于飞行途中内容继续增高时顺延终点 */
	const smoothTargetRef = useRef(0);
	const cancelSmoothRef = useRef<(() => void) | null>(null);
	const scheduleReadRef = useRef<(() => void) | null>(null);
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

	const cancelSmooth = useCallback(() => {
		cancelSmoothRef.current?.();
		cancelSmoothRef.current = null;
		animatingRef.current = false;
		smoothTargetRef.current = 0;
	}, []);

	/** 立即解除自动粘底并打断平滑回底锁，防止下一帧流式提交把视口拽回底部。 */
	const breakFollow = useCallback(() => {
		cancelSmooth();
		applyPinned(false);
	}, [cancelSmooth, applyPinned]);

	const jumpToBottom = useCallback(() => {
		if (!element) {
			return;
		}
		cancelSmooth();
		element.scrollTop = element.scrollHeight;
		syncScrollTop(element.scrollTop);
	}, [element, cancelSmooth, syncScrollTop]);

	/**
	 * 在 `useLayoutEffect` / `ResizeObserver` 强行拉回底部前兜底核验一次 `scrollTop`。
	 *
	 * 当用户在 `onScroll` 尚未派发前已完成上滚（如键盘、触摸或合成器先提交位移）时立刻脱离跟随；
	 * 若只是底部内容变矮导致浏览器夹小 `scrollTop`（`distance <= BOTTOM_EPSILON`），则保持贴底。
	 */
	const hasScrolledUpSinceSync = useCallback((): boolean => {
		if (!element || !pinnedRef.current) {
			return false;
		}
		const top = element.scrollTop;
		if (top >= lastScrollTopRef.current - SCROLL_UP_EPSILON) {
			return false;
		}
		if (distanceFromBottom(element) <= BOTTOM_EPSILON) {
			return false;
		}
		breakFollow();
		syncScrollTop(top);
		return true;
	}, [element, breakFollow, syncScrollTop]);

	/** 启动一次平滑回底；目标按帧读取当前底部，内容长高时同一条缓动直接追上去。 */
	const launchSmoothScroll = useCallback(
		(targetTop: number) => {
			if (!element) {
				return;
			}
			cancelSmooth();
			smoothTargetRef.current = targetTop;
			animatingRef.current = true;
			markScrollSettling(element, SMOOTH_SETTLE_MS);
			const startTop = element.scrollTop;
			const duration = smoothDuration(Math.max(0, bottomTop(element) - startTop));
			let startedAt: number | null = null;
			let frame = 0;
			const finish = (): void => {
				frame = 0;
				cancelSmoothRef.current = null;
				animatingRef.current = false;
				smoothTargetRef.current = 0;
				if (pinnedRef.current && !hasScrolledUpSinceSync()) {
					element.scrollTop = element.scrollHeight;
					syncScrollTop(element.scrollTop);
				}
				scheduleReadRef.current?.();
			};
			const step = (now: number): void => {
				if (!animatingRef.current) {
					return;
				}
				if (startedAt === null) {
					startedAt = now;
				}
				const target = bottomTop(element);
				smoothTargetRef.current = target;
				const progress = duration <= 0 ? 1 : Math.min(1, (now - startedAt) / duration);
				if (progress >= 1) {
					finish();
					return;
				}
				element.scrollTop = startTop + (target - startTop) * easeInOutQuad(progress);
				syncScrollTop(element.scrollTop);
				frame = requestAnimationFrame(step);
			};
			frame = requestAnimationFrame(step);
			cancelSmoothRef.current = () => {
				if (frame !== 0) {
					cancelAnimationFrame(frame);
				}
				frame = 0;
				animatingRef.current = false;
				smoothTargetRef.current = 0;
			};
		},
		[element, cancelSmooth, hasScrolledUpSinceSync, syncScrollTop],
	);

	/** 平滑回底飞行途中内容继续增高时顺延目标并续上静默回收的避让窗口，动画本身不重启。 */
	const extendSmoothIfGrowing = useCallback(() => {
		if (!element || !animatingRef.current) {
			return;
		}
		const nextTop = bottomTop(element);
		if (nextTop <= smoothTargetRef.current + BOTTOM_EPSILON) {
			return;
		}
		smoothTargetRef.current = nextTop;
		markScrollSettling(element, SMOOTH_SETTLE_MS);
	}, [element]);

	const scrollToBottom = useCallback(
		(behavior: ScrollBehavior = "auto") => {
			if (!element) {
				return;
			}
			const effectiveBehavior = prefersReducedMotion() ? "auto" : behavior;
			if (effectiveBehavior === "smooth") {
				// 起跳前把离屏脏行量准，避免 content-visibility 估算高度导致平滑终点落在半路
				measureStaleRows(element);
			} else if (behavior === "smooth") {
				measureStaleRows(element);
			}
			if (effectiveBehavior !== "smooth" || distanceFromBottom(element) <= BOTTOM_EPSILON) {
				applyPinned(true);
				jumpToBottom();
				return;
			}
			cancelSmooth();
			applyPinned(true);
			syncScrollTop(element.scrollTop);
			launchSmoothScroll(bottomTop(element));
		},
		[element, applyPinned, cancelSmooth, jumpToBottom, launchSmoothScroll, syncScrollTop],
	);

	// 切换会话时恢复保存的位置；没有记录或原来贴底时回到贴底
	useLayoutEffect(() => {
		cancelSmooth();
		const saved = restoreRef.current?.(resetKey);
		if (saved !== undefined && !saved.atBottom && element !== null) {
			applyPinned(false);
			element.scrollTop = saved.top;
			syncScrollTop(element.scrollTop);
			return;
		}
		applyPinned(true);
		jumpToBottom();
	}, [resetKey, element, applyPinned, cancelSmooth, jumpToBottom, syncScrollTop]);

	// 内容变化时跟随。写在这里而不是帧回调里：提交已改完 DOM，此刻读高度、写 scrollTop
	// 与这次内容变化处在同一帧，绘制时新文字已经在正确位置；排到下一帧会多出一帧错位。
	// biome-ignore lint/correctness/useExhaustiveDependencies: 内容标识只作跟随信号，不参与计算
	useLayoutEffect(() => {
		if (!pinnedRef.current || hasScrolledUpSinceSync()) {
			return;
		}
		if (animatingRef.current) {
			extendSmoothIfGrowing();
			return;
		}
		jumpToBottom();
	}, [contentKey, extendSmoothIfGrowing, jumpToBottom, hasScrolledUpSinceSync]);

	useEffect(() => {
		if (!element) {
			return;
		}
		/** 排着的几何帧：同一帧里的多次滚动事件只读一次 */
		let frame = 0;
		/**
		 * 一帧只读一次几何。
		 *
		 * `scroll` 事件与内容尺寸回填常常落在同一帧：在事件里直接读
		 * `scrollTop / scrollHeight / clientHeight`，每次读都可能撞上尚未结算的布局，一帧里多 flush
		 * 好几次。排进 rAF 后，同一帧的多次滚动合并成一次读。
		 */
		const readGeometry = (): void => {
			frame = 0;
			const top = element.scrollTop;
			const distance = element.scrollHeight - top - element.clientHeight;
			// 边缘状态与跟随状态无关：平滑回底期间也要更新，否则渐隐会停在上一态
			applyEdges({ top: top > PIN_THRESHOLD, bottom: distance > PIN_THRESHOLD });
			const geoDelta = top - geoScrollTopRef.current;
			geoScrollTopRef.current = top;
			lastScrollTopRef.current = top;
			if (animatingRef.current) {
				return;
			}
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
		scheduleReadRef.current = scheduleRead;
		const onScroll = (): void => {
			const top = element.scrollTop;
			const movedUp = top < lastScrollTopRef.current - SCROLL_UP_EPSILON;
			lastScrollTopRef.current = top;
			// 仅在贴底或平滑回底期间检测到向上位移才同步读距底距离，其余滚动不额外触发布局
			if (
				movedUp &&
				(pinnedRef.current || animatingRef.current) &&
				distanceFromBottom(element) > BOTTOM_EPSILON
			) {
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
		/*
		 * 尺寸变化（拖窗口、拉分隔条、换布局）不立即读几何：那次读会连上尚未结算的布局，而拖拽
		 * 时尺寸每帧都在变——等于每帧多一次样式重算 + 布局。贴底时补一次写就够了，其余等尺寸
		 * 稳定下来再读一次。
		 */
		let settleTimer = 0;
		const scheduleSettledRead = (): void => {
			window.clearTimeout(settleTimer);
			settleTimer = window.setTimeout(readGeometry, RESIZE_SETTLE_MS);
		};
		const observer = new ResizeObserver(() => {
			if (pinnedRef.current && !hasScrolledUpSinceSync()) {
				if (animatingRef.current) {
					extendSmoothIfGrowing();
				} else {
					jumpToBottom();
				}
			}
			scheduleSettledRead();
		});
		if (content) {
			observer.observe(content);
		}
		// 刚挂上时先量一次基线，之后都走帧批处理
		readGeometry();
		return () => {
			scheduleReadRef.current = null;
			if (frame !== 0) {
				cancelAnimationFrame(frame);
				frame = 0;
			}
			window.clearTimeout(settleTimer);
			cancelSmooth();
			stopJumpWatch();
			element.removeEventListener("scroll", onScroll);
			element.removeEventListener("wheel", onWheel);
			element.removeEventListener("touchstart", onTouchStart);
			element.removeEventListener("touchmove", onTouchMove);
			observer.disconnect();
		};
	}, [
		element,
		applyEdges,
		applyPinned,
		breakFollow,
		cancelSmooth,
		extendSmoothIfGrowing,
		hasScrolledUpSinceSync,
		jumpToBottom,
	]);

	return { scrollRef, element, isPinned, edges, scrollToBottom };
}
