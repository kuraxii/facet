// @vitest-environment jsdom
/**
 * 悬浮提示的收起时机。
 *
 * 浮层用的是触发元素在视口里的固定矩形，滚动之后矩形就不准了，所以任何滚动都要把它收掉；
 * 例外只有浮层自己内部的滚动——「提交概览」「工具参数全文」这两类卡片里本来就要能滚。
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { useHoverTip } from "./tip.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;

beforeAll(() => {
	// jsdom 没有实现 pointer 捕获与布局，触发元素的矩形自己给
	Element.prototype.getBoundingClientRect = function rect(): DOMRect {
		return { left: 10, top: 20, bottom: 40, right: 100, width: 90, height: 20, x: 10, y: 20 } as DOMRect;
	};
});

afterEach(() => {
	act(() => root?.unmount());
	root = undefined;
	document.body.innerHTML = "";
	vi.useRealTimers();
});

/** 触发元素上挂的提示：与「提交概览」同一套参数（要能在浮层里接着滚） */
const probe = { trigger: null as HTMLElement | null };
const Probe: React.FC<{ label: React.ReactNode }> = ({ label }) => {
	const tip = useHoverTip({ holdOnLeave: true, flush: true });
	return (
		<>
			<button
				type="button"
				ref={(node) => {
					probe.trigger = node;
				}}
				{...tip.handlers(label)}
			>
				行
			</button>
			{tip.render()}
		</>
	);
};

/** 挂一个用提示的小组件，返回触发元素 */
function mountTip(): HTMLElement {
	const host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	act(() => root?.render(<Probe label="提交概览" />));
	if (probe.trigger === null) {
		throw new Error("触发元素没有挂上");
	}
	return probe.trigger;
}

/**
 * 让提示真的显示出来：指针进入 + 走完显示延迟。
 *
 * React 的 `onPointerEnter` 是由 `pointerover` 合成出来的，直接派发 `pointerenter` 不会被收到。
 */
function reveal(trigger: HTMLElement): void {
	act(() => {
		trigger.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, relatedTarget: null }));
	});
	act(() => {
		vi.advanceTimersByTime(500);
	});
}

describe("悬浮提示在滚动时收起", () => {
	it("指针还压在触发元素上，滚一下也要收", () => {
		vi.useFakeTimers();
		const trigger = mountTip();
		reveal(trigger);
		expect(document.querySelector(".pop-tip")).not.toBeNull();
		act(() => {
			window.dispatchEvent(new Event("scroll"));
		});
		expect(document.querySelector(".pop-tip")).toBeNull();
	});

	it("滚动发生在哪个容器里都算（scroll 不冒泡，靠捕获阶段收）", () => {
		vi.useFakeTimers();
		const trigger = mountTip();
		const scroller = document.createElement("div");
		document.body.append(scroller);
		reveal(trigger);
		expect(document.querySelector(".pop-tip")).not.toBeNull();
		act(() => {
			scroller.dispatchEvent(new Event("scroll"));
		});
		expect(document.querySelector(".pop-tip")).toBeNull();
	});

	it("浮层自己内部的滚动不算，卡片里还能接着看", () => {
		vi.useFakeTimers();
		const trigger = mountTip();
		reveal(trigger);
		const tip = document.querySelector(".pop-tip");
		expect(tip).not.toBeNull();
		act(() => {
			tip?.dispatchEvent(new Event("scroll", { bubbles: true }));
		});
		expect(document.querySelector(".pop-tip")).not.toBeNull();
	});

	it("没收起之前滚了也不影响下一次显示", () => {
		vi.useFakeTimers();
		const trigger = mountTip();
		reveal(trigger);
		act(() => {
			window.dispatchEvent(new Event("scroll"));
		});
		act(() => {
			trigger.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, relatedTarget: document.body }));
		});
		reveal(trigger);
		expect(document.querySelector(".pop-tip")).not.toBeNull();
	});
});

const rightProbe: { trigger: HTMLElement | null; api: ReturnType<typeof useHoverTip> | undefined } = {
	trigger: null,
	api: undefined,
};
const RightProbe: React.FC<{ delayMs: number; holdOnLeave?: boolean }> = ({
	delayMs,
	holdOnLeave = false,
}) => {
	const tip = useHoverTip({ placement: "right", delayMs, holdOnLeave });
	rightProbe.api = tip;
	return (
		<>
			<button
				type="button"
				ref={(node) => {
					rightProbe.trigger = node;
				}}
				{...tip.handlers("详情")}
			>
				行
			</button>
			{tip.render()}
		</>
	);
};

