// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionMenu } from "./SidebarMenus.tsx";
import type { SidebarSession } from "./sidebar-model.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SESSION: SidebarSession = {
	path: "/work/a/s1.jsonl",
	title: "运行中的会话",
	modified: 1_700_000_000_000,
	timeText: "刚刚",
	isRunning: true,
	bucket: "done",
	project: "facet",
	cwd: "/work/a",
	host: "本机",
	isPinned: false,
};

describe("SessionMenu", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		vi.useFakeTimers();
		container = document.createElement("div");
		container.className = "sb";
		document.body.append(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
		vi.useRealTimers();
	});

	function renderMenu(
		onClose: () => void,
		session: SidebarSession = SESSION,
		onDelete: () => void = () => {},
		onAutoRename?: (path: string) => Promise<void>,
	): void {
		act(() => {
			root.render(
				createElement(SessionMenu, {
					session,
					position: { x: 10, y: 10 },
					onClose,
					onRename: async () => {},
					onAutoRename,
					onDelete,
					onReveal: async () => {},
					onArchive: async () => {},
					onPin: async () => {},
				}),
			);
		});
	}

	it("keeps focus on the rename input across parent re-renders with new callbacks", () => {
		renderMenu(() => {});
		act(() => {
			vi.runAllTimers();
		});

		const renameButton = container.querySelector<HTMLButtonElement>(".ui-menu-item");
		expect(renameButton).not.toBeNull();
		act(() => {
			renameButton?.click();
		});

		const input = container.querySelector<HTMLInputElement>(".sb-rename input");
		expect(input).not.toBeNull();
		expect(document.activeElement).toBe(input);

		// 模拟运行中流式刷新触发父组件重渲染并传入新的 onClose 引用
		renderMenu(() => {}, { ...SESSION, modified: SESSION.modified + 1000 });
		act(() => {
			vi.runAllTimers();
		});

		expect(document.activeElement).toBe(input);
	});

	it("ignores scroll events outside the sidebar and while renaming", () => {
		const onClose = vi.fn();
		renderMenu(onClose);

		const chatArea = document.createElement("div");
		chatArea.className = "chat-viewport";
		document.body.append(chatArea);
		try {
			// 聊天区流式自动滚底不关闭侧栏菜单
			act(() => {
				chatArea.dispatchEvent(new Event("scroll", { bubbles: false }));
			});
			expect(onClose).not.toHaveBeenCalled();

			// 进入改名状态后，侧栏滚动也不关闭菜单
			const renameButton = container.querySelector<HTMLButtonElement>(".ui-menu-item");
			act(() => {
				renameButton?.click();
			});
			act(() => {
				container.dispatchEvent(new Event("scroll", { bubbles: false }));
			});
			expect(onClose).not.toHaveBeenCalled();
		} finally {
			chatArea.remove();
		}
	});

	it("closes the menu and delegates delete confirmation without rendering inline confirm", () => {
		const onClose = vi.fn();
		const onDelete = vi.fn();
		renderMenu(onClose, SESSION, onDelete);

		const deleteButton = [...container.querySelectorAll<HTMLButtonElement>(".ui-menu-item")].find(
			(button) => button.getAttribute("data-tone") === "danger",
		);
		expect(deleteButton).not.toBeUndefined();
		act(() => {
			deleteButton?.click();
		});

		expect(onClose).toHaveBeenCalledTimes(1);
		expect(onDelete).toHaveBeenCalledTimes(1);
		expect(container.querySelector(".sb-confirm")).toBeNull();
	});

	it("invokes onAutoRename and closes the menu when auto-rename is clicked", async () => {
		const onClose = vi.fn();
		const onAutoRename = vi.fn(async () => {});
		renderMenu(onClose, { ...SESSION, isRunning: false }, () => {}, onAutoRename);

		const buttons = [...container.querySelectorAll<HTMLButtonElement>(".ui-menu-item")];
		const autoRenameButton = buttons[1];
		expect(autoRenameButton).not.toBeUndefined();
		await act(async () => {
			autoRenameButton?.click();
			await Promise.resolve();
		});

		expect(onAutoRename).toHaveBeenCalledWith(SESSION.path);
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("disables auto-rename while the session is not idle", () => {
		const onAutoRename = vi.fn(async () => {});
		renderMenu(
			() => {},
			{ ...SESSION, isRunning: true },
			() => {},
			onAutoRename,
		);

		const buttons = [...container.querySelectorAll<HTMLButtonElement>(".ui-menu-item")];
		const autoRenameButton = buttons[1];
		expect(autoRenameButton?.disabled).toBe(true);
		act(() => {
			autoRenameButton?.click();
		});
		expect(onAutoRename).not.toHaveBeenCalled();
	});
});
