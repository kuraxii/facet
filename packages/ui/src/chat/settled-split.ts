/**
 * 侧栏两段（会话队列在上、收起区在下）之间的高度分配。
 *
 * 规则取自 VS Code 的分栏视图：两段各有一条下限，分隔条只在下限之间挪动，一段长高就由
 * 另一段把高度让出来。下限只在 `layout-contract.ts` 写一份，样式那边用 `--sb-queue-min`。
 */
import { LAYOUT_PX } from "../layout/layout-contract.ts";

/** 收起区在给定正文高度下能取的高度范围。 */
export interface SettledHeightBounds {
	/** 收起区展开后的最小高度 */
	readonly min: number;
	/** 收起区的最大高度：给上面的队列留住它自己的下限 */
	readonly max: number;
}

/**
 * 侧栏正文可分配高度一定时，收起区能取的高度范围。
 *
 * 正文比分段下限之和还矮时，最大与最小取齐，拖动不再有效果。
 */
export function settledHeightBounds(bodyHeight: number): SettledHeightBounds {
	const min = LAYOUT_PX.sidebar.settledMinHeight;
	if (!Number.isFinite(bodyHeight)) {
		return { min, max: min };
	}
	const max = Math.max(min, Math.round(bodyHeight - LAYOUT_PX.sidebar.queueMinHeight));
	return { min, max };
}

/**
 * 把一次拖动后的高度收进范围。
 *
 * 算出来不是有限数时退回这次拖动的起点，避免手指一抖高度跳到离谱的位置。
 */
export function clampSettledHeight(height: number, bodyHeight: number, fallback: number): number {
	if (!Number.isFinite(height)) {
		return fallback;
	}
	const { min, max } = settledHeightBounds(bodyHeight);
	return Math.min(Math.max(Math.round(height), min), max);
}
