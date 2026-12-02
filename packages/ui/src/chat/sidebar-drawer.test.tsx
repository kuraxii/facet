/**
 * 窄屏抽屉与侧栏页脚设置按钮的渲染：
 * 1. 窄屏抽屉是否展开由属性决定，展开时带 is-open；
 * 2. 页脚只留设置按钮，按 `IconButton` 幽灵图标按钮几何渲染，与原主机按钮样式对齐。
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SessionSidebar } from "./SessionSidebar.tsx";

function render(isOpen: boolean | undefined, isSettingsOpen = false): string {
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
			...(isOpen === undefined ? {} : { isOpen }),
		}),
	);
}

describe("侧栏抽屉与页脚设置按钮", () => {
	it("展开时带 is-open，收起时不带", () => {
		expect(render(true)).toContain('class="sb is-open"');
		expect(render(false)).toContain('class="sb"');
	});

	it("不给属性时按展开处理，宽屏不需要抽屉状态", () => {
		expect(render(undefined)).toContain('class="sb is-open"');
	});

	it("页脚使用 IconButton 渲染设置按钮且反映激活态", () => {
		const idleHtml = render(true, false);
		expect(idleHtml).toContain('class="ui-icon-btn"');
		expect(idleHtml).not.toContain("sb-foot-btn");
		expect(idleHtml).not.toContain('data-active="true"');

		const activeHtml = render(true, true);
		expect(activeHtml).toContain('data-active="true"');
	});
});
