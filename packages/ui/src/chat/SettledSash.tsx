/**
 * 收起区上沿的分隔条。
 *
 * 上下拖动改侧栏两段的高度：拖动期间直接把 `--settled-height` 写在收起区上，不经过 React
 * 渲染，流式输出时不额外叠帧；松手才提交一次，由侧栏记住。双击复位回随内容长高，与
 * VS Code 分栏视图的分隔条同一套动作。命中区跨在边线上，拖动时铺一层全屏遮罩接住指针与
 * 光标，指针滑出分隔条也不会变回箭头。
 */
import {
	type MouseEvent as ReactMouseEvent,
	type PointerEvent as ReactPointerEvent,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { clampSettledHeight } from "./settled-split.ts";

/** 收起区上那个高度变量的名字，与 `sidebar.css` 里的 `.settled-drawer` 对齐。 */
const HEIGHT_VAR = "--settled-height";

/** 一次拖动的现场。 */
interface DragState {
	/** 指针按下时的纵坐标 */
	startY: number;
	/** 按下时收起区实际渲染出来的高度（自动高度时它随内容量出来） */
	startHeight: number;
	/** 已钳制的高度，松手时提交它 */
	current: number;
	/** 拖过没有：只点了一下不算改高度 */
	moved: boolean;
	/** 侧栏正文可分配的高度，拖动全程按它算上下限 */
	bodyHeight: number;
	/** 收起区本身，高度变量写在它上面 */
	drawer: HTMLElement;
}

/** 分隔条参数。 */
export interface SettledSashProps {
	/** 已提交的收起区高度；缺省表示随内容长高 */
	height: number | undefined;
	/** 松手时提交新高度；双击复位传 undefined */
	onHeightChange: (height: number | undefined) => void;
	/** 无障碍名称，读屏软件用它说明这条分隔条调的是什么 */
	label: string;
}

export function SettledSash({ height, onHeightChange, label }: SettledSashProps) {
	const dragging = useRef<DragState | undefined>(undefined);
	const [isDragging, setIsDragging] = useState(false);
	/** 收尾时读最新的两个值，不把它们卷进 `useCallback` 的依赖里 */
	const latest = useRef({ height, onHeightChange });
	latest.current = { height, onHeightChange };

	const writeHeight = useCallback((drawer: HTMLElement, value: number | undefined): void => {
		if (value === undefined) {
			drawer.style.removeProperty(HEIGHT_VAR);
			return;
		}
		drawer.style.setProperty(HEIGHT_VAR, `${value}px`);
	}, []);

	// 拖动到一半被卸载时把变量还原成已提交的值：别把一个没提交的高度留在界面上
	useEffect(() => {
		return () => {
			const start = dragging.current;
			if (start === undefined) {
				return;
			}
			dragging.current = undefined;
			writeHeight(start.drawer, latest.current.height);
		};
	}, [writeHeight]);

	const handlePointerDown = useCallback((event: ReactPointerEvent<HTMLHRElement>) => {
		const drawer = event.currentTarget.closest(".settled-drawer");
		const body = event.currentTarget.closest(".sb-body");
		if (!(drawer instanceof HTMLElement) || !(body instanceof HTMLElement)) {
			return;
		}
		event.preventDefault();
		const startHeight = drawer.getBoundingClientRect().height;
		dragging.current = {
			startY: event.clientY,
			startHeight,
			current: startHeight,
			moved: false,
			bodyHeight: body.getBoundingClientRect().height,
			drawer,
		};
		event.currentTarget.setPointerCapture(event.pointerId);
		setIsDragging(true);
	}, []);

	const handlePointerMove = useCallback(
		(event: ReactPointerEvent<HTMLHRElement>) => {
			const start = dragging.current;
			if (start === undefined) {
				return;
			}
			// 往上拖收起区长高，往下拖把高度让回给队列
			const next = clampSettledHeight(
				start.startHeight + (start.startY - event.clientY),
				start.bodyHeight,
				start.startHeight,
			);
			if (next !== start.startHeight) {
				start.moved = true;
			}
			if (next === start.current) {
				return;
			}
			start.current = next;
			writeHeight(start.drawer, next);
		},
		[writeHeight],
	);

	/**
	 * 收尾：放开指针、提交高度。
	 *
	 * `pointerup`、`pointercancel` 与 `lostpointercapture` 都可能先到，重复调用是安全的。
	 * 取消、没拖动过或拖回了原值都不提交，变量还原成已提交的那一份。
	 */
	const finishDrag = useCallback(
		(event: ReactPointerEvent<HTMLHRElement>, cancelled: boolean) => {
			const start = dragging.current;
			dragging.current = undefined;
			setIsDragging(false);
			if (event.currentTarget.hasPointerCapture?.(event.pointerId) === true) {
				event.currentTarget.releasePointerCapture(event.pointerId);
			}
			if (start === undefined) {
				return;
			}
			if (!cancelled && start.moved && start.current !== latest.current.height) {
				latest.current.onHeightChange(start.current);
				return;
			}
			writeHeight(start.drawer, latest.current.height);
		},
		[writeHeight],
	);

	const handleDoubleClick = useCallback(
		(event: ReactMouseEvent<HTMLHRElement>) => {
			const drawer = event.currentTarget.closest(".settled-drawer");
			if (drawer instanceof HTMLElement) {
				writeHeight(drawer, undefined);
			}
			latest.current.onHeightChange(undefined);
		},
		[writeHeight],
	);

	return (
		<>
			<hr
				className="settled-sash"
				aria-orientation="horizontal"
				aria-label={label}
				data-dragging={isDragging ? "true" : undefined}
				onPointerDown={handlePointerDown}
				onPointerMove={handlePointerMove}
				onPointerUp={(event) => finishDrag(event, false)}
				onPointerCancel={(event) => finishDrag(event, true)}
				onLostPointerCapture={(event) => finishDrag(event, true)}
				onDoubleClick={handleDoubleClick}
			/>
			{isDragging
				? createPortal(<div className="pane-resize-overlay is-row" aria-hidden="true" />, document.body)
				: null}
		</>
	);
}
