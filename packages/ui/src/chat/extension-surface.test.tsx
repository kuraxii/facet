import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { ExtensionStatusBar, ExtensionWidgetList } from "./ExtensionSurface.tsx";

describe("ExtensionStatusBar", () => {
	it("无有效状态时不渲染节点，有状态时按 key 展示只读胶囊", async () => {
		const host = document.createElement("div");
		const root = createRoot(host);
		await act(async () => {
			root.render(createElement(ExtensionStatusBar, { statuses: { empty: "   " } }));
		});
		expect(host.childElementCount).toBe(0);

		await act(async () => {
			root.render(createElement(ExtensionStatusBar, { statuses: { git: "main", lint: "PASS" } }));
		});
		const chips = [...host.querySelectorAll("[data-status-key]")];
		expect(chips.map((el) => [el.getAttribute("data-status-key"), el.textContent])).toEqual([
			["git", "main"],
			["lint", "PASS"],
		]);

		await act(async () => {
			root.unmount();
		});
	});
});

describe("ExtensionWidgetList", () => {
	it("无小部件时不渲染节点，有小部件时逐行展示文本", async () => {
		const host = document.createElement("div");
		const root = createRoot(host);
		await act(async () => {
			root.render(createElement(ExtensionWidgetList, { widgets: [] }));
		});
		expect(host.childElementCount).toBe(0);

		await act(async () => {
			root.render(
				createElement(ExtensionWidgetList, {
					widgets: [{ key: "summary", lines: ["第一行", "第二行"], placement: "aboveEditor" }],
				}),
			);
		});
		const card = host.querySelector('[data-widget-key="summary"]');
		expect(card).not.toBeNull();
		expect(card?.querySelector(".extension-widget-line")?.textContent).toBe("第一行\n第二行");

		await act(async () => {
			root.unmount();
		});
	});
});
