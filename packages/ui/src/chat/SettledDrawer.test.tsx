import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pageLayerStack } from "../layer-stack.ts";
import { LAYOUT_PX } from "../layout/layout-contract.ts";
import type { SidebarSettledItem } from "./inbox-model.ts";
import { SettledDrawer, SettledRow } from "./SettledDrawer.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

describe("收起区", () => {
	it("折叠时只露头部与条数", () => {
		const html = renderDrawer();
		expect(html).toContain("已收起");
		expect(html).toContain("1");
		// 列表留在 DOM 里等展开动画，收起态靠 CSS 裁剪与隐藏，不带展开态类名
		expect(html).toContain('class="settled-drawer"');
		expect(html).not.toContain("is-open");
		expect(html).toContain("settled-body");
	});

	it("没有条目时整块不渲染", () => {
		expect(renderDrawer({ items: [] })).toBe("");
	});

	it("一行只保留内嵌展开入口，不展示时间与菜单按钮", () => {
		const plain = renderRow();
		expect(plain).toContain("压测脚本");
		expect(plain).not.toContain("刚刚");
		expect(plain).toContain("settled-reopen");
		expect(plain).toContain('aria-label="展开"');
		expect(plain).not.toContain('aria-label="会话操作"');
		expect(plain).not.toContain('aria-label="归档"');

		const withMenu = renderRow({ onArchive: () => {}, onDelete: () => {} });
		expect(withMenu).toContain("settled-reopen");
		expect(withMenu).toContain('aria-label="展开"');
		expect(withMenu).not.toContain('aria-label="会话操作"');
		expect(withMenu).not.toContain('aria-label="归档"');
	});

	it("当前打开着的那一条带选中底子", () => {
		// 选中态由原语行给（`data-active`），不再手写 `is-on` 类名
		expect(renderRow({ isActive: true })).toContain('data-active="true"');
		expect(renderRow()).not.toContain('data-active="true"');
	});

	it("展开后上沿才出现分隔条，双击它复位回缺省高度", async () => {
		const onHeightChange = vi.fn();
		await act(async () => {
			root.render(
				createElement(SettledDrawer, {
					items: [ITEM],
					activeKey: undefined,
					onSelect: () => {},
					onReopen: () => {},
					height: 200,
					onHeightChange,
				}),
			);
		});
		// 折叠时既没有分隔条，也不把拖出来的高度挂在抽屉上
		expect(container.querySelector(".settled-sash")).toBeNull();
		const drawer = container.querySelector<HTMLElement>(".settled-drawer");
		expect(drawer?.style.getPropertyValue("--settled-height")).toBe("");

		const toggle = container.querySelector<HTMLButtonElement>(".settled-toggle");
		await act(async () => {
			toggle?.click();
		});
		expect(drawer?.style.getPropertyValue("--settled-height")).toBe("200px");
		const sash = container.querySelector<HTMLElement>(".settled-sash");
		expect(sash?.getAttribute("aria-orientation")).toBe("horizontal");

		await act(async () => {
			sash?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
		});
		expect(onHeightChange).toHaveBeenCalledWith(undefined);
	});

	it("没拖过时展开用下限那一档高度", async () => {
		const onHeightChange = vi.fn();
		await act(async () => {
			root.render(
				createElement(SettledDrawer, {
					items: [ITEM],
					activeKey: undefined,
					onSelect: () => {},
					onReopen: () => {},
					onHeightChange,
				}),
			);
		});
		const toggle = container.querySelector<HTMLButtonElement>(".settled-toggle");
		await act(async () => {
			toggle?.click();
		});
		const drawer = container.querySelector<HTMLElement>(".settled-drawer");
		expect(drawer?.style.getPropertyValue("--settled-height")).toBe(
			`${LAYOUT_PX.sidebar.settledMinHeight}px`,
		);
		expect(drawer?.className).toBe("settled-drawer is-open");
		expect(container.querySelector(".settled-sash")).not.toBeNull();
	});

	it("没给高度回调时不出现分隔条", async () => {
		await act(async () => {
			root.render(
				createElement(SettledDrawer, {
					items: [ITEM],
					activeKey: undefined,
					onSelect: () => {},
					onReopen: () => {},
				}),
			);
		});
		const toggle = container.querySelector<HTMLButtonElement>(".settled-toggle");
		await act(async () => {
			toggle?.click();
		});
		expect(container.querySelector(".settled-sash")).toBeNull();
	});

	it("右键打开菜单并提供归档与带二次确认的删除动作，失败时保留错误提示", async () => {
		const onArchive = vi
			.fn()
			.mockRejectedValueOnce(new Error("archive failed"))
			.mockResolvedValueOnce(undefined);
		const onDelete = vi.fn().mockResolvedValue(undefined);

		act(() => {
			root.render(
				<ul>
					<SettledRow
						item={ITEM}
						isActive={false}
						onSelect={() => {}}
						onReopen={() => {}}
						onArchive={onArchive}
						onDelete={onDelete}
					/>
				</ul>,
			);
		});

		// 行内不渲染菜单按钮，右键行才弹出菜单
		expect(container.querySelector('button[aria-label="会话操作"]')).toBeNull();
		const rowButton = container.querySelector<HTMLButtonElement>("button.settled-main");
		expect(rowButton).not.toBeNull();
		act(() => {
			rowButton?.dispatchEvent(
				new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 48, clientY: 120 }),
			);
		});

		const menu = document.body.querySelector<HTMLElement>('.settled-menu[role="menu"]');
		expect(menu).not.toBeNull();
		const menuButtons = [...(menu?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
		expect(menuButtons.map((button) => button.textContent?.trim())).toEqual(["归档", "删除"]);

		// 归档失败时错误留在菜单内，不关闭菜单
		await act(async () => {
			menuButtons[0]?.click();
			await Promise.resolve();
		});
		expect(onArchive).toHaveBeenCalledWith(ITEM);
		expect(document.body.querySelector(".settled-menu .sb-menu-error")?.textContent).toBe("archive failed");

		// 再次点击归档成功后关闭菜单
		await act(async () => {
			document.body.querySelector<HTMLButtonElement>('.settled-menu button[role="menuitem"]')?.click();
			await Promise.resolve();
		});
		expect(onArchive).toHaveBeenCalledTimes(2);
		expect(document.body.querySelector(".settled-menu")).toBeNull();

		// 再次右键打开菜单并按 Esc 收起，焦点回到行按钮
		act(() => {
			rowButton?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
		});
		const reopenedMenu = document.body.querySelector<HTMLElement>('.settled-menu[role="menu"]');
		expect(reopenedMenu).not.toBeNull();
		act(() => {
			reopenedMenu?.dispatchEvent(
				new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
			);
		});
		expect(document.body.querySelector(".settled-menu")).toBeNull();
		expect(document.activeElement).toBe(rowButton);

		// 右键菜单点击删除后收起菜单并弹出统一确认弹窗
		act(() => {
			rowButton?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
		});
		const deleteTrigger = [
			...(document.body.querySelectorAll<HTMLButtonElement>(".settled-menu button") ?? []),
		].find((button) => button.textContent?.trim() === "删除");
		act(() => deleteTrigger?.click());

		expect(document.body.querySelector(".settled-menu")).toBeNull();
		const confirmDialog = document.body.querySelector<HTMLDialogElement>("dialog.dialog.is-confirm");
		expect(confirmDialog).not.toBeNull();
		expect(confirmDialog?.textContent).toContain("删除会话？");
		expect(confirmDialog?.textContent).toContain(ITEM.title);
		const confirmDelete = confirmDialog?.querySelector<HTMLButtonElement>(
			".dialog-actions button[data-variant='danger']",
		);
		await act(async () => {
			confirmDelete?.click();
			await Promise.resolve();
		});
		expect(onDelete).toHaveBeenCalledWith(ITEM);
		expect(document.body.querySelector("dialog.dialog.is-confirm")).toBeNull();
	});

	it("未提供归档和删除回调时，右键不弹出菜单", () => {
		act(() => {
			root.render(
				<ul>
					<SettledRow item={ITEM} isActive={false} onSelect={() => {}} onReopen={() => {}} />
				</ul>,
			);
		});
		const rowButton = container.querySelector<HTMLButtonElement>("button.settled-main");
		act(() => {
			rowButton?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
		});
		expect(document.body.querySelector(".settled-menu")).toBeNull();
	});

	it("超过 10 条时直接渲染全部条目且不出现分页按钮", async () => {
		const many: SidebarSettledItem[] = Array.from({ length: 30 }, (_, index) => ({
			...ITEM,
			key: `local::/work/a/s${index + 1}.jsonl`,
			file: `/work/a/s${index + 1}.jsonl`,
			title: `会话 ${index + 1}`,
		}));
		await act(async () => {
			root.render(
				createElement(SettledDrawer, {
					items: many,
					activeKey: undefined,
					onSelect: () => {},
					onReopen: () => {},
				}),
			);
		});
		expect(container.querySelectorAll("li.settled-item")).toHaveLength(30);
		expect(container.querySelector(".settled-more")).toBeNull();
	});
});
