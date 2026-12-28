/**
 * 悬浮提示。
 *
 * 触发元素给出自己的矩形，浮层用 portal 挂到 `body` 上，`position: fixed` 定位：
 * 祖先的 `overflow` 与 `contain` 都裁不到它，行里、滚动容器里、弹窗里都能用同一份。
 *
 * 显示带延迟，指针扫过去不打扰；默认指针一离开就收，手停在哪里浮层就在哪里消失。
 * 只有「浮层里还有得看」的那一类（正文里工具调用的参数全文，能滚动）才留一段宽限，
 * 好让人把指针挪进浮层里接着看（WCAG 1.4.13 的 hoverable 与 persistent）。浮层贴到视口
 * 边缘时向右收、下边放不下就翻到触发元素上方。
 *
 * 浮层挂在 `body` 上，靠 `--z-tip` 压过普通浮层与模态弹层，不需要为弹窗另写一份。
 */

import {
	type ReactNode,
	type RefObject,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { VISUAL_PX } from "./visual-contract.ts";

/** 指针在触发元素上停留这么久才显示，毫秒。 */
const TIP_DELAY_MS = 500;
/** 能滚动的提示：指针离开后留这么久再关，够把指针挪进浮层，毫秒。 */
const TIP_HOLD_MS = 300;
/** 热切换：离开已显示浮窗的触发元素后，短暂宽限以跨过行间缝隙不闪烁，毫秒。 */
const TIP_WARM_LEAVE_MS = 80;
/** 热切换：浮窗收起后这么多毫秒内移入相邻项，直接 0ms 显示。 */
const TIP_WARM_WINDOW_MS = 300;
/** 浮层与触发元素之间的间隙，与 `--tool-tip-gap` 是同一个数。 */
const TIP_GAP = VISUAL_PX.popover.tipGap;
/** 浮层与视口边缘至少留的空白；没有同名变量，值就在契约里。 */
const TIP_EDGE = VISUAL_PX.popover.tipEdge;

/** 触发元素给出的落点：左右取触发元素的左右边，上下取它的上下边。 */
interface TipAnchor {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

/** 浮层相对触发元素的弹出方向。 */
export type TipPlacement = "bottom" | "right";

/** 绑到触发元素上的指针事件。没有内容时给空对象，元素上不多挂监听。 */
export interface TipHandlers {
	onPointerEnter?: (event: React.PointerEvent<HTMLElement>) => void;
	onPointerLeave?: () => void;
}

/** 一份悬浮提示。 */
export interface HoverTip {
	/**
	 * 绑到触发元素上；`label` 为空时返回空对象，元素上不多挂监听。
	 *
	 * 文案在指针进入时取一次：悬停期间数据变了也不跟着改，与原生 `title` 的行为一致，
	 * 下一次悬停才拿新的。
	 */
	handlers(label: ReactNode): TipHandlers;
	/** 浮层本身，放在组件返回值里即可；还没到显示时机时返回 null。 */
	render(): ReactNode;
	/** 立即收起浮层并取消未到点的显示定时器（不受 `holdOnLeave` 宽限影响）。 */
	hide(): void;
}

/** 一份悬浮提示的参数。 */
export interface HoverTipOptions {
	/**
	 * 指针离开触发元素后先不关，留一段宽限再收。
	 *
	 * 只有浮层里还有得看的才需要（正文里工具调用的参数全文，在里面滚动）：不给这段
	 * 宽限，指针就永远挪不进浮层。只给一行说明的提示不要开，迟半拍收起像是没跟上手。
	 */
	holdOnLeave?: boolean;
	/**
	 * 浮层不垫外层内边距，留给内容自己决定（`.pop-tip.is-flush`）。
	 *
	 * 只给自带内边距与分隔线的分段卡片用：外层再垫一圈就是双层套壳，文字被推到离边缘
	 * 更远的地方，分隔线也顶不到边。纯文字提示不要开，那样文字会贴着边框。
	 */
	flush?: boolean;
	/**
	 * 浮层相对触发元素的弹出方向，缺省 `"bottom"`（下方，放不下翻上方）；
	 * `"right"` 用于侧栏等贴边列表，默认在右侧展开，放不下翻左侧。
	 */
	placement?: TipPlacement;
	/** 悬停显示延迟（毫秒），缺省 500。 */
	delayMs?: number;
	/**
	 * 开启热悬停切换：在列表中连续扫过多个触发元素时，离开后短暂宽限（80ms）避免行缝闪烁，
	 * 并在热态窗口（300ms）内移入下一项时 0ms 立即切换内容。
	 */
	warmSwitch?: boolean;
}

/** 浮层的落点与两个指针事件。 */
interface TipBoxProps {
	/** 浮层本体，用来判断滚动是不是发生在浮层内部 */
	boxRef: RefObject<HTMLDivElement | null>;
	anchor: TipAnchor;
	placement: TipPlacement;
	/** 是否允许指针移入浮层交互/滚动（由 `holdOnLeave` 决定） */
	interactive: boolean;
	onEnter: () => void;
	onLeave: () => void;
	/** 浮层是否不垫外层内边距，见 `HoverTipOptions.flush` */
	flush: boolean;
	children: ReactNode;
}

/**
 * 浮层本体。
 *
 * 先按触发元素的落点摆好，挂载之后量一次自己的尺寸：
 * - `bottom`：超出视口右缘就往左收，下方放不下就翻到触发元素上方。
 * - `right`：右侧放不下就翻到触发元素左侧，纵向与触发元素顶对齐并钳制在视口内。
 * 量尺寸要等它进了 DOM，因此只在位置变化时再校正一次。
 */
function TipBox({
	boxRef,
	anchor,
	placement,
	interactive,
	onEnter,
	onLeave,
	flush,
	children,
}: TipBoxProps): ReactNode {
	const ref = useRef<HTMLDivElement | null>(null);
	const [place, setPlace] = useState(() =>
		placement === "right"
			? { left: Math.round(anchor.right + TIP_GAP), top: Math.round(anchor.top) }
			: { left: Math.round(anchor.left), top: Math.round(anchor.bottom + TIP_GAP) },
	);

	// 同步在首帧绘制前完成尺寸测量与取整钳制，避免绘制后二次跳位
	useLayoutEffect(() => {
		const node = ref.current;
		if (node === null) {
			return;
		}
		const { offsetWidth: width, offsetHeight: height } = node;
		let left: number;
		let top: number;
		if (placement === "right") {
			const rightSide = anchor.right + TIP_GAP;
			left =
				rightSide + width <= window.innerWidth - TIP_EDGE
					? rightSide
					: Math.max(TIP_EDGE, anchor.left - width - TIP_GAP);
			top = Math.max(
				TIP_EDGE,
				Math.min(anchor.top, Math.max(TIP_EDGE, window.innerHeight - height - TIP_EDGE)),
			);
		} else {
			left = Math.max(TIP_EDGE, Math.min(anchor.left, window.innerWidth - width - TIP_EDGE));
			// 下方放不下时翻到上方；上方也放不下就贴着视口底部
			const below = anchor.bottom + TIP_GAP;
			const above = anchor.top - height - TIP_GAP;
			top = below + height <= window.innerHeight - TIP_EDGE ? below : Math.max(TIP_EDGE, above);
		}
		const roundedLeft = Math.round(left);
		const roundedTop = Math.round(top);
		setPlace((current) =>
			current.left === roundedLeft && current.top === roundedTop
				? current
				: { left: roundedLeft, top: roundedTop },
		);
	}, [anchor.left, anchor.right, anchor.top, anchor.bottom, placement]);

	return createPortal(
		<div
			ref={(node) => {
				ref.current = node;
				boxRef.current = node;
			}}
			className={flush ? "pop-tip is-flush" : "pop-tip"}
			data-placement={placement}
			data-interactive={interactive ? "true" : undefined}
			style={{ left: place.left, top: place.top }}
			onPointerEnter={onEnter}
			onPointerLeave={onLeave}
		>
			{children}
		</div>,
		document.body,
	);
}

/** 一份悬浮提示的状态机。一个组件里只用一份，多处触发元素共用它。 */
export function useHoverTip({
	holdOnLeave = false,
	flush = false,
	placement = "bottom",
	delayMs = TIP_DELAY_MS,
	warmSwitch = false,
}: HoverTipOptions = {}): HoverTip {
	const [shown, setShown] = useState<{ anchor: TipAnchor; label: ReactNode } | undefined>(undefined);
	const shownRef = useRef(false);
	shownRef.current = shown !== undefined;
	/** 热悬停截止时间戳：在此之前移入新触发元素直接 0ms 显示 */
	const warmUntil = useRef(0);
	const timer = useRef<number | undefined>(undefined);
	/** 浮层本体，用来把"浮层自己内部的滚动"排除在外 */
	const box = useRef<HTMLDivElement | null>(null);

	const clear = useCallback(() => window.clearTimeout(timer.current), []);

	const hideNow = useCallback(() => {
		window.clearTimeout(timer.current);
		warmUntil.current = 0;
		shownRef.current = false;
		setShown(undefined);
	}, []);

	const showSoon = useCallback(
		(rect: DOMRect, label: ReactNode) => {
			window.clearTimeout(timer.current);
			const nextAnchor: TipAnchor = {
				left: rect.left,
				right: rect.right,
				top: rect.top,
				bottom: rect.bottom,
			};
			if (warmSwitch && (shownRef.current || Date.now() < warmUntil.current)) {
				shownRef.current = true;
				setShown({ anchor: nextAnchor, label });
				return;
			}
			timer.current = window.setTimeout(() => {
				shownRef.current = true;
				setShown({ anchor: nextAnchor, label });
			}, delayMs);
		},
		[delayMs, warmSwitch],
	);

	/** 关掉浮层：默认立刻收；`holdOnLeave` 留交互宽限；`warmSwitch` 留短切换宽限并开启热态窗口。 */
	const hide = useCallback(() => {
		window.clearTimeout(timer.current);
		if (holdOnLeave) {
			timer.current = window.setTimeout(() => {
				shownRef.current = false;
				setShown(undefined);
			}, TIP_HOLD_MS);
			return;
		}
		if (warmSwitch && shownRef.current) {
			timer.current = window.setTimeout(() => {
				shownRef.current = false;
				warmUntil.current = Date.now() + TIP_WARM_WINDOW_MS;
				setShown(undefined);
			}, TIP_WARM_LEAVE_MS);
			return;
		}
		shownRef.current = false;
		setShown(undefined);
	}, [holdOnLeave, warmSwitch]);

	// 组件卸载时未到点的定时器不能再弹
	useEffect(() => clear, [clear]);

	/**
	 * 一滚就收。
	 *
	 * 浮层钉的是触发元素在视口里的矩形（`position: fixed`），滚动之后那个矩形已经不准了，
	 * 再留着就是一张悬在半空、和谁都不挨着的卡片。滚轮、键盘、拖滚动条都会产生 `scroll`，
	 * 因此统一在手势这一层收掉，不逐个滚动容器去挂。
	 *
	 * 只在浮层真的显示着时挂监听（同一时刻最多一份），不给长列表里每个触发元素都摊一条。
	 * 浮层内部的滚动不算：`holdOnLeave` 的那类卡片里本来就要能滚（提交概览、工具参数全文）。
	 */
	useEffect(() => {
		if (shown === undefined) {
			return;
		}
		const onScroll = (event: Event): void => {
			const inner = box.current;
			if (inner !== null && event.target instanceof Node && inner.contains(event.target)) {
				return;
			}
			window.clearTimeout(timer.current);
			warmUntil.current = 0;
			shownRef.current = false;
			setShown(undefined);
		};
		window.addEventListener("scroll", onScroll, { capture: true, passive: true });
		return () => window.removeEventListener("scroll", onScroll, { capture: true });
	}, [shown]);

	const handlers = useCallback(
		(label: ReactNode): TipHandlers => {
			// 空文案等于没有提示：挂上空监听只会让元素多两条无用的回调
			if (label === null || label === undefined || label === "") {
				return {};
			}
			return {
				onPointerEnter: (event) => showSoon(event.currentTarget.getBoundingClientRect(), label),
				onPointerLeave: hide,
			};
		},
		[showSoon, hide],
	);

	const render = useCallback((): ReactNode => {
		if (shown === undefined) {
			return null;
		}
		return (
			<TipBox
				boxRef={box}
				anchor={shown.anchor}
				placement={placement}
				interactive={holdOnLeave}
				onEnter={clear}
				onLeave={hide}
				flush={flush}
			>
				{shown.label}
			</TipBox>
		);
	}, [shown, clear, hide, flush, placement, holdOnLeave]);

	return { handlers, render, hide: hideNow };
}
