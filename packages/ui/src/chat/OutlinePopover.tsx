/**
 * 对话导航右侧浮层：单轮富预览卡与早期分组目录弹层。
 *
 * 通过 Portal 挂在 `document.body` 上脱离主区 `overflow: hidden` 与圆角裁切，
 * 并用 `translate3d` 纯 GPU 位移，避免滑过竖轨时反复触发主区重排与阴影重光栅化。
 */
import type { CSSProperties, ReactNode } from "react";
import { createPortal } from "react-dom";
import { ListRow } from "../common/ListRow.tsx";
import { ScrollArea } from "../common/scroll-area.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import {
	formatOutlineGroupRange,
	formatOutlineTime,
	type OutlineRailNode,
	type OutlineTurn,
} from "./chat-outline.ts";

/** `OutlinePopover` 参数。 */
export interface OutlinePopoverProps {
	/** 当前悬浮的节点（圆点或竖胶囊分组） */
	readonly node: OutlineRailNode;
	/** 会话总轮数 */
	readonly totalTurns: number;
	/** 当前激活轮次的键 */
	readonly activeKey: string | null;
	/** 浮层左缘相对于视口的横坐标（px） */
	readonly anchorLeft: number;
	/** 浮层垂直中心相对于视口的纵坐标（px） */
	readonly anchorTop: number;
	/** 点击分组内某轮时回调 */
	readonly onSelectTurn: (turn: OutlineTurn) => void;
	/** 指针进入浮层时取消关闭定时器 */
	readonly onPointerEnter: () => void;
	/** 指针离开浮层时触发关闭 */
	readonly onPointerLeave: () => void;
}

/** 渲染 Antigravity 风格的单轮预览卡或分组时段目录。 */
export function OutlinePopover({
	node,
	totalTurns,
	activeKey,
	anchorLeft,
	anchorTop,
	onSelectTurn,
	onPointerEnter,
	onPointerLeave,
}: OutlinePopoverProps): ReactNode {
	const { t, language } = useI18n();
	const style = {
		transform: `translate3d(${Math.round(anchorLeft)}px, ${Math.round(anchorTop)}px, 0) translateY(-50%)`,
	} as CSSProperties;

	let content: ReactNode;
	if (node.kind === "dot") {
		const { turn } = node;
		const timeLabel = formatOutlineTime(turn.timestamp);
		content = (
			<div
				className="outline-popover outline-preview"
				style={style}
				onPointerEnter={onPointerEnter}
				onPointerLeave={onPointerLeave}
			>
				<p className="outline-preview-title">{turn.prompt}</p>
				{turn.reply === undefined ? null : <p className="outline-preview-reply">{turn.reply}</p>}
				<div className="outline-preview-meta">
					<span>{t("outline.turnPosition", { index: turn.index, total: totalTurns })}</span>
					{timeLabel.length === 0 ? null : <span>{timeLabel}</span>}
				</div>
			</div>
		);
	} else {
		const rangeLabel = formatOutlineGroupRange(node.startTimestamp, node.endTimestamp, language);
		const title = rangeLabel.length > 0 ? rangeLabel : `${node.startIndex} – ${node.endIndex}`;
		content = (
			<div
				className="outline-popover outline-group-popover"
				style={style}
				onPointerEnter={onPointerEnter}
				onPointerLeave={onPointerLeave}
			>
				<div className="outline-group-head">
					<div className="outline-group-title ell">{title}</div>
					<div className="outline-group-sub">{t("outline.turnsCount", { count: node.turns.length })}</div>
				</div>
				<ScrollArea className="outline-group-list">
					{node.turns.map((turn) => {
						const time = formatOutlineTime(turn.timestamp);
						return (
							<ListRow
								as="button"
								key={turn.key}
								size="sm"
								variant="menu"
								className="outline-group-row"
								active={activeKey === turn.key}
								onClick={() => onSelectTurn(turn)}
							>
								{time.length === 0 ? null : <span className="outline-group-time">{time}</span>}
								<span className="outline-group-text ell">{turn.prompt}</span>
							</ListRow>
						);
					})}
				</ScrollArea>
			</div>
		);
	}

	return typeof document === "undefined" ? content : createPortal(content, document.body);
}
