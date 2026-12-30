import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionMenu } from "./SidebarMenus.tsx";
import type { SidebarSession } from "./sidebar-model.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SESSION: SidebarSession = {
	path: "/work/a/s1.jsonl",
	title: "原会话名",
	modified: 1_700_000_000_000,
	timeText: "刚刚",
	isRunning: true,
	bucket: "running",
	project: "a",
	cwd: "/work/a",
	host: "本地",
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
		options: {
			onRename?: () => void;
			onDelete?: () => void;
			onAutoRename?: (path: string) => Promise<void>;
			isAutoRenaming?: boolean;
		} = {},
	): void {
		act(() => {
			root.render(
				createElement(SessionMenu, {
					session,
					position: { x: 10, y: 10 },
					onClose,
					onRename: options.onRename ?? (() => {}),
					onAutoRename: options.onAutoRename,
					isAutoRenaming: options.isAutoRenaming,
					onDelete: options.onDelete ?? (() => {}),
					onReveal: async () => {},
					onArchive: async () => {},
					onPin: async () => {},
				}),
			);
		});
	}

	it("closes the menu and delegates rename to modal without inline input", () => {
		const onClose = vi.fn();
		const onRename = vi.fn();
		renderMenu(onClose, SESSION, { onRename });

		const renameButton = container.querySelector<HTMLButtonElement>(".ui-menu-item");
		expect(renameButton).not.toBeNull();
		act(() => {
			renameButton?.click();
		});

		expect(onClose).toHaveBeenCalledTimes(1);
		expect(onRename).toHaveBeenCalledTimes(1);
		expect(container.querySelector(".sb-rename")).toBeNull();
	});

	it("ignores scroll events outside the sidebar", () => {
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
		} finally {
			chatArea.remove();
		}
	});

	it("closes the menu and delegates delete confirmation without rendering inline confirm", () => {
		const onClose = vi.fn();
		const onDelete = vi.fn();
		renderMenu(onClose, SESSION, { onDelete });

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

	it("closes the menu immediately and invokes onAutoRename when auto-rename is clicked", () => {
		const onClose = vi.fn();
		const onAutoRename = vi.fn(() => new Promise<void>(() => {}));
		renderMenu(onClose, { ...SESSION, isRunning: false }, { onAutoRename });

		const buttons = [...container.querySelectorAll<HTMLButtonElement>(".ui-menu-item")];
		const autoRenameButton = buttons[1];
		expect(autoRenameButton).not.toBeUndefined();
		act(() => {
			autoRenameButton?.click();
		});

		expect(onClose).toHaveBeenCalledTimes(1);
		expect(onAutoRename).toHaveBeenCalledWith(SESSION.path);
	});

	it("disables auto-rename while the session is not idle or already auto-renaming", () => {
		const onAutoRename = vi.fn(async () => {});
		renderMenu(() => {}, { ...SESSION, isRunning: true }, { onAutoRename });

		let buttons = [...container.querySelectorAll<HTMLButtonElement>(".ui-menu-item")];
		expect(buttons[1]?.disabled).toBe(true);
		act(() => {
			buttons[1]?.click();
		});
		expect(onAutoRename).not.toHaveBeenCalled();

		renderMenu(() => {}, { ...SESSION, isRunning: false }, { onAutoRename, isAutoRenaming: true });
		buttons = [...container.querySelectorAll<HTMLButtonElement>(".ui-menu-item")];
		expect(buttons[1]?.disabled).toBe(true);
		act(() => {
			buttons[1]?.click();
		});
		expect(onAutoRename).not.toHaveBeenCalled();
	});
});
