// @vitest-environment jsdom
/**
 * 滚动跟随 Hook 的单测：验证流式输出、微幅上滚、平滑回底打断、内层可滚容器、
 * 内容高度回缩与大纲跳离底部时都不会误吸回底部或锁死滚动。
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { markScrollJumpAway } from "../transcript/scroll-settle.ts";
import { type StickToBottom, useStickToBottom } from "./use-stick-to-bottom.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface MockScrollMetrics {
	scrollHeight: number;
	clientHeight: number;
	scrollTop: number;
}

let root: Root | undefined;
let rafQueue: Array<FrameRequestCallback> = [];
let resizeCallbacks: Array<ResizeObserverCallback> = [];
const originalRaf = globalThis.requestAnimationFrame;
const originalCancelRaf = globalThis.cancelAnimationFrame;
const originalResizeObserver = globalThis.ResizeObserver;

beforeEach(() => {
	rafQueue = [];
	resizeCallbacks = [];
	vi.stubGlobal(
		"requestAnimationFrame",
		vi.fn((callback: FrameRequestCallback) => {
			rafQueue.push(callback);
			return rafQueue.length;
		}),
	);
	vi.stubGlobal(
		"cancelAnimationFrame",
		vi.fn((id: number) => {
			if (id > 0 && id <= rafQueue.length) {
				rafQueue[id - 1] = () => undefined;
			}
		}),
	);
	class MockResizeObserver implements ResizeObserver {
		constructor(callback: ResizeObserverCallback) {
			resizeCallbacks.push(callback);
		}
		disconnect(): void {}
		observe(): void {}
		unobserve(): void {}
	}
	vi.stubGlobal("ResizeObserver", MockResizeObserver);
});

afterEach(() => {
	act(() => root?.unmount());
	root = undefined;
	document.body.innerHTML = "";
	vi.unstubAllGlobals();
	globalThis.requestAnimationFrame = originalRaf;
	globalThis.cancelAnimationFrame = originalCancelRaf;
	globalThis.ResizeObserver = originalResizeObserver;
	vi.useRealTimers();
});

function flushRaf(): void {
	const batch = rafQueue.splice(0, rafQueue.length);
	for (const callback of batch) {
		callback(performance.now());
	}
}

function triggerResize(): void {
	for (const callback of resizeCallbacks) {
		callback([], {} as ResizeObserver);
	}
}

interface HarnessProps {
	contentKey: number;
	resetKey: string;
	includeInnerScroll?: boolean;
	wireMetrics: (node: HTMLDivElement | null) => void;
	onState: (state: StickToBottom) => void;
}

function Harness({ contentKey, resetKey, includeInnerScroll, wireMetrics, onState }: HarnessProps) {
	const state = useStickToBottom(contentKey, resetKey);
	onState(state);
	return (
		<div
			ref={(node) => {
				wireMetrics(node);
				state.scrollRef(node);
			}}
		>
			<div data-testid="content">
				{includeInnerScroll ? (
					<div data-testid="inner-scroll" style={{ overflowY: "auto" }}>
						<span>inner</span>
					</div>
				) : null}
			</div>
		</div>
	);
}

/** 挂一个测试容器，并给外层 `.scroll` 提供与真实 DOM 一致的钳制 `scrollTop` 行为。 */
function mountScroller(initialMetrics: Partial<MockScrollMetrics> = {}) {
	const host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);

	const metrics: MockScrollMetrics = {
		scrollHeight: initialMetrics.scrollHeight ?? 1200,
		clientHeight: initialMetrics.clientHeight ?? 400,
		scrollTop: initialMetrics.scrollTop ?? 0,
	};

	const clamp = (value: number): number => {
		const max = Math.max(0, metrics.scrollHeight - metrics.clientHeight);
		return Math.max(0, Math.min(max, value));
	};

	let captured: StickToBottom | undefined;
	const scrollToMock = vi.fn((options?: ScrollToOptions | number, y?: number) => {
		const top = typeof options === "number" ? (y ?? 0) : (options?.top ?? metrics.scrollTop);
		metrics.scrollTop = clamp(top);
	});

	let wiredElement: HTMLDivElement | null = null;
	const wireMetrics = (node: HTMLDivElement | null): void => {
		if (node !== null && node !== wiredElement) {
			wiredElement = node;
			Object.defineProperty(node, "scrollHeight", {
				configurable: true,
				get: () => metrics.scrollHeight,
			});
			Object.defineProperty(node, "clientHeight", {
				configurable: true,
				get: () => metrics.clientHeight,
			});
			Object.defineProperty(node, "scrollTop", {
				configurable: true,
				get: () => metrics.scrollTop,
				set: (value: number) => {
					metrics.scrollTop = clamp(value);
				},
			});
			node.scrollTo = scrollToMock as typeof node.scrollTo;
		}
	};

	const onState = (state: StickToBottom): void => {
		captured = state;
	};

	const renderWith = (contentKey: number, resetKey = "s1", includeInnerScroll = false): void => {
		act(() => {
			root?.render(
				<Harness
					contentKey={contentKey}
					resetKey={resetKey}
					includeInnerScroll={includeInnerScroll}
					wireMetrics={wireMetrics}
					onState={onState}
				/>,
			);
		});
	};

	renderWith(0, "s1");

	return {
		metrics,
		scrollToMock,
		get state(): StickToBottom {
			if (captured === undefined) {
				throw new Error("Hook state not initialized");
			}
			return captured;
		},
		get element(): HTMLDivElement {
			const el = captured?.element ?? null;
			if (el === null) {
				throw new Error("Scroll element not mounted");
			}
			return el;
		},
		renderWith,
		host,
	};
}

