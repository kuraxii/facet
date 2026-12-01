import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SidebarSettledItem } from "./inbox-model.ts";
import { SettledDrawer, SettledRow } from "./SettledDrawer.tsx";

/** 一条收起区条目，只给用例关心的字段。 */
const ITEM: SidebarSettledItem = {
	key: "local::/work/a/s1.jsonl",
	endpoint: "local",
	file: "/work/a/s1.jsonl",
	hostLabel: "本机",
	isLocal: true,
	hostOnline: true,
	projectName: "facet",
	projectMonogram: "FA",
	cwd: "/work/a",
	title: "压测脚本",
	agentId: "pi",
	settledAt: 1_700_000_000_000,
	timeText: "刚刚",
};

function renderRow(props: Partial<Parameters<typeof SettledRow>[0]> = {}): string {
	return renderToStaticMarkup(
		createElement(SettledRow, {
			item: ITEM,
			isActive: false,
			onSelect: () => {},
			onReopen: () => {},
			...props,
		}),
	);
}

function renderDrawer(props: Partial<Parameters<typeof SettledDrawer>[0]> = {}): string {
	return renderToStaticMarkup(
		createElement(SettledDrawer, {
			items: [ITEM],
			activeKey: undefined,
			onSelect: () => {},
			onReopen: () => {},
			...props,
		}),
	);
}

describe("收起区", () => {
	it("折叠时只露头部与条数", () => {
		const html = renderDrawer();
		expect(html).toContain("已收起");
		expect(html).toContain("1");
		expect(html).not.toContain("压测脚本");
	});

	it("没有条目时整块不渲染", () => {
		expect(renderDrawer({ items: [] })).toBe("");
	});

	it("一行有展开入口，给了归档回调才多一个归档入口", () => {
		const plain = renderRow();
		expect(plain).toContain("压测脚本");
		expect(plain).toContain('aria-label="展开"');
		expect(plain).not.toContain('aria-label="归档"');

		const withArchive = renderRow({ onArchive: () => {} });
		expect(withArchive).toContain('aria-label="归档"');
		expect(withArchive).toContain('aria-label="展开"');
	});

	it("当前打开着的那一条带选中底子", () => {
		// 选中态由原语行给（`data-active`），不再手写 `is-on` 类名
		expect(renderRow({ isActive: true })).toContain('data-active="true"');
		expect(renderRow()).not.toContain('data-active="true"');
	});
});
