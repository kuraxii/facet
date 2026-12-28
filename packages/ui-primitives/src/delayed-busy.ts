/**
 * 延迟加载态 Hook：避免本地毫秒级异步操作触发视觉闪烁。
 *
 * 只有 `busy` 持续超过 `delayMs` 毫秒后才返回 `true`；提前完成或目标 `identity`
 * 切换时立即复位为 `false` 并重新计时，避免跨目标残留上一轮的加载反馈。
 */
import { useEffect, useState } from "react";

/** 默认延迟阈值（ms）：本地 IPC / 文件读写通常在此时间内完成，不触发加载反馈。 */
export const DEFAULT_BUSY_DELAY_MS = 160;

/** 未传 `identity` 时使用的内部哨兵键，保证与任意业务字符串不冲突。 */
const DEFAULT_BUSY_KEY = Symbol("default-busy");

type BusyKey = string | typeof DEFAULT_BUSY_KEY;

/**
 * 延迟返回加载中状态。
 *
 * @param busy - 当前是否处于异步进行中
 * @param delayMs - 触发展示前的延迟毫秒数；`<= 0` 时立即透传 `busy`
 * @param identity - 可选目标标识；变化时立即复位并重新计时
 */
export function useDelayedBusy(
	busy: boolean,
	delayMs: number = DEFAULT_BUSY_DELAY_MS,
	identity?: string,
): boolean {
	const currentKey: BusyKey = identity ?? DEFAULT_BUSY_KEY;
	const [shownKey, setShownKey] = useState<BusyKey | undefined>(undefined);

	useEffect(() => {
		if (!busy || delayMs <= 0) {
			setShownKey(undefined);
			return;
		}
		setShownKey(undefined);
		const timer = window.setTimeout(() => {
			setShownKey(currentKey);
		}, delayMs);
		return () => {
			window.clearTimeout(timer);
		};
	}, [busy, currentKey, delayMs]);

	if (!busy) {
		return false;
	}
	if (delayMs <= 0) {
		return true;
	}
	return shownKey === currentKey;
}