describe("useStickToBottom", () => {
	it("贴底时内容持续增长会同步滚到底部", () => {
		const harness = mountScroller({ scrollHeight: 1200, clientHeight: 400 });
		expect(harness.state.isPinned).toBe(true);
		expect(harness.metrics.scrollTop).toBe(800);

		harness.metrics.scrollHeight = 1450;
		harness.renderWith(1);
		expect(harness.metrics.scrollTop).toBe(1050);
		expect(harness.state.isPinned).toBe(true);
	});

	it("向上滚轮尚未触发下一帧 rAF 时，流式更新与尺寸变化不会拽回底部", () => {
		const harness = mountScroller({ scrollHeight: 1200, clientHeight: 400 });
		const element = harness.element;

		// 用户用滚轮向上滚动，此时刻意不冲刷 rAF
		act(() => {
			element.dispatchEvent(new WheelEvent("wheel", { deltaY: -40, bubbles: true }));
			harness.metrics.scrollTop = 760;
			element.dispatchEvent(new Event("scroll"));
		});

		expect(harness.state.isPinned).toBe(false);

		// 紧接着流式新内容到达并触发 ResizeObserver，不应被强行拉回 1100
		harness.metrics.scrollHeight = 1500;
		harness.renderWith(1);
		act(() => triggerResize());

		expect(harness.metrics.scrollTop).toBe(760);
		expect(harness.state.isPinned).toBe(false);
	});

	it("在 24px 阈值内微幅向上滚动后，rAF 与新内容不会重新吸回底部；向下滚入阈值才恢复贴底", () => {
		const harness = mountScroller({ scrollHeight: 1200, clientHeight: 400 });
		const element = harness.element;

		// 从 800 轻轻往上滑 10px（距底 10 <= 24）
		act(() => {
			element.dispatchEvent(new WheelEvent("wheel", { deltaY: -10, bubbles: true }));
			harness.metrics.scrollTop = 790;
			element.dispatchEvent(new Event("scroll"));
			flushRaf();
		});

		expect(harness.state.isPinned).toBe(false);

		// 新流式 token 到来也不应拉回底
		harness.metrics.scrollHeight = 1260;
		harness.renderWith(1);
		expect(harness.metrics.scrollTop).toBe(790);
		expect(harness.state.isPinned).toBe(false);

		// 用户主动向下滑到距底 12px 内，恢复自动跟随
		act(() => {
			harness.metrics.scrollTop = 848;
			element.dispatchEvent(new Event("scroll"));
			flushRaf();
		});
		expect(harness.state.isPinned).toBe(true);
	});

	it("键盘或非滚轮触发向上滚动，即使尚未经过 rAF 也不会被同帧更新拽回", () => {
		const harness = mountScroller({ scrollHeight: 1200, clientHeight: 400 });
		const element = harness.element;

		// 未发 wheel，直接改动 scrollTop（模拟键盘翻页或合成器先提交位移）
		harness.metrics.scrollTop = 700;
		harness.metrics.scrollHeight = 1280;
		harness.renderWith(1);

		expect(harness.metrics.scrollTop).toBe(700);
		expect(harness.state.isPinned).toBe(false);

		act(() => {
			element.dispatchEvent(new Event("scroll"));
			flushRaf();
		});
		expect(harness.state.isPinned).toBe(false);
	});

	it("内层可滚容器未到顶时向上滚轮不脱离主栏粘底，内层到顶后再脱离", () => {
		const harness = mountScroller({ scrollHeight: 1200, clientHeight: 400 });
		harness.renderWith(1, "s1", true);

		const inner = harness.host.querySelector("[data-testid='inner-scroll']") as HTMLDivElement;
		let innerTop = 50;
		Object.defineProperty(inner, "scrollTop", {
			configurable: true,
			get: () => innerTop,
			set: (value: number) => {
				innerTop = value;
			},
		});

		// 内层仍可往上滚：外层应保持贴底
		act(() => {
			inner.dispatchEvent(new WheelEvent("wheel", { deltaY: -20, bubbles: true }));
		});
		expect(harness.state.isPinned).toBe(true);

		// 内层滚到顶后再继续向上滚：外层立即脱离粘底
		innerTop = 0;
		act(() => {
			inner.dispatchEvent(new WheelEvent("wheel", { deltaY: -20, bubbles: true }));
		});
		expect(harness.state.isPinned).toBe(false);
	});

	it("贴底时内容收缩导致浏览器钳制 scrollTop 减小，不会误判为脱离粘底", () => {
		const harness = mountScroller({ scrollHeight: 1600, clientHeight: 400 });
		const element = harness.element;
		expect(harness.metrics.scrollTop).toBe(1200);

		act(() => {
			harness.metrics.scrollHeight = 1100;
			harness.metrics.scrollTop = 700;
			element.dispatchEvent(new Event("scroll"));
			flushRaf();
		});

		expect(harness.state.isPinned).toBe(true);
	});

	it("平滑回底中途用户向上打断会立即取消动画锁，不被定时器和新内容吸回", () => {
		vi.useFakeTimers();
		const harness = mountScroller({ scrollHeight: 2000, clientHeight: 400 });
		const element = harness.element;

		// 先滚上去
		act(() => {
			harness.metrics.scrollTop = 500;
			element.dispatchEvent(new Event("scroll"));
			flushRaf();
		});
		expect(harness.state.isPinned).toBe(false);

		// 触发平滑回底（先假定平滑滚动只走到一半）
		harness.scrollToMock.mockImplementationOnce(() => {
			harness.metrics.scrollTop = 900;
		});
		act(() => {
			harness.state.scrollToBottom("smooth");
		});
		expect(harness.state.isPinned).toBe(true);

		// 中途用户在 100ms 内反向往上滚
		act(() => {
			element.dispatchEvent(new WheelEvent("wheel", { deltaY: -30, bubbles: true }));
			harness.metrics.scrollTop = 850;
			element.dispatchEvent(new Event("scroll"));
			flushRaf();
		});
		expect(harness.state.isPinned).toBe(false);

		// 到原 500ms 之后，流式内容到来也不应把人拽回底部
		act(() => {
			vi.advanceTimersByTime(1300);
			flushRaf();
		});
		harness.metrics.scrollHeight = 2200;
		harness.renderWith(2);
		expect(harness.metrics.scrollTop).toBe(850);
		expect(harness.state.isPinned).toBe(false);
	});

	it("调用 markScrollJumpAway 后立即脱离粘底，同帧新流式内容不会覆盖跳转", () => {
		const harness = mountScroller({ scrollHeight: 2000, clientHeight: 400 });
		const element = harness.element;
		expect(harness.state.isPinned).toBe(true);

		act(() => {
			markScrollJumpAway(element);
			// 模拟平滑跳转尚未改变 scrollTop 时下一帧就到达新消息
		});
		harness.metrics.scrollHeight = 2100;
		harness.renderWith(1);

		expect(harness.state.isPinned).toBe(false);
		expect(harness.metrics.scrollTop).toBe(1600);
	});

	it("平滑回底途中新消息到达会顺延平滑终点而不瞬移打断，落定后贴齐最终底部", () => {
		vi.useFakeTimers();
		const harness = mountScroller({ scrollHeight: 2000, clientHeight: 400 });
		const element = harness.element;

		// 用户先滚动到上方脱离粘底
		act(() => {
			harness.metrics.scrollTop = 300;
			element.dispatchEvent(new Event("scroll"));
			flushRaf();
		});
		expect(harness.state.isPinned).toBe(false);

		// 启动平滑回底，模拟第一段只滚到半路（尚未抵达底部）
		harness.scrollToMock.mockImplementationOnce(() => {
			harness.metrics.scrollTop = 900;
		});
		act(() => {
			harness.state.scrollToBottom("smooth");
		});
		expect(harness.scrollToMock).toHaveBeenLastCalledWith({ top: 2000, behavior: "smooth" });
		expect(harness.metrics.scrollTop).toBe(900);

		// 飞行途中新消息到达使文档高度增至 2300：应顺延平滑目标而非直接瞬移到 1900
		harness.scrollToMock.mockImplementationOnce(() => {
			harness.metrics.scrollTop = 1400;
		});
		harness.metrics.scrollHeight = 2300;
		harness.renderWith(1);
		expect(harness.scrollToMock).toHaveBeenLastCalledWith({ top: 2300, behavior: "smooth" });
		expect(harness.metrics.scrollTop).toBe(1400);

		// 飞行落定后若还有流式增长，自动补齐到真正底部并恢复常规粘底
		harness.metrics.scrollHeight = 2400;
		act(() => {
			vi.advanceTimersByTime(1300);
			flushRaf();
		});
		expect(harness.metrics.scrollTop).toBe(2000);
		expect(harness.state.isPinned).toBe(true);
	});

	it("开启减少动画时 smooth 回底直接跳转到底部，不启动飞行动画", () => {
		document.documentElement.dataset.reduceMotion = "true";
		try {
			const harness = mountScroller({ scrollHeight: 2000, clientHeight: 400 });
			act(() => {
				harness.metrics.scrollTop = 300;
				harness.element.dispatchEvent(new Event("scroll"));
				flushRaf();
			});
			expect(harness.state.isPinned).toBe(false);

			act(() => {
				harness.state.scrollToBottom("smooth");
			});
			expect(harness.scrollToMock).not.toHaveBeenCalled();
			expect(harness.metrics.scrollTop).toBe(1600);
			expect(harness.state.isPinned).toBe(true);
		} finally {
			delete document.documentElement.dataset.reduceMotion;
		}
	});
});
