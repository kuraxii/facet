/**
 * 统一的「减少动画」状态判定：同时识别应用内设置（`html[data-reduce-motion="true"]`）
 * 与系统偏好（`prefers-reduced-motion: reduce`）。
 */

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/** 当前是否开启减少动画。 */
export function prefersReducedMotion(): boolean {
	if (typeof document !== "undefined" && document.documentElement.dataset.reduceMotion === "true") {
		return true;
	}
	return (
		typeof window !== "undefined" &&
		typeof window.matchMedia === "function" &&
		window.matchMedia(REDUCED_MOTION_QUERY).matches
	);
}

/** 根据减少动画状态返回滚动行为：开启时直接跳转，否则平滑滚动。 */
export function scrollBehavior(): ScrollBehavior {
	return prefersReducedMotion() ? "auto" : "smooth";
}

/** 订阅减少动画状态变化（系统偏好变化或根节点 `data-reduce-motion` 属性变更）。 */
export function subscribeReducedMotion(onChange: () => void): () => void {
	const media =
		typeof window !== "undefined" && typeof window.matchMedia === "function"
			? window.matchMedia(REDUCED_MOTION_QUERY)
			: null;
	media?.addEventListener("change", onChange);

	const observer =
		typeof MutationObserver === "function" && typeof document !== "undefined"
			? new MutationObserver(onChange)
			: null;
	if (observer !== null && typeof document !== "undefined") {
		observer.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ["data-reduce-motion"],
		});
	}

	return () => {
		media?.removeEventListener("change", onChange);
		observer?.disconnect();
	};
}
