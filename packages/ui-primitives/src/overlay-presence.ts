/**
 * 菜单等非模态浮层的挂载生命周期。
 *
 * 关闭时保留节点直到 CSS 退场动画播完再卸载；减弱动效、窗口缩放冻结或无样式环境下立即卸载。
 */
import { useEffect, useState } from "react";
import { MODAL_EXIT_SLACK_MS, parseModalDurationMs } from "./modal-presence.ts";

/** 读取根样式上的动效时长；窗口缩放冻结时立即落定。 */
function readExitDelayMs(durationVar: string): number {
	if (typeof document === "undefined" || typeof getComputedStyle !== "function") {
		return 0;
	}
	if (document.documentElement.hasAttribute("data-window-resizing")) {
		return 0;
	}
	return parseModalDurationMs(getComputedStyle(document.documentElement).getPropertyValue(durationVar));
}

/** 浮层挂载状态。 */
export interface OverlayPresence {
	/** 是否仍需保留在 DOM 中 */
	mounted: boolean;
	/** 是否正在播放退场 */
	closing: boolean;
}

/**
 * 给菜单浮层用的进出场状态。
 *
 * 打开时立即挂载；关闭后按 `durationVar` 对应的根样式时长延迟卸载，并暴露 `closing`
 * 供样式挂退场动画。没有动效时与普通条件渲染一致。
 */
export function useOverlayPresence(open: boolean, durationVar = "--dur-fast"): OverlayPresence {
	const [mounted, setMounted] = useState(open);

	useEffect(() => {
		if (open) {
			setMounted(true);
			return;
		}
		const delay = readExitDelayMs(durationVar);
		if (delay <= 0) {
			setMounted(false);
			return;
		}
		const timer = window.setTimeout(() => setMounted(false), delay + MODAL_EXIT_SLACK_MS);
		return () => window.clearTimeout(timer);
	}, [open, durationVar]);

	return { mounted: open || mounted, closing: !open && mounted };
}
