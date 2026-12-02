/**
 * 思考档位单元格的测试。
 *
 * 检查格子里是否写着最高一档、点开菜单后挂在 `document.body` 上走 `--z-modal-popup` 层级，
 * 以及勾选档位、点击外部和按 `Escape` 收起的行为。
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { pageLayerStack } from "../layer-stack.ts";
import { ProviderThinkingLevels } from "./ProviderThinkingLevels.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: Root;

beforeEach(() => {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
	pageLayerStack.clear();
});

/** 挂一个格子，返回它的容器与最近一次的提交值。 */
function mount(levels: readonly ("off" | "low" | "high" | "max")[]): {
	changes: string[][];
	rerender: (next: readonly ("off" | "low" | "high" | "max")[]) => void;
} {
	const changes: string[][] = [];
	const render = (current: readonly ("off" | "low" | "high" | "max")[]): void => {
		act(() => {
			root.render(
				<I18nProvider language="zh-CN">
					<ProviderThinkingLevels
						levels={current}
						onChange={(next) => {
							changes.push(next);
						}}
						label="思考档位"
						anchor="prov-levels-row-1"
					/>
				</I18nProvider>,
			);
		});
	};
	render(levels);
	return { changes, rerender: render };
}

/** 点开思考档位菜单。 */
function openMenu(): void {
	const trigger = container.querySelector<HTMLButtonElement>(".prov-levels-trigger");
	act(() => trigger?.click());
}

describe("思考档位单元格", () => {
	it("格子里写最高一档,一档都没有时是一道横线", () => {
		mount(["off", "low", "high"]);
		expect(container.querySelector(".prov-levels-value")?.textContent).toBe("high");

		mount([]);
		expect(container.querySelector(".prov-levels-value")?.textContent).toBe("—");
	});

	it("菜单默认不挂载,点开后 Portal 到 body 并带七档与锚点定位", () => {
		mount(["off", "high"]);
		expect(document.querySelector(".prov-levels-menu")).toBeNull();

		openMenu();
		const menu = document.querySelector(".prov-levels-menu");
		expect(menu?.parentElement).toBe(document.body);
		expect(menu?.id).toBe("prov-levels-row-1");
		expect(menu?.getAttribute("popover")).toBeNull();

		const trigger = container.querySelector(".prov-levels-trigger");
		expect(trigger?.getAttribute("aria-expanded")).toBe("true");
		expect(trigger?.getAttribute("style")).toContain("anchor-name: --prov-levels-row-1");
		expect(menu?.getAttribute("style")).toContain("position-anchor: --prov-levels-row-1");

		const boxes = [
			...document.querySelectorAll<HTMLInputElement>('.prov-levels-menu input[type="checkbox"]'),
		];
		expect(boxes).toHaveLength(7);
		expect(boxes.filter((box) => box.checked)).toHaveLength(2);
		expect(document.querySelectorAll(".prov-levels-name")[0]?.textContent).toBe("off");
		expect(document.querySelectorAll(".prov-levels-name")[6]?.textContent).toBe("max");
	});

	it("勾一档交回整组,顺序按七档排", () => {
		const { changes } = mount(["off", "high"]);
		openMenu();
		const low = document.querySelector<HTMLInputElement>('[data-level="low"] input');
		act(() => low?.click());
		expect(changes).toEqual([["off", "low", "high"]]);
	});

	it("取消一档交回去掉之后的那组", () => {
		const { changes } = mount(["off", "high"]);
		openMenu();
		const off = document.querySelector<HTMLInputElement>('[data-level="off"] input');
		act(() => off?.click());
		expect(changes).toEqual([["high"]]);
	});

	it("按 Escape 收起菜单并把焦点还给触发按钮", () => {
		mount(["off"]);
		openMenu();
		const menu = document.querySelector<HTMLElement>(".prov-levels-menu");
		const trigger = container.querySelector<HTMLButtonElement>(".prov-levels-trigger");
		expect(menu).not.toBeNull();

		act(() => {
			menu?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
		});
		expect(document.querySelector(".prov-levels-menu")).toBeNull();
		expect(document.activeElement).toBe(trigger);
	});

	it("点击菜单外部区域会收起菜单", () => {
		mount(["off"]);
		openMenu();
		expect(document.querySelector(".prov-levels-menu")).not.toBeNull();

		act(() => {
			document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
		});
		expect(document.querySelector(".prov-levels-menu")).toBeNull();
	});
});
