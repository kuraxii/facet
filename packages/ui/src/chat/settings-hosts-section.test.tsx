/**
 * 设置页主机选择器、「远程主机 → SSH 主机」卡片列表与添加/配置 SSH 主机弹窗的交互测试。
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { pageLayerStack } from "../layer-stack.ts";
import { SettingsHostSelect } from "./settings-host-select.tsx";
import { type SettingsHostManager, SettingsSshHostsSection } from "./settings-hosts-section.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
	for (const slot of document.querySelectorAll(".modal-slot")) {
		slot.remove();
	}
	pageLayerStack.clear();
});

function setInputValue(input: HTMLInputElement, value: string): void {
	const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
	setter?.call(input, value);
	input.dispatchEvent(new Event("input", { bubbles: true }));
}

function createManager(overrides?: Partial<SettingsHostManager>): SettingsHostManager {
	return {
		localEndpoint: "local",
		localName: "本机",
		hosts: [{ id: "h1", name: "dev", endpoint: "ssh://dev", autoConnect: true }],
		statuses: new Map([
			["local", { phase: "ready", isOnline: true, isReconnecting: false }],
			["ssh://dev", { phase: "idle", isOnline: false, isReconnecting: false }],
		]),
		onConnect: vi.fn(),
		onDisconnect: vi.fn(),
		onReconnect: vi.fn(),
		onSubmitPassword: vi.fn(),
		onCancelAuth: vi.fn(),
		onAddHost: vi.fn(() => undefined),
		onUpdateHost: vi.fn(() => undefined),
		onRemoveHost: vi.fn(),
		onRenameHost: vi.fn(),
		onToggleAutoConnect: vi.fn(),
		...overrides,
	};
}

describe("SettingsHostSelect 侧栏主机选择器", () => {
	it("只有单台主机时退化为静态标签，不渲染下拉菜单触发器", () => {
		act(() => {
			root.render(
				<I18nProvider language="zh-CN">
					<SettingsHostSelect
						hosts={[{ endpoint: "local", label: "本机", isOnline: true }]}
						selected="local"
						onSelect={() => {}}
					/>
				</I18nProvider>,
			);
		});
		expect(container.querySelector("button")).toBeNull();
		expect(container.querySelector(".set-host-trigger.is-static")?.textContent).toContain("本机");
	});

	it("多台主机时打开浮层，选择后回调并收起，按 Escape 仅关闭菜单", () => {
		const onSelect = vi.fn();
		act(() => {
			root.render(
				<I18nProvider language="zh-CN">
					<SettingsHostSelect
						hosts={[
							{ endpoint: "local", label: "本机", isOnline: true },
							{ endpoint: "ssh://dev", label: "远端开发机", isOnline: false },
						]}
						selected="local"
						onSelect={onSelect}
					/>
				</I18nProvider>,
			);
		});

		const trigger = container.querySelector<HTMLButtonElement>(".set-host-trigger");
		act(() => trigger?.click());

		const menu = document.body.querySelector<HTMLElement>(".set-host-menu");
		expect(menu).not.toBeNull();
		expect(menu?.querySelectorAll('[role="option"]')).toHaveLength(2);

		act(() => {
			menu?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
		});
		expect(document.body.querySelector(".set-host-menu")).toBeNull();

		act(() => trigger?.click());
		const secondOption = document.body.querySelectorAll<HTMLButtonElement>('[role="option"]')[1];
		act(() => secondOption?.click());
		expect(onSelect).toHaveBeenCalledWith("ssh://dev");
		expect(document.body.querySelector(".set-host-menu")).toBeNull();
	});
});

describe("SettingsSshHostsSection SSH 主机卡片与弹窗", () => {
	it("只展示 SSH 主机且开关统一掌管自动连接、连接/断开与失败重试", () => {
		const manager = createManager({
			hosts: [
				{ id: "h1", name: "dev", endpoint: "ssh://dev", autoConnect: false },
				{ id: "h2", name: "gpu", endpoint: "ssh://gpu", autoConnect: true },
				{ id: "h3", name: "box", endpoint: "ssh://box", autoConnect: true },
				{ id: "h4", name: "pair-server", endpoint: "192.168.1.30:6767", autoConnect: true },
			],
			statuses: new Map([
				["local", { phase: "ready", isOnline: true, isReconnecting: false }],
				["ssh://dev", { phase: "failed", isOnline: false, isReconnecting: false, failure: "连接超时" }],
				[
					"ssh://gpu",
					{
						phase: "auth",
						isOnline: false,
						isReconnecting: false,
						sshAuthPrompt: { host: "ssh://gpu", isRetry: false },
					},
				],
				["ssh://box", { phase: "ready", isOnline: true, isReconnecting: false }],
				["192.168.1.30:6767", { phase: "ready", isOnline: true, isReconnecting: false }],
			]),
		});

		act(() => {
			root.render(
				<I18nProvider language="zh-CN">
					<SettingsSshHostsSection hostManager={manager} />
				</I18nProvider>,
			);
		});

		// 失败卡片只展示事实错误而不摆重试按钮；不混入远程 Facet 服务器或本机卡片
		expect(container.textContent).toContain("连接超时");
		expect(container.textContent).not.toContain("重试");
		expect(container.textContent).not.toContain("本机");
		expect(container.textContent).not.toContain("pair-server");
		const cards = [...container.querySelectorAll<HTMLElement>(".set-host-card")];
		expect(cards).toHaveLength(3);
		const firstRemote = cards[0];
		expect(firstRemote?.querySelector(".dot")).not.toBeNull();
		expect(firstRemote?.querySelector(".set-host-card-meta")?.textContent).toBe("SSH dev");
		const devSwitch = container.querySelector<HTMLInputElement>('input[aria-label="dev"]');
		expect(devSwitch?.checked).toBe(false);
		act(() => devSwitch?.click());
		expect(manager.onToggleAutoConnect).toHaveBeenCalledWith("h1", true);
		expect(manager.onReconnect).toHaveBeenCalledWith("ssh://dev");

		// 已连接卡片关闭开关：关闭自动连接并断开
		const boxSwitch = container.querySelector<HTMLInputElement>('input[aria-label="box"]');
		expect(boxSwitch?.checked).toBe(true);
		act(() => boxSwitch?.click());
		expect(manager.onToggleAutoConnect).toHaveBeenCalledWith("h3", false);
		expect(manager.onDisconnect).toHaveBeenCalledWith("ssh://box");

		// 行内 SSH 密码输入与提交
		const passwordInput = container.querySelector<HTMLInputElement>('input[type="password"]');
		expect(passwordInput).not.toBeNull();
		act(() => {
			if (passwordInput !== null) {
				setInputValue(passwordInput, "secret-pass");
			}
		});
		act(() => {
			passwordInput?.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
		});
		expect(manager.onSubmitPassword).toHaveBeenCalledWith("ssh://gpu", "secret-pass");
	});

	it("... 菜单移除自动连接与重试，仅保留配置 SSH 参数、改名与删除", () => {
		const manager = createManager({
			hosts: [{ id: "h1", name: "dev", endpoint: "ssh://zjzhu@laptop:2222", autoConnect: true }],
			statuses: new Map([
				["local", { phase: "ready", isOnline: true, isReconnecting: false }],
				["ssh://zjzhu@laptop:2222", { phase: "ready", isOnline: true, isReconnecting: false }],
			]),
		});

		act(() => {
			root.render(
				<I18nProvider language="zh-CN">
					<SettingsSshHostsSection hostManager={manager} />
				</I18nProvider>,
			);
		});

		const moreButton = container.querySelector<HTMLButtonElement>('button[aria-label="主机 dev 的操作"]');
		act(() => moreButton?.click());

		const menu = document.body.querySelector<HTMLElement>(".set-host-more-menu");
		expect(menu).not.toBeNull();
		expect(menu?.textContent).not.toContain("自动连接");
		expect(menu?.textContent).not.toContain("重试");

		const items = [...(menu?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
		expect(items.map((item) => item.textContent?.trim())).toEqual(["配置", "改名", "删除"]);

		// 点击配置弹出编辑 SSH 参数窗口并预填原值
		act(() => items[0]?.click());
		const editDialog = document.body.querySelector<HTMLDialogElement>("dialog.is-host-add");
		expect(editDialog).not.toBeNull();
		expect(editDialog?.textContent).toContain("配置 SSH");

		const inputs = [...(editDialog?.querySelectorAll<HTMLInputElement>("input") ?? [])];
		expect(inputs[0]?.value).toBe("laptop");
		expect(inputs[1]?.value).toBe("zjzhu");
		expect(inputs[2]?.value).toBe("2222");
		expect(inputs[3]?.value).toBe("dev");

		act(() => {
			if (inputs[2]) setInputValue(inputs[2], "2200");
		});
		act(() => {
			editDialog
				?.querySelector("form")
				?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
		});
		expect(manager.onUpdateHost).toHaveBeenCalledWith("h1", "dev", "ssh://zjzhu@laptop:2200");

		// 菜单改名仍可用
		act(() => moreButton?.click());
		const renameTrigger = [
			...(document.body.querySelectorAll<HTMLButtonElement>(".set-host-more-menu button") ?? []),
		].find((item) => item.textContent?.includes("改名"));
		act(() => renameTrigger?.click());

		const renameInput = container.querySelector<HTMLInputElement>('input[aria-label="新的主机名字"]');
		expect(renameInput).not.toBeNull();
		act(() => {
			if (renameInput !== null) {
				setInputValue(renameInput, "prod");
			}
		});
		act(() => {
			renameInput?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
		});
		expect(manager.onRenameHost).toHaveBeenCalledWith("h1", "prod");

		// 删除主机走统一 ConfirmDialog 确认（退出改名后动作按钮已重新挂载，需重新查询）
		const moreButtonAfterRename = container.querySelector<HTMLButtonElement>(
			'button[aria-label="主机 dev 的操作"]',
		);
		act(() => moreButtonAfterRename?.click());
		const removeTrigger = [
			...(document.body.querySelectorAll<HTMLButtonElement>(".set-host-more-menu button") ?? []),
		].find((item) => item.textContent?.includes("删除"));
		act(() => removeTrigger?.click());
		expect(manager.onRemoveHost).not.toHaveBeenCalled();
		const confirmDialog = document.body.querySelector<HTMLDialogElement>("dialog.dialog.is-confirm");
		expect(confirmDialog).not.toBeNull();
		expect(confirmDialog?.textContent).toContain("删除主机？");
		expect(confirmDialog?.textContent).toContain("dev");
		const confirmBtn = confirmDialog?.querySelector<HTMLButtonElement>(
			'.dialog-actions button[data-variant="danger"]',
		);
		act(() => confirmBtn?.click());
		expect(manager.onRemoveHost).toHaveBeenCalledWith("h1");
	});

	it("点击 + 添加主机直接弹出 SSH 表单（不显示模式切换），提交主机、用户名、端口与显示名", () => {
		const manager = createManager();

		act(() => {
			root.render(
				<I18nProvider language="zh-CN">
					<SettingsSshHostsSection hostManager={manager} />
				</I18nProvider>,
			);
		});

		// 初始挂载不应把添加主机弹窗渲染进 DOM，避免进入主机管理页时闪现退场动画
		expect(document.body.querySelector("dialog.is-host-add")).toBeNull();

		const openAddBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
			b.textContent?.includes("添加主机"),
		);
		act(() => openAddBtn?.click());

		const dialog = document.body.querySelector<HTMLDialogElement>("dialog.is-host-add");
		expect(dialog).not.toBeNull();
		expect(dialog?.querySelector('[role="tablist"]')).toBeNull();

		const inputs = [...(dialog?.querySelectorAll<HTMLInputElement>("input") ?? [])];
		const sshHostInput = inputs[0];
		const userInput = inputs[1];
		const portInput = inputs[2];
		const nameInput = inputs[3];
		expect(sshHostInput).toBeDefined();
		expect(userInput).toBeDefined();
		expect(portInput).toBeDefined();
		expect(nameInput).toBeDefined();

		act(() => {
			if (sshHostInput && userInput && portInput && nameInput) {
				setInputValue(sshHostInput, "laptop");
				setInputValue(userInput, "zjzhu");
				setInputValue(portInput, "2222");
				setInputValue(nameInput, "workstation");
			}
		});
		act(() => {
			dialog?.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
		});
		expect(manager.onAddHost).toHaveBeenCalledWith("workstation", "ssh://zjzhu@laptop:2222", false);
	});
});
