/**
 * 主栏底部终端上沿的横向分隔条。
 *
 * 与 `SettledSash` 同套手势：拖动期间直接把 `--bottom-term-height` 写在抽屉节点上，
 * 不经过 React 重渲染；松手提交新高度，拖到最小高度一半以下松手收起抽屉，双击复位到
 * 缺省高度。拖动时铺一层全屏光标遮罩，避免指针滑进 xterm 画布或主区丢失拖拽光标。
 */
import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
	BOTTOM_TERMINAL_DEFAULT_HEIGHT,
	clampBottomTerminalHeight,
	shouldDragCollapseBottomTerminal,
} from "./bottom-terminal-split.ts";

/** 底部终端抽屉高度变量名，与 `panel.css` 的 `.bottom-term-drawer` 对齐。 */
const HEIGHT_VAR = "--bottom-term-height";

/** 拖动期间挂在根节点上的属性：`motion.css` 据此冻结过渡避免追赶动画。 */
const RESIZE_ATTR = "data-window-resizing";

/** 单次拖动现场。 */
interface DragState {
	/** 按下时的纵坐标 */
	startY: number;
	/** 按下时抽屉实际高度 */
	startHeight: number;
	/** 当前已钳制高度 */
	current: number;
	/** 最近一次未钳制的原始高度，用于判定拖收 */
	rawDesired: number;
	/** 是否实际发生过位移 */
	moved: boolean;
	/** 主列 `.main` 的实占高度 */
	mainHeight: number;
	/** 抽屉节点本身 */
	drawer: HTMLElement;
}

/** 底部终端分隔条参数。 */
export interface BottomTerminalSashProps {
	/** 当前已提交的抽屉高度 */
	readonly height: number;
	/** 松手提交新高度；双击复位传 `BOTTOM_TERMINAL_DEFAULT_HEIGHT` */
	readonly onHeightChange: (height: number) => void;
	/** 拖到最小高度一半以下松手时收起底部终端 */
	readonly onDragCollapse: () => void;
	/** 无障碍名称 */
	readonly label: string;
}

export function BottomTerminalSash({
	height,
	onHeightChange,
	onDragCollapse,
	label,
}: BottomTerminalSashProps) {
	const dragging = useRef<DragState | undefined>(undefined);
	const [isDragging, setIsDragging] = useState(false);
	const latest = useRef({ height, onHeightChange, onDragCollapse });
	latest.current = { height, onHeightChange, onDragCollapse };

	const writeHeight = useCallback((drawer: HTMLElement, value: number): void => {
		drawer.style.setProperty(HEIGHT_VAR, `${value}px`);
	}, []);

	useEffect(() => {
		return () => {
			const start = dragging.current;
			if (start === undefined) {
				return;
			}
			dragging.current = undefined;
			document.documentElement.removeAttribute(RESIZE_ATTR);
			writeHeight(start.drawer, latest.current.height);
		};
	}, [writeHeight]);

	const handlePointerDown = useCallback((event: ReactPointerEvent<HTMLHRElement>) => {
		const drawer = event.currentTarget.closest(".bottom-term-drawer");
		const main = event.currentTarget.closest(".main");
		if (!(drawer instanceof HTMLElement) || !(main instanceof HTMLElement)) {
			return;
		}
		event.preventDefault();
		const startHeight = drawer.getBoundingClientRect().height;
		dragging.current = {
			startY: event.clientY,
			startHeight,
			current: startHeight,
			rawDesired: startHeight,
			moved: false,
			mainHeight: main.getBoundingClientRect().height,
			drawer,
		};
		event.currentTarget.setPointerCapture(event.pointerId);
		document.documentElement.setAttribute(RESIZE_ATTR, "");
		setIsDragging(true);
	}, []);

	const handlePointerMove = useCallback(
		(event: ReactPointerEvent<HTMLHRElement>) => {
			const start = dragging.current;
			if (start === undefined) {
				return;
			}
			const rawDesired = start.startHeight + (start.startY - event.clientY);
			start.rawDesired = rawDesired;
			const next = clampBottomTerminalHeight(rawDesired, start.mainHeight);
			if (Math.abs(event.clientY - start.startY) >= 2) {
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

	const finishDrag = useCallback(
		(event: ReactPointerEvent<HTMLHRElement>, cancelled: boolean) => {
			const start = dragging.current;
			dragging.current = undefined;
			setIsDragging(false);
			document.documentElement.removeAttribute(RESIZE_ATTR);
			if (event.currentTarget.hasPointerCapture?.(event.pointerId) === true) {
				event.currentTarget.releasePointerCapture(event.pointerId);
			}
			if (start === undefined) {
				return;
			}
			if (!cancelled && start.moved && shouldDragCollapseBottomTerminal(start.rawDesired)) {
				writeHeight(start.drawer, latest.current.height);
				latest.current.onDragCollapse();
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

	const handleDoubleClick = useCallback(() => {
		latest.current.onHeightChange(BOTTOM_TERMINAL_DEFAULT_HEIGHT);
	}, []);

	return (
		<>
			<hr
				className="bottom-term-sash"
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
