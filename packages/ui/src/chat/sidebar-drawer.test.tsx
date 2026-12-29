/**
 * 侧栏页脚设置按钮的渲染：
 * 页脚占整行的设置入口使用 `ListRow` 渲染（无悬浮提示浮层），并透传激活态。
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SessionSidebar } from "./SessionSidebar.tsx";

function render(isSettingsOpen = false): string {
	return renderToStaticMarkup(
		createElement(SessionSidebar, {
			activeCards: [],
			settledItems: [],
			activeKey: undefined,
			onSelectTarget: () => {},
			onSettle: () => {},
			onReopen: () => {},
			onStartNew: () => {},
			canCreate: true,
			onOpenSearch: () => {},
			onOpenSettings: () => {},
			isSettingsOpen,
			settledHeight: undefined,
			onSettledHeightChange: () => {},
		}),
	);
}

describe("侧栏页脚设置按钮", () => {
	it("侧栏固定使用 .sb 类名，不再挂抽屉状态", () => {
		const html = render();
		expect(html).toContain('class="sb"');
		expect(html).not.toMatch(/<aside[^>]*\bis-open\b/);
	});

	it("页脚渲染占据整行的设置按钮且不挂悬浮提示，并反映激活态", () => {
		const idleHtml = render(false);
		expect(idleHtml).toContain('class="ui-row sb-settings"');
		const footHtml = idleHtml.slice(idleHtml.indexOf("<footer"), idleHtml.indexOf("</footer>"));
		expect(footHtml).not.toContain("ui-icon-btn");
		expect(idleHtml).not.toContain("pop-tip");
		expect(idleHtml).not.toContain("sb-foot-btn");
		expect(idleHtml).not.toContain('data-active="true"');

		const activeHtml = render(true);
		expect(activeHtml).toContain('data-active="true"');
	});

	it("队列与收起区同在一个可分配高度的正文列里", () => {
		const html = render();
		const body = html.indexOf('class="sb-body"');
		expect(body).toBeGreaterThan(-1);
		expect(html.indexOf("scroll-y sb-queue")).toBeGreaterThan(body);
	});
});
