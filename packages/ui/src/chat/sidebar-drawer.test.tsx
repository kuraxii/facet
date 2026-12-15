/**
 * 侧栏页脚设置按钮的渲染：
 * 页脚只留设置按钮，按 `IconButton` 幽灵图标按钮几何渲染，与原主机按钮样式对齐。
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
		}),
	);
}

describe("侧栏页脚设置按钮", () => {
	it("侧栏固定使用 .sb 类名，不再挂抽屉状态", () => {
		expect(render()).toContain('class="sb"');
		expect(render()).not.toContain("is-open");
	});

	it("页脚使用 IconButton 渲染设置按钮且反映激活态", () => {
		const idleHtml = render(false);
		expect(idleHtml).toContain('class="ui-icon-btn"');
		expect(idleHtml).not.toContain("sb-foot-btn");
		expect(idleHtml).not.toContain('data-active="true"');

		const activeHtml = render(true);
		expect(activeHtml).toContain('data-active="true"');
	});
});
