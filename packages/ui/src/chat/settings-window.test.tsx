/**
 * 设置窗的测试。
 *
 * 检查它按对话框语义渲染：遮罩、modal 标记、两段式（应用/主机）导航、侧栏统一主机切换，
 * 以及应用侧「主机管理」分页的展示。
 */
import type { FacetSettings } from "@facet/protocol";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { pageLayerStack } from "../layer-stack.ts";
import { type SettingsDataSource, SettingsPage } from "./SettingsPage.tsx";

const dummyData: SettingsDataSource = {
	loadSettings: async () => {
		throw new Error("不该在渲染时读设置");
	},
	saveSettings: async () => {
		throw new Error("不该在渲染时写设置");
	},
	loadModels: async () => [],
	loadProviders: async () => [],
	testModel: async () => ({ ok: true, latencyMs: 0 }),
	loadTerminalProfiles: async () => [],
	loadSkills: async () => [],
	loadAgentDefaults: async () => ({}),
	saveAgentDefaults: async () => ({}),
	diagnostics: async () => "",
	saveText: async () => false,
	saveCredential: async () => [],
	deleteCredential: async () => [],
	providerLogin: () => undefined,
	subscribeProviderLogin: () => () => {},
	startProviderLogin: async () => "",
	respondProviderLogin: async () => false,
	cancelProviderLogin: async () => false,
	fetchProviderModels: async () => ({ models: [], baseUrl: "" }),
	listCustomProviders: async () => [],
	saveCustomProvider: async () => [],
	removeCustomProvider: async () => [],
};

const markup = renderToStaticMarkup(
	<I18nProvider language="zh-CN">
		<SettingsPage
			section="general"
			onSectionChange={() => {}}
			onClose={() => {}}
			languageSetting="auto"
			onLanguageChange={() => {}}
			localNotifications={{ enabled: true, onSettled: true, onNeedsInput: false }}
			onLocalNotificationsChange={() => {}}
			targetHosts={[
				{ endpoint: "local", label: "本机", isOnline: true },
				{ endpoint: "ssh://dev", label: "远端开发机", isOnline: false },
			]}
			selectedHostEndpoint="local"
			onSelectTargetHost={() => {}}
			data={dummyData}
			about={{ appVersion: "0.0.0", runtime: "test", endpoint: "ws://127.0.0.1:1/endpoint" }}
		/>
	</I18nProvider>,
);

