// @vitest-environment jsdom
/**
 * 通用滚动容器与虚拟化滚动容器单测。
 *
 * 覆盖 `ScrollArea` 的三轴与 `scrollbar` 组合、`ScrollRow` 类名透传，
 * 以及 `VirtualScrollArea` 的定高算术高度、`dynamicHeight` 测量绑定、
 * `ol`/`li` 语义标签、前后插槽与 `handleRef` 控制句柄。
 */
import { act, createRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ScrollArea, ScrollRow } from "./scroll-area.tsx";
import { VirtualScrollArea, type VirtualScrollAreaHandle } from "./virtual-scroll-area.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLDivElement | undefined;

function mount(node: ReactNode): HTMLDivElement {
	if (container === undefined) {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	}
	act(() => {
		root?.render(node);
	});
	return container;
}

const origClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");

beforeAll(() => {
	// jsdom 不做布局，虚拟化器按滚动容器的 clientHeight / clientWidth 计算可见窗口
	for (const [name, size] of [
		["clientHeight", 200],
		["clientWidth", 300],
	] as const) {
		Object.defineProperty(HTMLElement.prototype, name, {
			configurable: true,
			get(this: HTMLElement): number {
				return this.dataset?.testid === "vsa" ? size : 0;
			},
		});
	}
});

afterAll(() => {
	if (origClientHeight !== undefined) {
		Object.defineProperty(HTMLElement.prototype, "clientHeight", origClientHeight);
	}
	if (origClientWidth !== undefined) {
		Object.defineProperty(HTMLElement.prototype, "clientWidth", origClientWidth);
	}
});

afterEach(() => {
	if (root !== undefined) {
		act(() => {
			root?.unmount();
		});
		root = undefined;
	}
	container?.remove();
	container = undefined;
});

describe("ScrollArea / ScrollRow", () => {
	it("缺省为纵向细滚动条且预留沟槽", () => {
		const host = mount(<ScrollArea data-testid="sa">content</ScrollArea>);
		const el = host.querySelector<HTMLElement>('[data-testid="sa"]');
		expect(el?.className).toBe("scroll-y");
		expect(el?.getAttribute("style")).toBeNull();
	});

	it("支持 axis=x / both 与 scrollbar=hidden 组合", () => {
		const host = mount(
			<>
				<ScrollArea data-testid="sx" axis="x" gutter={false} />
				<ScrollArea data-testid="sb" axis="both" scrollbar="hidden" gutter={false} inset="12px" />
			</>,
		);
		const sx = host.querySelector<HTMLElement>('[data-testid="sx"]');
		expect(sx?.className).toBe("scroll-x");
		expect(sx?.style.getPropertyValue("--scroll-gutter")).toBe("");

		const sb = host.querySelector<HTMLElement>('[data-testid="sb"]');
		expect(sb?.className).toBe("scroll-both scroll-hidden");
		expect(sb?.style.getPropertyValue("--scroll-inset")).toBe("12px");
		expect(sb?.style.getPropertyValue("--scroll-gutter")).toBe("auto");
	});

	it("ScrollRow 附加 scroll-row 类并透传自定义类名", () => {
		const host = mount(
			<ScrollRow data-testid="sr" className="custom">
				row
			</ScrollRow>,
		);
		const el = host.querySelector<HTMLElement>('[data-testid="sr"]');
		expect(el?.className).toBe("scroll-row custom");
	});
});

