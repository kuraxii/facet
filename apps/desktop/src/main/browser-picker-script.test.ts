// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
	computeCaptureCropRect,
	type PickableElement,
	type PickableRoot,
	uniqueCssSelector,
} from "./browser-picker-script.ts";

interface TestShadowRoot extends PickableRoot {
	innerHTML: string;
	querySelector(selector: string): PickableElement | null;
	querySelectorAll(selector: string): ArrayLike<PickableElement>;
}

interface TestElement extends PickableElement {
	attachShadow(init: { mode: "open" | "closed" }): TestShadowRoot;
}

declare const document: {
	body: { innerHTML: string };
	getElementById(id: string): TestElement | null;
	querySelector(selector: string): TestElement | null;
	querySelectorAll(selector: string): ArrayLike<TestElement>;
};

describe("computeCaptureCropRect", () => {
	it("按设备像素比放大并左上 floor、右下 ceil 裁剪", () => {
		expect(
			computeCaptureCropRect({ x: 10.7, y: 20.8, width: 50.2, height: 30.1 }, 2, { width: 800, height: 600 }),
		).toEqual({
			x: 21,
			y: 41,
			width: 101,
			height: 61,
		});
	});

	it("元素完全滚出视口或零尺寸时返回 undefined", () => {
		expect(
			computeCaptureCropRect({ x: -120, y: 10, width: 100, height: 40 }, 1, { width: 800, height: 600 }),
		).toBeUndefined();
		expect(
			computeCaptureCropRect({ x: 900, y: 10, width: 40, height: 40 }, 1, { width: 800, height: 600 }),
		).toBeUndefined();
		expect(
			computeCaptureCropRect({ x: 10, y: 10, width: 0, height: 40 }, 1, { width: 800, height: 600 }),
		).toBeUndefined();
	});
});

describe("uniqueCssSelector", () => {
	it("有唯一 id 时直接命中 #id，否则生成可唯一匹配的选择器链", () => {
		document.body.innerHTML = `
			<div id="app">
				<ul>
					<li><button>取消</button></li>
					<li><button id="submit-btn">提交</button></li>
				</ul>
			</div>
		`;
		const submit = document.getElementById("submit-btn");
		const cancel = document.querySelector("li button");
		if (submit === null || cancel === null) {
			throw new Error("DOM 未构造好");
		}
		expect(uniqueCssSelector(submit)).toBe("#submit-btn");
		const cancelSel = uniqueCssSelector(cancel);
		expect(document.querySelectorAll(cancelSel)).toHaveLength(1);
		expect(document.querySelector(cancelSel)).toBe(cancel);
	});

	it("穿透 Shadow DOM 时使用 ' >>> ' 连接宿主与内部节点", () => {
		document.body.innerHTML = `<div id="card"></div>`;
		const card = document.getElementById("card");
		if (card === null) throw new Error("missing card");
		const shadow = card.attachShadow({ mode: "open" });
		shadow.innerHTML = `<section><button>第一</button><button>第二</button></section>`;
		const second = shadow.querySelectorAll("button")[1];
		if (second === undefined) throw new Error("missing shadow button");

		const selector = uniqueCssSelector(second);
		expect(selector).toContain(" >>> ");
		const [hostSel, innerSel] = selector.split(" >>> ");
		expect(hostSel).toBe("#card");
		expect(innerSel).toBeDefined();
		if (innerSel !== undefined) {
			expect(shadow.querySelector(innerSel)).toBe(second);
		}
	});
});
