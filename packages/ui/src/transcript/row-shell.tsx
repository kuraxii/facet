/**
 * 行外壳、行尾动作与计时用的小工具。
 *
 * 对话面板里每一行都长在同一只 `Shell` 上：外壳负责 `is-streaming` 与对话导航的定位键，
 * 行尾的复制按钮、正在计时的时长都挂在这一层。这里只有渲染与计时，不碰渲染单元的投影。
 */
import type { Part } from "@facet/client-core";
import { Check, Copy } from "@facet/ui-primitives/icons";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import type { DisplayRow } from "./group.ts";
import { MessageAction } from "./message-action.tsx";

/** 重试倒计时的文案,没有剩余时间时为空。 */
export function retryDelayText(
	delayMs: number,
	startedAt: number | undefined,
	now: number | undefined,
	t: ReturnType<typeof useI18n>["t"],
): string | undefined {
	if (delayMs <= 0 || startedAt === undefined || now === undefined) {
		return undefined;
	}
	const left = Math.ceil((startedAt + delayMs - now) / 1000);
	return left <= 0 ? t("transcript.retrying") : t("transcript.retryIn", { seconds: left });
}

export function useNow(isTicking: boolean): number | undefined {
	const [now, setNow] = useState<number | undefined>(undefined);
	useEffect(() => {
		if (!isTicking) {
			setNow(undefined);
			return;
		}
		setNow(Date.now());
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [isTicking]);
	// 刚进入计时的第一帧还没有定时器时间，先用当前时刻，避免时长闪空
	return isTicking ? (now ?? Date.now()) : now;
}

/** 默认收起的行。 */
export function isCollapsedByDefault(kind: DisplayRow["kind"]): boolean {
	return kind === "meta";
}

export function textOf(parts: readonly Part[]): string {
	return parts
		.map((part) => (part.kind === "text" ? part.text : ""))
		.join("")
		.trim();
}

/**
 * 复制一段原文。
 *
 * 复制成功之后对勾亮一小会儿再换回复制图标，避免连点时分不清是没反应还是已经复制过。
 */
export function CopyButton({
	text,
	onCopy,
	isReveal,
	disabled = false,
}: {
	text: string;
	onCopy: (text: string) => void;
	isReveal?: boolean;
	disabled?: boolean;
}) {
	const { t } = useI18n();
	const [isDone, setIsDone] = useState(false);
	useEffect(() => {
		if (!isDone) {
			return;
		}
		const timer = setTimeout(() => setIsDone(false), 1200);
		return () => clearTimeout(timer);
	}, [isDone]);
	return (
		<MessageAction
			action="copy"
			label={isDone ? t("transcript.copied") : t("transcript.copy")}
			isDone={isDone}
			isReveal={isReveal === true}
			disabled={disabled}
			onClick={() => {
				onCopy(text);
				setIsDone(true);
			}}
		>
			{isDone ? <Check size={ICON_SIZE.md} /> : <Copy size={ICON_SIZE.md} />}
		</MessageAction>
	);
}

/**
 * 一行外壳。
 *
 * 正在流式写入的行带上 is-streaming：样式据此把它排除在视口裁剪之外，
 * 新增内容始终有真实的布局盒模型。
 */
export function Shell({
	className,
	children,
	outlineKey,
	isStreaming = false,
}: {
	className: string;
	children: ReactNode;
	/** 对话导航的定位键，只在用户消息行上给 */
	outlineKey?: string;
	/** 这一行是否仍在增长 */
	isStreaming?: boolean;
}) {
	return (
		<div
			className={isStreaming ? `row ${className} is-streaming` : `row ${className}`}
			data-outline-key={outlineKey}
		>
			{children}
		</div>
	);
}

/**
 * 折叠体容器：由样式表用 CSS Grid `0fr ↔ 1fr` 驱动展开与收起动画。
 *
 * 首次展开前不挂载子节点，避免大会话里大量默认收起的过程组与工具卡片在切页首帧实例化；
 * 展开过一次后再收起则保留 DOM 节点，使内部已经打开的单条工具输出与思考块维持各自状态
 * 并保留折叠动画；收起稳态由 `visibility: hidden` 阻断焦点与指针命中。
 */
export function Fold({
	isOpen,
	className,
	children,
}: {
	/** 是否处于展开态 */
	isOpen: boolean;
	/** 附加到外层容器的类名，用于区分过程组与单条输出 */
	className?: string;
	/** 需要随折叠动画显隐的正文节点 */
	children: ReactNode;
}) {
	const hasOpenedRef = useRef(isOpen);
	if (isOpen) {
		hasOpenedRef.current = true;
	}
	const stateClass = isOpen ? "fold is-open" : "fold";
	return (
		<div className={className === undefined ? stateClass : `${stateClass} ${className}`}>
			<div className="fold-inner">{hasOpenedRef.current ? children : null}</div>
		</div>
	);
}