describe("设置窗", () => {
	it("渲染成页面层级栈里的模态对话框并带独立遮罩", () => {
		expect(markup).toContain("<dialog");
		expect(markup).toContain('aria-label="设置"');
		expect(markup).toContain('aria-modal="true"');
		expect(markup).toContain("modal-scrim");
	});

	it("左侧分应用、远程主机与主机三组展示导航，并在主机组顶部放入统一主机选择器", () => {
		expect(markup).toContain("set-nav-group-title");
		expect(markup).toContain("scroll-y set-nav");
		expect(markup).toContain("scroll-y set-content");
		expect(markup).toContain(">应用<");
		expect(markup).toContain(">远程主机<");
		expect(markup).toContain("SSH 主机");
		expect(markup).toContain("远程 Facet 服务器");
		expect(markup).toContain(">主机<");
		expect(markup).toContain('aria-label="目标主机"');
		expect(markup).toContain('aria-haspopup="listbox"');
		expect(markup).not.toContain("set-host-bar");
	});

	it("标题栏带关闭按钮，顶部展示面包屑并在内容区展示当前分类标题", () => {
		expect(markup).toContain('aria-label="关闭设置"');
		expect(markup).toContain("set-main-crumb");
		expect(markup).toContain(">应用<");
		expect(markup).toContain('<h2 class="set-main-title">通用</h2>');
	});

	it("通用页提供语言下拉选择与桌面通知开关", () => {
		expect(markup).toContain("set-select");
		expect(markup).toContain('aria-label="语言"');
		expect(markup).toContain(">系统</option>");
		expect(markup).toContain('aria-label="桌面通知"');
	});

	it("传入本地外观配置时不受 canEdit 限制且直接渲染本地外观控件", () => {
		const localMarkup = renderToStaticMarkup(
			<I18nProvider language="zh-CN">
				<SettingsPage
					section="appearance"
					onSectionChange={() => {}}
					onClose={() => {}}
					canEdit={false}
					localAppearance={{
						theme: "system",
						lightTheme: "builtin-light",
						darkTheme: "builtin-claude",
						lightEditorTheme: "same",
						darkEditorTheme: "same",
						codeFont: "",
						editorFont: "",
						editorFontSize: 13,
						terminalFont: "",
						terminalFontSize: 12.5,
						reduceMotion: false,
					}}
					onLocalAppearanceChange={() => {}}
					data={dummyData}
					about={{ appVersion: "0.0.0", runtime: "test", endpoint: "ws://127.0.0.1:1/endpoint" }}
				/>
			</I18nProvider>,
		);
		expect(localMarkup).toContain("Claude");
		expect(localMarkup).toContain("set-seg");
		expect(localMarkup).toContain("浅色主题");
		expect(localMarkup).toContain("深色主题");
		expect(localMarkup).toContain("浅色编辑器主题");
		expect(localMarkup).toContain("深色编辑器主题");
		expect(localMarkup).toContain("与应用主题相同");
		expect(localMarkup).toContain('aria-label="浅色主题"');
		expect(localMarkup).not.toContain('<fieldset class="set-lock" disabled');
	});

	it("远程主机按 SSH 主机与远程 Facet 服务器两页分别过滤展示", () => {
		const manager = {
			localEndpoint: "local",
			localName: "本机",
			hosts: [
				{ id: "h1", name: "远端开发机", endpoint: "ssh://dev", autoConnect: true },
				{ id: "h2", name: "算力集群", endpoint: "192.168.1.20:6767", autoConnect: false },
			],
			statuses: new Map([
				["local", { phase: "ready", isOnline: true, isReconnecting: false }] as const,
				["ssh://dev", { phase: "idle", isOnline: false, isReconnecting: false }] as const,
				["192.168.1.20:6767", { phase: "ready", isOnline: true, isReconnecting: false }] as const,
			]),
			onConnect: () => {},
			onDisconnect: () => {},
			onReconnect: () => {},
			onSubmitPassword: () => {},
			onCancelAuth: () => {},
			onAddHost: () => undefined,
			onPairHost: async () => undefined,
			onRemoveHost: () => {},
			onRenameHost: () => {},
			onToggleAutoConnect: () => {},
		};

		const sshMarkup = renderToStaticMarkup(
			<I18nProvider language="zh-CN">
				<SettingsPage
					section="sshHosts"
					onSectionChange={() => {}}
					onClose={() => {}}
					targetHosts={[
						{ endpoint: "local", label: "本机", isOnline: true },
						{ endpoint: "ssh://dev", label: "远端开发机", isOnline: false },
					]}
					selectedHostEndpoint="local"
					onSelectTargetHost={() => {}}
					hostManager={manager}
					data={dummyData}
					about={{ appVersion: "0.0.0", runtime: "test", endpoint: "local" }}
				/>
			</I18nProvider>,
		);
		expect(sshMarkup).toContain(">远程主机<");
		expect(sshMarkup).toContain('<h2 class="set-main-title">SSH 主机</h2>');
		expect(sshMarkup).toContain("远端开发机");
		expect(sshMarkup).toContain("SSH dev");
		expect(sshMarkup).not.toContain("算力集群");
		expect(sshMarkup).toContain("添加主机");
		expect(sshMarkup).toContain('aria-label="主机 远端开发机 的操作"');

		const serversMarkup = renderToStaticMarkup(
			<I18nProvider language="zh-CN">
				<SettingsPage
					section="remoteServers"
					onSectionChange={() => {}}
					onClose={() => {}}
					targetHosts={[
						{ endpoint: "local", label: "本机", isOnline: true },
						{ endpoint: "192.168.1.20:6767", label: "算力集群", isOnline: true },
					]}
					selectedHostEndpoint="local"
					onSelectTargetHost={() => {}}
					hostManager={manager}
					data={dummyData}
					about={{ appVersion: "0.0.0", runtime: "test", endpoint: "local" }}
				/>
			</I18nProvider>,
		);
		expect(serversMarkup).toContain(">远程主机<");
		expect(serversMarkup).toContain('<h2 class="set-main-title">远程 Facet 服务器</h2>');
		expect(serversMarkup).toContain("算力集群");
		expect(serversMarkup).toContain("192.168.1.20:6767");
		expect(serversMarkup).not.toContain("远端开发机");
		expect(serversMarkup).toContain("添加服务器");
	});

	it("归档页选中离线主机时显示连接入口，不再留成空白", () => {
		const offlineMarkup = renderToStaticMarkup(
			<I18nProvider language="zh-CN">
				<SettingsPage
					section="archived"
					onSectionChange={() => {}}
					onClose={() => {}}
					targetHosts={[
						{ endpoint: "local", label: "本机", isOnline: true },
						{ endpoint: "ssh://dev", label: "远端开发机", isOnline: false },
					]}
					selectedHostEndpoint="ssh://dev"
					onSelectTargetHost={() => {}}
					onConnectTargetHost={() => {}}
					data={dummyData}
					about={{ appVersion: "0.0.0", runtime: "test", endpoint: "ssh://dev" }}
				/>
			</I18nProvider>,
		);
		expect(offlineMarkup).toContain("set-host-offline");
		expect(offlineMarkup).toContain("远端开发机");
	});

	it("在线远程主机返回缺少 session 字段的设置时，切到归档页不会崩溃", async () => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);

		const legacyRemoteData: SettingsDataSource = {
			...dummyData,
			loadSettings: async () => ({ version: 1 }) as unknown as FacetSettings,
		};

		await act(async () => {
			root.render(
				<I18nProvider language="zh-CN">
					<SettingsPage
						section="archived"
						onSectionChange={() => {}}
						onClose={() => {}}
						targetHosts={[
							{ endpoint: "local", label: "本机", isOnline: true },
							{ endpoint: "ssh://dev", label: "远端开发机", isOnline: true },
						]}
						selectedHostEndpoint="ssh://dev"
						onSelectTargetHost={() => {}}
						data={legacyRemoteData}
						archived={{
							sessions: [{ path: "/remote/s1.jsonl", title: "远端归档", cwd: "/remote/app" }],
							isLoading: false,
							error: undefined,
							onRefresh: () => {},
							onRestore: async () => {},
							onDelete: async () => {},
						}}
						about={{ appVersion: "0.0.0", runtime: "test", endpoint: "ssh://dev" }}
					/>
				</I18nProvider>,
			);
			await Promise.resolve();
		});

		const modal = document.body.querySelector("dialog.set-page");
		expect(modal?.textContent).toContain("远端归档");
		expect(modal?.textContent).toContain("app");

		act(() => root.unmount());
		container.remove();
		for (const slot of document.querySelectorAll(".modal-slot")) {
			slot.remove();
		}
		pageLayerStack.clear();
	});

	it("左侧搜索框可过滤设置项、键盘跳转到目标分节，Esc 清空搜索而不关闭弹窗", async () => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		const sections: string[] = [];
		let closed = false;

		await act(async () => {
			root.render(
				<I18nProvider language="zh-CN">
					<SettingsPage
						section="general"
						onSectionChange={(next) => sections.push(next)}
						onClose={() => {
							closed = true;
						}}
						languageSetting="auto"
						onLanguageChange={() => {}}
						data={dummyData}
						about={{ appVersion: "0.0.0", runtime: "test", endpoint: "local" }}
					/>
				</I18nProvider>,
			);
		});

		const modal = document.body.querySelector("dialog.set-page");
		const search = modal?.querySelector<HTMLInputElement>('input[aria-label="搜索设置…"]');
		expect(search).not.toBeNull();
		if (search !== null && search !== undefined) {
			const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
			await act(async () => {
				setter?.call(search, "字体");
				search.dispatchEvent(new Event("input", { bubbles: true }));
			});
			expect(modal?.querySelectorAll(".set-search-hit").length).toBeGreaterThan(0);

			await act(async () => {
				search.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
			});
			expect(search.value).toBe("");
			expect(closed).toBe(false);

			await act(async () => {
				setter?.call(search, "字体");
				search.dispatchEvent(new Event("input", { bubbles: true }));
			});
			await act(async () => {
				search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
			});
			expect(sections).toEqual(["appearance"]);
			expect(search.value).toBe("");
		}

		act(() => root.unmount());
		container.remove();
		for (const slot of document.querySelectorAll(".modal-slot")) {
			slot.remove();
		}
		pageLayerStack.clear();
	});
});