describe("悬浮提示右侧弹出、延迟与主动关闭", () => {
	it("placement=right 时按自定义 delayMs 弹出并落在触发元素右侧", () => {
		vi.useFakeTimers();
		rightProbe.trigger = null;
		rightProbe.api = undefined;
		const host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);
		act(() => root?.render(<RightProbe delayMs={200} holdOnLeave />));
		act(() => {
			rightProbe.trigger?.dispatchEvent(
				new PointerEvent("pointerover", { bubbles: true, relatedTarget: null }),
			);
		});
		act(() => {
			vi.advanceTimersByTime(199);
		});
		expect(document.querySelector(".pop-tip")).toBeNull();
		act(() => {
			vi.advanceTimersByTime(1);
		});
		const tip = document.querySelector<HTMLElement>(".pop-tip");
		expect(tip).not.toBeNull();
		expect(tip?.dataset.placement).toBe("right");
		expect(tip?.dataset.interactive).toBe("true");
		// trigger.right=100, TIP_GAP=6, trigger.top=20
		expect(tip?.style.left).toBe("106px");
		expect(tip?.style.top).toBe("20px");
		// hide() 不受 holdOnLeave 宽限影响，立即收起
		act(() => {
			rightProbe.api?.hide();
		});
		expect(document.querySelector(".pop-tip")).toBeNull();
	});

	it("placement=right 在右侧空间不足时翻到触发元素左侧", () => {
		vi.useFakeTimers();
		rightProbe.trigger = null;
		rightProbe.api = undefined;
		const originalInnerWidth = window.innerWidth;
		const originalGetRect = Element.prototype.getBoundingClientRect;
		Object.defineProperty(window, "innerWidth", { value: 220, configurable: true });
		Object.defineProperty(HTMLElement.prototype, "offsetWidth", { value: 140, configurable: true });
		Element.prototype.getBoundingClientRect = function rect(): DOMRect {
			return { left: 160, top: 20, bottom: 40, right: 200, width: 40, height: 20, x: 160, y: 20 } as DOMRect;
		};
		try {
			const host = document.createElement("div");
			document.body.append(host);
			root = createRoot(host);
			act(() => root?.render(<RightProbe delayMs={100} />));
			act(() => {
				rightProbe.trigger?.dispatchEvent(
					new PointerEvent("pointerover", { bubbles: true, relatedTarget: null }),
				);
			});
			act(() => {
				vi.advanceTimersByTime(100);
			});
			const tip = document.querySelector<HTMLElement>(".pop-tip");
			expect(tip).not.toBeNull();
			expect(tip?.dataset.placement).toBe("right");
			expect(tip?.dataset.interactive).toBeUndefined();
			// left = max(TIP_EDGE=8, 160 - 140 - 6) = 14
			expect(tip?.style.left).toBe("14px");
		} finally {
			Object.defineProperty(window, "innerWidth", { value: originalInnerWidth, configurable: true });
			Object.defineProperty(HTMLElement.prototype, "offsetWidth", { value: 0, configurable: true });
			Element.prototype.getBoundingClientRect = originalGetRect;
		}
	});
});

const warmProbe: {
	rowA: HTMLElement | null;
	rowB: HTMLElement | null;
	api: ReturnType<typeof useHoverTip> | undefined;
} = {
	rowA: null,
	rowB: null,
	api: undefined,
};
const WarmProbe: React.FC = () => {
	const tip = useHoverTip({ placement: "right", delayMs: 280, warmSwitch: true });
	warmProbe.api = tip;
	return (
		<>
			<button
				type="button"
				ref={(node) => {
					warmProbe.rowA = node;
				}}
				{...tip.handlers("会话 A")}
			>
				A
			</button>
			<button
				type="button"
				ref={(node) => {
					warmProbe.rowB = node;
				}}
				{...tip.handlers("会话 B")}
			>
				B
			</button>
			{tip.render()}
		</>
	);
};

describe("悬浮提示热悬停切换", () => {
	it("首次悬停需等待 delayMs，离开行 A 短暂宽限内移入行 B 则 0ms 切换内容", () => {
		vi.useFakeTimers();
		warmProbe.rowA = null;
		warmProbe.rowB = null;
		warmProbe.api = undefined;
		const host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);
		act(() => root?.render(<WarmProbe />));

		act(() => {
			warmProbe.rowA?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, relatedTarget: null }));
		});
		act(() => {
			vi.advanceTimersByTime(279);
		});
		expect(document.querySelector(".pop-tip")).toBeNull();
		act(() => {
			vi.advanceTimersByTime(1);
		});
		expect(document.querySelector(".pop-tip")?.textContent).toBe("会话 A");

		// 离开行 A，40ms 后（在 80ms 宽限内）移入行 B，浮窗不闪烁且 0ms 切换
		act(() => {
			warmProbe.rowA?.dispatchEvent(
				new PointerEvent("pointerout", { bubbles: true, relatedTarget: document.body }),
			);
			vi.advanceTimersByTime(40);
		});
		expect(document.querySelector(".pop-tip")?.textContent).toBe("会话 A");
		act(() => {
			warmProbe.rowB?.dispatchEvent(
				new PointerEvent("pointerover", { bubbles: true, relatedTarget: document.body }),
			);
		});
		expect(document.querySelector(".pop-tip")?.textContent).toBe("会话 B");

		// 主动 hide() 立即关闭并清零热态窗口：再次进入需要重新等待 delayMs
		act(() => {
			warmProbe.api?.hide();
		});
		expect(document.querySelector(".pop-tip")).toBeNull();
		act(() => {
			warmProbe.rowA?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, relatedTarget: null }));
		});
		expect(document.querySelector(".pop-tip")).toBeNull();
		act(() => {
			vi.advanceTimersByTime(280);
		});
		expect(document.querySelector(".pop-tip")?.textContent).toBe("会话 A");
	});
});
