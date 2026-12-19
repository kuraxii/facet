// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { pageLayerStack } from "../layer-stack.ts";
import { INITIAL_SIDEBAR_FILTER } from "./inbox-filter.ts";
import { SidebarFilters } from "./SidebarFilters.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("SidebarFilters", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		pageLayerStack.clear();
		container = document.createElement("div");
		container.className = "sb";
		document.body.append(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
		pageLayerStack.clear();
	});

	function render(overrides: Partial<Parameters<typeof SidebarFilters>[0]> = {}): {
		onHostChange: ReturnType<typeof vi.fn>;
		onProjectChange: ReturnType<typeof vi.fn>;
	} {
		const onHostChange = vi.fn();
		const onProjectChange = vi.fn();
		act(() => {
			root.render(
				createElement(I18nProvider, {
					language: "en",
					children: createElement(SidebarFilters, {
						state: INITIAL_SIDEBAR_FILTER,
						hostOptions: {
							all: 3,
							items: [
								{ endpoint: "local", label: "This computer", isLocal: true, count: 1 },
								{ endpoint: "laptop", label: "laptop", isLocal: false, count: 2 },
							],
						},
						projectOptions: { all: 3, noProject: 1, items: [{ name: "facet", count: 2 }] },
						onHostChange,
						onProjectChange,
						...overrides,
					}),
				}),
			);
		});
		return { onHostChange, onProjectChange };
	}

	it("主机菜单显示全部主机与各主机数量，选中后回调端点", () => {
		const { onHostChange } = render();
		const hostButton = container.querySelector<HTMLButtonElement>('button[aria-label="Filter by host"]');
		expect(hostButton).not.toBeNull();
		act(() => hostButton?.click());
		const menu = container.querySelector('[role="menu"]');
		expect(menu?.textContent).toContain("All hosts");
		expect(menu?.textContent).toContain("This computer");
		expect(menu?.textContent).toContain("laptop");
		expect(container.querySelector('[aria-checked="true"]')?.textContent).toContain("All hosts");
		const laptop = [...container.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')].find((item) =>
			item.textContent?.includes("laptop"),
		);
		act(() => laptop?.click());
		expect(onHostChange).toHaveBeenCalledWith("laptop");
		expect(container.querySelector('[role="menu"]')).toBeNull();
	});

	it("项目菜单显示全部项目、项目与无项目，选中后回调对应筛选", () => {
		const { onProjectChange } = render();
		const projectButton = container.querySelector<HTMLButtonElement>(
			'button[aria-label="Filter by project"]',
		);
		act(() => projectButton?.click());
		const items = [...container.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
		expect(items.map((item) => item.textContent)).toEqual(["All projects3", "facet2", "No project1"]);
		const none = items.find((item) => item.textContent?.includes("No project"));
		act(() => none?.click());
		expect(onProjectChange).toHaveBeenCalledWith({ kind: "none" });
	});
});
