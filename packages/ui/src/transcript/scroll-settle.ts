/**
 * 等一次平滑滚动落定。
 *
 * 只有落定之后才能插页：动画途中插入整页会让主线程在飞行轨迹上多出几十到两百毫秒的长任务，
 * 用户看到的就是"跳着跳着卡一下"。
 *
 * 优先用 `scrollend` 事件；浏览器不认识它时退回"连续两帧滚动位置不动"。两者都配一个兜底时长，
 * 否则一次没有位移的滚动（例如本来就在顶部）会让调用方永远等不到回调。
 */

/**
 * 正在做程序化滚动的容器与它的落定时刻，Unix 毫秒。
 *
 * 只在 WeakMap 里：容器被卸掉之后记录跟着消失，不需要手动回收。
 */
const settlingUntil = new WeakMap<HTMLElement, number>();

/**
 * 监听容器离开底部跳转的回调表（如点击大纲跳转或回到最早消息）。
 *
 * 平滑跳转起跳时 `scrollTop` 尚未变化，提前通知粘底逻辑脱离跟随，避免被同帧流式提交拽回底部。
 */
const jumpAwayListeners = new WeakMap<HTMLElement, Set<() => void>>();

/** 标一次非回底的程序化跳转，立即通知所有监听者停止自动粘底。 */
export function markScrollJumpAway(element: HTMLElement): void {
	const listeners = jumpAwayListeners.get(element);
	if (listeners === undefined) {
		return;
	}
	for (const listener of Array.from(listeners)) {
		listener();
	}
}

/** 订阅某滚动容器的“离开底部跳转”通知，返回取消订阅函数。 */
export function onScrollJumpAway(element: HTMLElement, listener: () => void): () => void {
	let listeners = jumpAwayListeners.get(element);
	if (listeners === undefined) {
		listeners = new Set();
		jumpAwayListeners.set(element, listeners);
	}
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
		if (listeners.size === 0) {
			jumpAwayListeners.delete(element);
		}
	};
}

/**
 * 标一次程序化滚动：从现在起这段时间里认为视口还在飞。
 *
 * 静默回收靠它避开跳转途中：飞行中读到的最顶行下一刻就会变，裁下去锚点一定偏。
 */
export function markScrollSettling(element: HTMLElement, durationMs = 1200): void {
	settlingUntil.set(element, performance.now() + durationMs);
}

/** 这个容器是不是还在程序化滚动的路上。 */
export function isScrollSettling(element: HTMLElement): boolean {
	const until = settlingUntil.get(element);
	return until !== undefined && until > performance.now();
}

/**
 * 等 `element` 的平滑滚动落定，然后调用一次 `done`。
 *
 * @param element 滚动容器
 * @param done 落定或超时后调用一次
 * @param timeoutMs 兜底时长，超过就当作落定
 * @returns 取消函数。取消之后再落定也不会调用 `done`
 */
export function whenScrollSettles(element: HTMLElement, done: () => void, timeoutMs = 1200): () => void {
	let settled = false;
	let frame = 0;
	let timer = 0;
	let lastTop = element.scrollTop;
	let stillFrames = 0;
	const finish = (): void => {
		if (settled) {
			return;
		}
		settled = true;
		element.removeEventListener("scrollend", finish);
		element.removeEventListener("scroll", poll);
		if (frame !== 0) {
			cancelAnimationFrame(frame);
		}
		window.clearTimeout(timer);
		done();
	};
	/** 退回轮询：滚动位置连续两帧不动就算落定（中间会有极短的停顿帧，两帧足够避开它） */
	const poll = (): void => {
		if (frame !== 0) {
			return;
		}
		frame = requestAnimationFrame(() => {
			frame = 0;
			stillFrames = element.scrollTop === lastTop ? stillFrames + 1 : 0;
			lastTop = element.scrollTop;
			if (stillFrames >= 2) {
				finish();
			}
		});
	};
	// 用一条不参与类型收窄的判定：直接 `"onscrollend" in element` 会把 else 分支的元素收成 never
	const supportsScrollEnd = "onscrollend" in (element as unknown as Record<string, unknown>);
	if (supportsScrollEnd) {
		element.addEventListener("scrollend", finish);
	} else {
		element.addEventListener("scroll", poll, { passive: true });
	}
	timer = window.setTimeout(finish, timeoutMs);
	return () => {
		if (settled) {
			return;
		}
		settled = true;
		element.removeEventListener("scrollend", finish);
		element.removeEventListener("scroll", poll);
		if (frame !== 0) {
			cancelAnimationFrame(frame);
		}
		window.clearTimeout(timer);
	};
}
