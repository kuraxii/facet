/**
 * 设置页主机选择器与「应用 → 主机管理」分节的交互测试。
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { pageLayerStack } from "../layer-stack.ts";
import { SettingsHostSelect } from "./settings-host-select.tsx";
import { type SettingsHostManager, SettingsHostsSection } from "./settings-hosts-section.tsx";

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
		const options = menu?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [];
		expect(options).toHaveLength(2);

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

describe("SettingsHostsSection 应用侧主机管理", () => {
	it("支持提交新增主机表单、连接/重试、行内 SSH 认证与直接跳去配置主机", () => {
		const manager = createManager({
			hosts: [
				{ id: "h1", name: "dev", endpoint: "ssh://dev", autoConnect: false },
				{ id: "h2", name: "gpu", endpoint: "ssh://gpu", autoConnect: true },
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
			]),
		});
		const onConfigureHost = vi.fn();

		act(() => {
			root.render(
				<I18nProvider language="zh-CN">
					<SettingsHostsSection hostManager={manager} onConfigureHost={onConfigureHost} />
				</I18nProvider>,
			);
		});

		// 失败主机渲染事实错误与重试
		const retryButtons = [...container.querySelectorAll<HTMLButtonElement>('button[aria-label="重试"]')];
		expect(container.textContent).toContain("连接超时");
		act(() => retryButtons[0]?.click());
		expect(manager.onReconnect).toHaveBeenCalledWith("ssh://dev");

		// 行内 SSH 密码提交
		const passwordInput = container.querySelector<HTMLInputElement>('input[type="password"]');
		expect(passwordInput).not.toBeNull();
		act(() => {
			if (passwordInput !== null) {
				setInputValue(passwordInput, "secret-pass");
			}
		});
		const inlineForm = passwordInput?.closest("form");
		act(() => {
			inlineForm?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
		});
		expect(manager.onSubmitPassword).toHaveBeenCalledWith("ssh://gpu", "secret-pass");

		// 点击远程主机的「配置」按钮跳到该主机设置
		const configButtons = [...container.querySelectorAll<HTMLButtonElement>("button")].filter(
			(button) => button.textContent?.trim() === "配置",
		);
		expect(configButtons).toHaveLength(3);
		act(() => configButtons[1]?.click());
		expect(onConfigureHost).toHaveBeenCalledWith("ssh://dev");

		// 新增远程主机表单提交
		const nameInput = container.querySelector<HTMLInputElement>('input[aria-label="主机名字"]');
		const addrInput = container.querySelector<HTMLInputElement>('input[aria-label="主机地址"]');
		act(() => {
			if (nameInput !== null) setInputValue(nameInput, "box");
			if (addrInput !== null) setInputValue(addrInput, "box.local:6767");
		});
		const addForm = addrInput?.closest("form");
		act(() => {
			addForm?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
		});
		expect(manager.onAddHost).toHaveBeenCalledWith("box", "box.local:6767", false);
	});
});
