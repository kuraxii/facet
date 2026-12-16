/**
 * 设置页「远程 Facet 服务器」分页（已配对远程服务器清单、配对直连弹窗与本机远程接入区块）的交互测试。
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { pageLayerStack } from "../layer-stack.ts";
import type { RemoteAccessControllerProps } from "./RemoteAccessSection.tsx";
import { type SettingsHostManager, SettingsRemoteServersSection } from "./settings-hosts-section.tsx";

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
		hosts: [],
		statuses: new Map([["local", { phase: "ready", isOnline: true, isReconnecting: false }]]),
		onConnect: vi.fn(),
		onDisconnect: vi.fn(),
		onReconnect: vi.fn(),
		onSubmitPassword: vi.fn(),
		onCancelAuth: vi.fn(),
		onAddHost: vi.fn(() => undefined),
		onPairHost: vi.fn(async () => undefined),
		onUpdateHost: vi.fn(() => undefined),
		onRemoveHost: vi.fn(),
		onRenameHost: vi.fn(),
		onToggleAutoConnect: vi.fn(),
		...overrides,
	};
}

describe("SettingsRemoteServersSection 远程 Facet 服务器与远程接入", () => {
	it("只展示非 SSH 远程服务器并在开启远程接入后支持生成配对链接与吊销设备", async () => {
		const onSetConfig = vi.fn(async () => undefined);
		const onCreatePairingCode = vi.fn(async () => ({
			code: "pair-secret-1",
			expiresAt: Date.now() + 300_000,
			port: 6767,
		}));
		const onRevokeDevice = vi.fn(async () => undefined);

		const remoteAccess: RemoteAccessControllerProps = {
			status: {
				enabled: true,
				port: 6767,
				listeningPort: 6767,
				addresses: [
					{ interfaceName: "tailscale0", address: "100.64.0.10" },
					{ interfaceName: "en0", address: "192.168.1.20" },
				],
				devices: [
					{
						id: "dev-1",
						name: "MacBook Pro",
						pairedAt: Date.now() - 60_000,
						lastSeenAt: Date.now() - 5_000,
						online: true,
					},
				],
			},
			isLoading: false,
			error: undefined,
			onSetConfig,
			onCreatePairingCode,
			onRevokeDevice,
		};

		act(() => {
			root.render(
				<I18nProvider language="zh-CN">
					<SettingsRemoteServersSection
						hostManager={createManager({
							hosts: [
								{ id: "h1", name: "ssh-box", endpoint: "ssh://dev", autoConnect: true },
								{ id: "h2", name: "remote-mac", endpoint: "192.168.1.50:6767", autoConnect: true },
							],
							remoteAccess,
						})}
					/>
				</I18nProvider>,
			);
		});

		expect(container.textContent).toContain("remote-mac");
		expect(container.textContent).not.toContain("ssh-box");
		expect(container.textContent).toContain("远程接入");
		expect(container.textContent).toContain("MacBook Pro");

		const generateBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find((btn) =>
			btn.textContent?.includes("生成配对链接"),
		);
		expect(generateBtn).toBeDefined();
		await act(async () => {
			generateBtn?.click();
		});
		expect(onCreatePairingCode).toHaveBeenCalledTimes(1);
		expect(container.querySelector(".remote-pair-link")?.textContent).toBe(
			"facet://100.64.0.10:6767?code=pair-secret-1",
		);

		const revokeBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find((btn) =>
			btn.textContent?.includes("吊销"),
		);
		await act(async () => {
			revokeBtn?.click();
		});
		expect(onRevokeDevice).toHaveBeenCalledWith("dev-1");
	});

	it("点击添加服务器直接弹出配对直连表单，粘贴 facet:// 链接自动拆分地址与配对码并提交", async () => {
		const onPairHost = vi.fn(async () => undefined);
		const manager = createManager({ onPairHost });

		act(() => {
			root.render(
				<I18nProvider language="zh-CN">
					<SettingsRemoteServersSection hostManager={manager} />
				</I18nProvider>,
			);
		});

		const openAddBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find((btn) =>
			btn.textContent?.includes("添加服务器"),
		);
		act(() => openAddBtn?.click());

		const dialog = document.body.querySelector<HTMLDialogElement>("dialog.is-host-add");
		expect(dialog).not.toBeNull();
		expect(dialog?.querySelector('[role="tablist"]')).toBeNull();

		const inputs = [...(dialog?.querySelectorAll<HTMLInputElement>("input") ?? [])];
		const linkInput = inputs[0];
		const addressInput = inputs[1];
		const codeInput = inputs[2];
		const nameInput = inputs[3];

		act(() => {
			if (linkInput) {
				setInputValue(linkInput, "facet://100.64.0.10:6767?code=abc-999");
			}
		});
		expect(addressInput?.value).toBe("100.64.0.10:6767");
		expect(codeInput?.value).toBe("abc-999");

		act(() => {
			if (nameInput) {
				setInputValue(nameInput, "Desk");
			}
		});

		await act(async () => {
			dialog?.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
		});
		expect(onPairHost).toHaveBeenCalledWith("100.64.0.10:6767", "abc-999", "Desk", false);
	});
});
