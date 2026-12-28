/**
 * 顶部边缘不确定进度条原语。
 *
 * 纯动效表达进行态，不渲染状态文字、不占布局高度（`position: absolute` 贴齐最近定位容器顶缘）。
 * 内置 `useDelayedBusy` 防瞬闪门限，本地秒开不闪烁，慢请求超过阈值才平滑滑出。
 *
 * 样式见 `styles/primitives.css` 里的 `.ui-loading-bar`。
 */
import type { ReactNode } from "react";
import { DEFAULT_BUSY_DELAY_MS, useDelayedBusy } from "./delayed-busy.ts";

/** 不确定进度条参数。 */
export interface LoadingBarProps {
	/** 是否处于异步加载中 */
	active: boolean;
	/** 展示前延迟毫秒数，缺省 `DEFAULT_BUSY_DELAY_MS`（`160ms`）；传 `0` 表示立即展示 */
	delayMs?: number;
	/** 可选目标标识；变化时立即收起并重新计时 */
	identity?: string;
	/** 可选无障碍标签；提供时输出 `role="progressbar"`，否则标记为装饰性元素 */
	label?: string;
	/** 附加业务类名 */
	className?: string;
}

/** 贴齐父容器顶缘的不确定进度条。 */
export function LoadingBar({
	active,
	delayMs = DEFAULT_BUSY_DELAY_MS,
	identity,
	label,
	className,
}: LoadingBarProps): ReactNode {
	const visible = useDelayedBusy(active, delayMs, identity);
	if (!visible) {
		return null;
	}
	const classes = className === undefined ? "ui-loading-bar" : `ui-loading-bar ${className}`;
	if (label !== undefined && label.length > 0) {
		return <div className={classes} role="progressbar" aria-label={label} />;
	}
	return <div className={classes} aria-hidden="true" />;
}
