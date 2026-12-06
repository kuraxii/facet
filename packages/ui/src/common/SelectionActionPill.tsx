/**
 * 选区附近的轻量悬浮动作条。
 *
 * 在代码编辑器与 Diff 视图里选中一段行后立即给出可见入口（如「评论」「引用」）；
 * 容器上阻止 `mousedown` 默认行为，保证点击动作按钮前编辑器选区不被失焦清空。
 */
import { type ReactNode, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { VISUAL_PX } from "../styles/visual-contract.ts";
import { Button } from "./Button.tsx";
import {
	clampSelectionPillPoint,
	type FloatingPoint,
	type PlacedPosition,
	readRootCssLength,
	useIsomorphicLayoutEffect,
} from "./floating-position.ts";

/** 选区动作条的单个按钮项。 */
export interface SelectionActionPillItem {
	/** 唯一键 */
	readonly id: string;
	/** 按钮文字 */
	readonly label: string;
	/** 点击回调 */
	readonly onSelect: () => void;
}

/** 选区动作条的参数。 */
export interface SelectionActionPillProps {
	/** 选区末端参考坐标；为空时隐藏 */
	readonly anchor: FloatingPoint | undefined;
	/** 展示的动作按钮列表 */
	readonly items: readonly SelectionActionPillItem[];
}

/** 浮在选区附近的轻量动作条。 */
export function SelectionActionPill({ anchor, items }: SelectionActionPillProps): ReactNode {
	const pillRef = useRef<HTMLDivElement>(null);
	const [placed, setPlaced] = useState<PlacedPosition | undefined>(undefined);
	const isVisible = anchor !== undefined && items.length > 0 && typeof document !== "undefined";

	useIsomorphicLayoutEffect(() => {
		if (!isVisible || anchor === undefined) {
			setPlaced(undefined);
			return;
		}
		const node = pillRef.current;
		if (node === null) {
			return;
		}
		const edge = readRootCssLength("--text-menu-edge", VISUAL_PX.popover.textMenuEdge);
		const gap = readRootCssLength("--tool-tip-gap", VISUAL_PX.popover.tipGap);
		const rect = node.getBoundingClientRect();
		setPlaced(
			clampSelectionPillPoint(anchor, rect, edge, gap, {
				width: window.innerWidth,
				height: window.innerHeight,
			}),
		);
	}, [anchor, isVisible, items.length]);

	if (!isVisible || anchor === undefined) {
		return null;
	}

	return createPortal(
		<div
			ref={pillRef}
			className="selection-pill"
			role="toolbar"
			style={{ left: placed?.left ?? anchor.x, top: placed?.top ?? anchor.y }}
			onMouseDown={(event) => event.preventDefault()}
		>
			{items.map((item) => (
				<Button
					key={item.id}
					variant="ghost"
					size="sm"
					className="selection-pill-btn"
					onClick={item.onSelect}
				>
					{item.label}
				</Button>
			))}
		</div>,
		document.body,
	);
}
