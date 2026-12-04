// @vitest-environment jsdom
/**
 * 顶栏 Overview 按钮与快捷菜单交互单测。
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { pageLayerStack } from "../layer-stack.ts";
import { WorkspaceOverviewButton, type WorkspaceOverviewButtonProps } from "./workspace-overview-button.tsx";
import type { WorkspaceTabItem } from "./workspace-tab-bar.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;

afterEach(() => {
	act(() => root?.unmount());
	root = undefined;
	pageLayerStack.clear();
	document.body.innerHTML = "";
});

const ITEMS: readonly WorkspaceTabItem[] = [
	{ id: "files", label: "Files", icon: <span data-icon="files" /> },
	{ id: "changes", label: "Review", icon: <span data-icon="changes" /> },
	{ id: "terminal", label: "Terminal", icon: <span data-icon="terminal" /> },
];

function renderOverview(props: Partial<WorkspaceOverviewButtonProps> = {}): HTMLElement {
	const host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	act(() => {
		root?.render(
			<I18nProvider language="en">
				<WorkspaceOverviewButton
					items={ITEMS}
					isPanelOpen={false}
					activeTab={null}
					onOpenTab={() => {}}
					{...props}
				/>
			</I18nProvider>,
		);
	});
	return host;
}

describe("WorkspaceOverviewButton", () => {
	it("点击按钮展开 Overview 菜单，把 Review 排在首位并展示增删统计", () => {
		const onOpenOverview = vi.fn();
		const host = renderOverview({
			isPanelOpen: true,
			activeTab: "changes",
			reviewStats: { isRepo: true, files: 3, added: 200, removed: 140 },
			onOpenOverview,
		});

		const trigger = host.querySelector<HTMLButtonElement>(".chrome-overview-btn");
		expect(trigger).not.toBeNull();
		expect(trigger?.getAttribute("aria-expanded")).toBe("false");

		act(() => {
			trigger?.click();
		});

		expect(onOpenOverview).toHaveBeenCalledTimes(1);
		expect(trigger?.getAttribute("aria-expanded")).toBe("true");
		const menu = document.body.querySelector(".chrome-overview-menu");
		expect(menu).not.toBeNull();
		expect(menu?.querySelector(".chrome-overview-title")?.textContent).toBe("Overview");

		const rows = [...(menu?.querySelectorAll<HTMLButtonElement>(".chrome-overview-item") ?? [])];
		expect(rows.map((row) => row.dataset.tab)).toEqual(["changes", "files", "terminal"]);
		expect(rows[0]?.dataset.active).toBe("true");
		expect(rows[0]?.querySelector(".chrome-overview-add")?.textContent).toBe("+200");
		expect(rows[0]?.querySelector(".chrome-overview-del")?.textContent).toBe("−140");
	});

	it("点击菜单项直接打开对应侧栏工具并收起浮层", () => {
		const onOpenTab = vi.fn();
		const host = renderOverview({ onOpenTab });

		act(() => {
			host.querySelector<HTMLButtonElement>(".chrome-overview-btn")?.click();
		});

		const filesRow = document.body.querySelector<HTMLButtonElement>(
			'.chrome-overview-item[data-tab="files"]',
		);
		expect(filesRow).not.toBeNull();

		act(() => {
			filesRow?.click();
		});

		expect(onOpenTab).toHaveBeenCalledWith("files");
		expect(document.body.querySelector(".chrome-overview-menu")).toBeNull();
	});

	it("右上角更多菜单支持刷新变更、切换右栏，且按 Esc 逐层关闭", () => {
		const onRefreshReview = vi.fn();
		const onTogglePanel = vi.fn();
		const host = renderOverview({
			isPanelOpen: false,
			canTogglePanel: true,
			onRefreshReview,
			onTogglePanel,
		});

		act(() => {
			host.querySelector<HTMLButtonElement>(".chrome-overview-btn")?.click();
		});
		act(() => {
			document.body.querySelector<HTMLButtonElement>(".chrome-overview-more")?.click();
		});

		const subMenu = document.body.querySelector(".chrome-overview-actions-menu");
		expect(subMenu).not.toBeNull();
		const actions = [...(subMenu?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
		expect(actions).toHaveLength(2);

		act(() => {
			actions[0]?.click();
		});
		expect(onRefreshReview).toHaveBeenCalledTimes(1);
		expect(document.body.querySelector(".chrome-overview-actions-menu")).toBeNull();
		expect(document.body.querySelector(".chrome-overview-menu")).not.toBeNull();

		// 再次打开二级菜单，按一次 Esc 只关掉二级菜单
		act(() => {
			document.body.querySelector<HTMLButtonElement>(".chrome-overview-more")?.click();
		});
		expect(document.body.querySelector(".chrome-overview-actions-menu")).not.toBeNull();

		act(() => {
			document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
		});
		expect(document.body.querySelector(".chrome-overview-actions-menu")).toBeNull();
		expect(document.body.querySelector(".chrome-overview-menu")).not.toBeNull();

		// 再按一次 Esc 关掉 Overview 浮层
		act(() => {
			document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
		});
		expect(document.body.querySelector(".chrome-overview-menu")).toBeNull();
	});
});