describe("VirtualScrollArea", () => {
	it("定高模式按 条数 × 行高 设置画布高度且不绑 data-index", () => {
		const items = Array.from({ length: 10 }, (_, i) => ({ id: `k-${i}`, label: `row-${i}` }));
		const host = mount(
			<VirtualScrollArea
				data-testid="vsa"
				items={items}
				estimateSize={24}
				initialRect={{ width: 300, height: 120 }}
				canvasClassName="canvas"
				itemClassName="item"
				getItemKey={(item) => item.id}
				renderItem={(item) => <span>{item.label}</span>}
			/>,
		);
		const el = host.querySelector<HTMLElement>('[data-testid="vsa"]');
		expect(el?.className).toBe("scroll-y");
		const canvas = el?.querySelector<HTMLElement>(".canvas");
		expect(canvas?.style.height).toBe("240px");
		const renderedItems = el?.querySelectorAll<HTMLElement>(".item") ?? [];
		expect(renderedItems.length).toBeGreaterThan(0);
		expect(renderedItems[0]?.hasAttribute("data-index")).toBe(false);
		expect(renderedItems[0]?.style.transform).toBe("translateY(0px)");
	});

	it("dynamicHeight 模式挂上 data-index，支持 ol/li 语义与前后插槽", () => {
		const items = [{ id: "a" }, { id: "b" }];
		const handleRef = createRef<VirtualScrollAreaHandle>();
		const host = mount(
			<VirtualScrollArea
				data-testid="vsa"
				handleRef={handleRef}
				items={items}
				estimateSize={40}
				initialRect={{ width: 300, height: 200 }}
				dynamicHeight
				canvasAs="ol"
				canvasClassName="list"
				itemAs="li"
				itemClassName={(item, index) => `row-${item.id}-${index}`}
				getItemKey={(item) => item.id}
				beforeCanvas={<div data-testid="before">before</div>}
				afterCanvas={<div data-testid="after">after</div>}
				renderItem={(item) => <span>{item.id}</span>}
			/>,
		);
		const el = host.querySelector<HTMLElement>('[data-testid="vsa"]');
		expect(host.querySelector('[data-testid="before"]')).not.toBeNull();
		expect(host.querySelector('[data-testid="after"]')).not.toBeNull();
		const list = el?.querySelector("ol.list");
		expect(list).not.toBeNull();
		const first = list?.querySelector<HTMLElement>("li.row-a-0");
		expect(first?.getAttribute("data-index")).toBe("0");
		expect(handleRef.current?.getScrollElement()).toBe(el);
		expect(() => handleRef.current?.scrollToIndex(1, { align: "auto" })).not.toThrow();
	});

	it("空列表时画布高度为 0 并保留前后插槽", () => {
		const host = mount(
			<VirtualScrollArea
				data-testid="vsa"
				items={[]}
				estimateSize={28}
				canvasClassName="canvas"
				beforeCanvas={<p data-testid="empty">empty</p>}
				renderItem={() => null}
			/>,
		);
		expect(host.querySelector('[data-testid="empty"]')).not.toBeNull();
		const canvas = host.querySelector<HTMLElement>('[data-testid="vsa"] .canvas');
		expect(canvas?.style.height).toBe("0px");
	});

	it("父组件传内联 getItemKey 重渲染时复用 DOM 节点且列表重排后位置正确", () => {
		const initial = [{ id: "a" }, { id: "b" }];
		const reordered = [{ id: "b" }, { id: "a" }];
		const renderList = (items: readonly { id: string }[], activeId: string) =>
			mount(
				<VirtualScrollArea
					data-testid="vsa"
					items={items}
					estimateSize={40}
					initialRect={{ width: 300, height: 200 }}
					dynamicHeight
					canvasClassName="canvas"
					itemClassName="item"
					getItemKey={(item) => item.id}
					renderItem={(item) => <span data-active={item.id === activeId ? "true" : "false"}>{item.id}</span>}
				/>,
			);

		const host = renderList(initial, "a");
		const firstNodeBefore = host.querySelector<HTMLElement>('[data-testid="vsa"] .item[data-index="0"]');
		expect(firstNodeBefore?.textContent).toBe("a");
		expect(firstNodeBefore?.style.transform).toBe("translateY(0px)");

		// 仅 activeId 变化：应复用同一批 DOM 节点，不重建也不丢失偏移
		renderList(initial, "b");
		const firstNodeAfter = host.querySelector<HTMLElement>('[data-testid="vsa"] .item[data-index="0"]');
		expect(firstNodeAfter).toBe(firstNodeBefore);
		expect(firstNodeAfter?.querySelector("span")?.getAttribute("data-active")).toBe("false");
		expect(firstNodeAfter?.style.transform).toBe("translateY(0px)");

		// 列表重排：首项应切为 b 且位置仍在 0px
		renderList(reordered, "b");
		const reorderedFirst = host.querySelector<HTMLElement>('[data-testid="vsa"] .item[data-index="0"]');
		expect(reorderedFirst?.textContent).toBe("b");
		expect(reorderedFirst?.style.transform).toBe("translateY(0px)");
	});
});
