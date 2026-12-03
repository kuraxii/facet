/**
 * 右栏开合过渡的挂载生命周期。
 *
 * 与 `.app` 上的 `--dur-structural` 同步：打开时立刻挂载并标出 `isAnimating`（让组件在
 * 列宽从 `0` 长到目标值的过程中维持固定内容宽，避免终端与容器查询每帧抖动）；关闭时
 * 延迟到网格列过渡收拢完成（或无动效环境立即完成）后再卸载。
 *
 * 当所属会话上下文（`contextKey`）切换引起右栏开合变化时跳过进退场动画并短暂冻结根上的
 * 结构过渡时长，避免切会话时看到右栏滑入滑出。
 */
import { SHELL_DATA_ATTRS } from "@facet/ui";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
	initialPanelPresence,
	type PanelPresence,
	type PanelPresencePhase,
	parseCssDurationMs,
	settlePanelPresence,
	shouldSkipPanelTransition,
	transitionPanelPresence,
} from "./panel-presence.ts";

/** `transitionend` 未能如期到达时的兜底冗余（ms）。 */
const TRANSITION_FALLBACK_SLACK_MS = 60;

/** 提前容差：120Hz/60Hz 刷新对齐时 `transitionend` 可能早于标称时长几毫秒到达。 */
const TRANSITION_EARLY_TOLERANCE_MS = 24;

/** 挂到 `.app` 上的瞬时切换标记，由 `motion.css` 对应清零该帧结构过渡时长。 */
const PANEL_INSTANT_ATTR = "data-panel-instant";

export function usePanelPresence(
	visible: boolean,
	containerRef: RefObject<HTMLElement | null>,
	contextKey?: string,
): PanelPresence {
	const [prevVisible, setPrevVisible] = useState(visible);
	const [prevContextKey, setPrevContextKey] = useState(contextKey);
	const [phase, setPhase] = useState<PanelPresencePhase>(() => initialPanelPresence(visible));
	const lastContextKeyRef = useRef(contextKey);

	const contextChanged = contextKey !== prevContextKey;
	if (visible !== prevVisible || contextChanged) {
		if (visible !== prevVisible) {
			setPrevVisible(visible);
		}
		if (contextChanged) {
			setPrevContextKey(contextKey);
		}
		setPhase((current) =>
			// 切会话引起的显隐改变直接落到稳态，不经由进/退场过渡
			contextChanged ? initialPanelPresence(visible) : transitionPanelPresence(current, visible),
		);
	}

	// 会话上下文变化时同步冻结 `.app` 这一帧的过渡时长（含 `@starting-style`），绘制后再摘除
	useLayoutEffect(() => {
		if (lastContextKeyRef.current === contextKey) {
			return;
		}
		lastContextKeyRef.current = contextKey;
		const app = containerRef.current?.closest<HTMLElement>(".app") ?? containerRef.current;
		if (app === null) {
			return;
		}
		app.setAttribute(PANEL_INSTANT_ATTR, "true");
		// 强制在 `0ms` 时长下同步结算本帧样式与列宽，避免移除标记后仍触发补间过渡
		void app.getBoundingClientRect();
		let raf1 = 0;
		let raf2 = 0;
		raf1 = requestAnimationFrame(() => {
			raf2 = requestAnimationFrame(() => {
				app.removeAttribute(PANEL_INSTANT_ATTR);
			});
		});
		return () => {
			cancelAnimationFrame(raf1);
			cancelAnimationFrame(raf2);
			app.removeAttribute(PANEL_INSTANT_ATTR);
		};
	}, [contextKey, containerRef]);

	useEffect(() => {
		if (phase !== "entering" && phase !== "closing") {
			return;
		}
		const app = containerRef.current?.closest<HTMLElement>(".app") ?? containerRef.current;
		const rawDuration = getComputedStyle(document.documentElement).getPropertyValue("--dur-structural");
		const durationMs = parseCssDurationMs(rawDuration);
		const isWindowResizing = document.documentElement.hasAttribute("data-window-resizing");
		const isDragCollapsed = app?.getAttribute(SHELL_DATA_ATTRS.panelDragCollapsed) === "true";

		const settle = (): void => {
			setPhase((current) => settlePanelPresence(current));
		};

		if (shouldSkipPanelTransition({ durationMs, isWindowResizing, isDragCollapsed })) {
			settle();
			return;
		}

		const startedAt = performance.now();
		let finished = false;
		const finish = (): void => {
			if (finished) {
				return;
			}
			finished = true;
			settle();
		};

		const onTransitionEnd = (event: TransitionEvent): void => {
			if (event.target !== app || event.propertyName !== "grid-template-columns") {
				return;
			}
			// 另一侧栏同时收拢时可能更早触发 `transitionend`，未接近本轮时长时不提前收尾
			if (performance.now() - startedAt < durationMs - TRANSITION_EARLY_TOLERANCE_MS) {
				return;
			}
			finish();
		};

		app?.addEventListener("transitionend", onTransitionEnd);
		const timer = window.setTimeout(finish, durationMs + TRANSITION_FALLBACK_SLACK_MS);
		return () => {
			app?.removeEventListener("transitionend", onTransitionEnd);
			window.clearTimeout(timer);
		};
	}, [phase, containerRef]);

	return {
		phase,
		mounted: phase !== "closed",
		isAnimating: phase === "entering" || phase === "closing",
	};
}
