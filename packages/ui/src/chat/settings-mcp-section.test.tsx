import type { McpConfigState, McpProbeResult } from "@facet/protocol";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { pageLayerStack } from "../layer-stack.ts";
import { SettingsMcpSection } from "./SettingsMcpSection.tsx";
import type { SettingsDataSource } from "./settings-data-source.ts";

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

function setValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
	const proto =
		el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
	Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
	el.dispatchEvent(new Event("input", { bubbles: true }));
}

const SAMPLE_STATE: McpConfigState = {
	globalPath: "/tmp/pi/mcp.json",
	hasProjectMcpFile: false,
	autoEnableCodemode: true,
	errors: [],
	servers: [
		{
			name: "docs",
			scope: "global",
			isOverride: false,
			source: "/tmp/pi/mcp.json",
			hasOAuthTokens: false,
			config: {
				url: "https://docs.example.com/mcp",
				exposure: "codemode",
			},
		},
	],
};

function createData(overrides?: Partial<SettingsDataSource>): SettingsDataSource {
	return {
		loadSettings: async () => {
			throw new Error("unused");
		},
		saveSettings: async () => {
			throw new Error("unused");
		},
		loadAgentDefaults: async () => ({}),
		saveAgentDefaults: async () => ({}),
		loadProviders: async () => [],
		loadModels: async () => [],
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
		testModel: async () => ({ ok: true, latencyMs: 0 }),
		loadTerminalProfiles: async () => [],
		loadSkills: async () => [],
		diagnostics: async () => "",
		saveText: async () => false,
		loadMcpConfig: vi.fn(async () => SAMPLE_STATE),
		saveMcpServer: vi.fn(async () => SAMPLE_STATE),
		setMcpProjectOverride: vi.fn(async () => SAMPLE_STATE),
		removeMcpServer: vi.fn(async () => ({ ...SAMPLE_STATE, servers: [] })),
		probeMcpServer: vi.fn(
			async (): Promise<McpProbeResult> => ({
				name: "docs",
				status: "connected",
				hasResources: true,
				latencyMs: 25,
				tools: [{ name: "search_docs", description: "Search docs", effectiveExposure: "codemode" }],
				resources: [{ uri: "docs://guide", name: "Guide" }],
				resourceTemplates: [],
			}),
		),
		importMcpServers: vi.fn(async () => ({ state: SAMPLE_STATE, imported: ["fs"], skipped: [] })),
		mcpOAuthStart: vi.fn(async () => ({
			loginId: "oauth-1",
			serverName: "docs",
			phase: "waiting_browser" as const,
			authUrl: "https://auth.example.com/authorize",
		})),
		mcpOAuthSubmitRedirect: vi.fn(async () => ({
			loginId: "oauth-1",
			serverName: "docs",
			phase: "done" as const,
		})),
		mcpOAuthCancel: vi.fn(async () => ({ cancelled: true })),
		...overrides,
	};
}

function changeSelect(select: HTMLSelectElement, value: string): void {
	Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(select, value);
	select.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("SettingsMcpSection MCP 管理", () => {
	it("服务器列表渲染独立卡片，探测后只展示耗时与资源清单而不显示工具清单", async () => {
		const data = createData();
		await act(async () => {
			root.render(
				<I18nProvider language="zh-CN">
					<SettingsMcpSection data={data} projects={[{ path: "/work/app", name: "app" }]} />
				</I18nProvider>,
			);
			await Promise.resolve();
		});

		const card = container.querySelector<HTMLElement>(".set-host-card");
		expect(card).not.toBeNull();
		expect(card?.closest(".set-card")).toBeNull();
		expect(card?.querySelector(".set-host-card-title")?.textContent).toBe("docs");
		expect(card?.querySelector(".set-host-card-meta")).toBeNull();
		expect(card?.textContent).not.toContain("https://docs.example.com/mcp");
		expect(card?.querySelector("select")).toBeNull();
		expect(card?.textContent).not.toContain("全局");

		const testBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
			(b) => b.textContent?.trim() === "测试",
		);
		await act(async () => {
			testBtn?.click();
			await Promise.resolve();
		});
		expect(data.probeMcpServer).toHaveBeenCalledWith("docs", undefined);
		expect(card?.querySelector(".set-models-latency")?.textContent).toBe("25 ms");
		expect(card?.textContent).not.toContain("search_docs");
		expect(card?.textContent).toContain("1 个资源");
		expect(card?.textContent).toContain("docs://guide");
		expect(card?.querySelector("select")).toBeNull();
	});

	it("更多操作菜单支持编辑、删除与项目覆写下的还原全局配置", async () => {
		const baseServer = SAMPLE_STATE.servers[0] as NonNullable<(typeof SAMPLE_STATE.servers)[number]>;
		const data = createData({
			loadMcpConfig: vi.fn(
				async (cwd): Promise<McpConfigState> =>
					cwd === undefined
						? SAMPLE_STATE
						: {
								...SAMPLE_STATE,
								cwd,
								projectPath: `${cwd}/.pi/mcp.json`,
								hasProjectMcpFile: true,
								servers: [
									{
										...baseServer,
										isOverride: true,
										override: { exposure: "direct" },
										overrideSource: `${cwd}/.pi/mcp.json`,
										config: { ...baseServer.config, exposure: "direct" },
									},
								],
							},
			),
		});

		await act(async () => {
			root.render(
				<I18nProvider language="zh-CN">
					<SettingsMcpSection data={data} projects={[{ path: "/work/app", name: "app" }]} />
				</I18nProvider>,
			);
			await Promise.resolve();
		});

		// 全局视图下打开更多操作菜单可进入内联编辑页并点击返回，以及触发删除
		const globalMoreBtn = container.querySelector<HTMLButtonElement>('button[aria-label="docs 的更多操作"]');
		act(() => globalMoreBtn?.click());
		const editItem = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
			(item) => item.textContent?.trim() === "编辑服务器",
		);
		expect(editItem).not.toBeUndefined();
		act(() => editItem?.click());
		expect(document.body.querySelector("dialog.is-mcp-edit")).toBeNull();
		const editor = container.querySelector<HTMLElement>(".mcp-editor");
		expect(editor).not.toBeNull();
		expect(editor?.textContent).toContain("编辑服务器");
		expect(editor?.textContent).toContain("配置文件：/tmp/pi/mcp.json");
		const backBtn = editor?.querySelector<HTMLButtonElement>(".mcp-editor-back");
		act(() => backBtn?.click());
		expect(container.querySelector(".mcp-editor")).toBeNull();

		const globalMoreBtnAfterBack = container.querySelector<HTMLButtonElement>(
			'button[aria-label="docs 的更多操作"]',
		);
		act(() => globalMoreBtnAfterBack?.click());
		const removeItem = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
			(item) => item.textContent?.trim() === "删除",
		);
		expect(removeItem).not.toBeUndefined();
		act(() => {
			removeItem?.click();
		});
		expect(data.removeMcpServer).not.toHaveBeenCalled();
		const confirmDialog = document.body.querySelector<HTMLDialogElement>("dialog.dialog.is-confirm");
		expect(confirmDialog).not.toBeNull();
		expect(confirmDialog?.textContent).toContain("删除 MCP 服务器？");
		expect(confirmDialog?.textContent).toContain("docs");
		const confirmDeleteBtn = confirmDialog?.querySelector<HTMLButtonElement>(
			'.dialog-actions button[data-variant="danger"]',
		);
		await act(async () => {
			confirmDeleteBtn?.click();
			await Promise.resolve();
		});
		expect(data.removeMcpServer).toHaveBeenCalledWith("docs", { scope: "global", cwd: undefined });

		// 切到项目作用域后卡片不再显示工具加载方式覆写栏，可通过更多菜单还原全局配置
		const scopeSelect = container.querySelector<HTMLSelectElement>('select[aria-label="配置作用域"]');
		await act(async () => {
			if (scopeSelect) changeSelect(scopeSelect, "/work/app");
			await Promise.resolve();
		});
		expect(container.querySelector(".mcp-exposure-bar")).toBeNull();
		const projectMoreBtn = container.querySelector<HTMLButtonElement>('button[aria-label="docs 的更多操作"]');
		act(() => projectMoreBtn?.click());
		const resetItem = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
			(item) => item.textContent?.trim() === "还原全局配置",
		);
		expect(resetItem).not.toBeUndefined();
		await act(async () => {
			resetItem?.click();
			await Promise.resolve();
		});
		expect(data.setMcpProjectOverride).toHaveBeenCalledWith("/work/app", "docs", null);
	});

	it("初始目录不在项目清单时作用域回退到全局，下拉标签仍显示当前选项", async () => {
		const data = createData();
		await act(async () => {
			root.render(
				<I18nProvider language="zh-CN">
					<SettingsMcpSection
						data={data}
						projects={[{ path: "/work/app", name: "app" }]}
						initialCwd="/scratch/session"
					/>
				</I18nProvider>,
			);
			await Promise.resolve();
		});
		expect(container.querySelector(".set-select-label")?.textContent).toBe("全局（主机）");
		expect(data.loadMcpConfig).toHaveBeenCalledWith(undefined);
	});

	it("支持通过内联添加服务器视图提交 stdio 配置、切换加载方式说明并展开高级设置", async () => {
		const data = createData({
			loadMcpConfig: vi.fn(async (cwd) => ({
				...SAMPLE_STATE,
				...(cwd === undefined ? {} : { cwd, projectPath: `${cwd}/.pi/mcp.json` }),
			})),
		});

		await act(async () => {
			root.render(
				<I18nProvider language="zh-CN">
					<SettingsMcpSection
						data={data}
						projects={[{ path: "/work/app", name: "app" }]}
						initialCwd="/work/app"
					/>
				</I18nProvider>,
			);
			await Promise.resolve();
		});

		const addBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
			b.textContent?.includes("添加服务器"),
		);
		act(() => addBtn?.click());

		expect(document.body.querySelector("dialog.is-mcp-edit")).toBeNull();
		const editor = container.querySelector<HTMLElement>(".mcp-editor");
		expect(editor).not.toBeNull();
		expect(editor?.textContent).toContain("写入位置");
		expect(editor?.textContent).toContain("仅脚本 (codemode)");

		const inputs = [...(editor?.querySelectorAll<HTMLInputElement>("input") ?? [])];
		act(() => {
			if (inputs[0]) setValue(inputs[0], "filesystem");
			if (inputs[1]) setValue(inputs[1], "npx");
			if (inputs[2]) setValue(inputs[2], "-y server-fs .");
		});
		expect(editor?.textContent).toContain("mcp__filesystem__<工具>");

		// 切换「工具加载方式」到按需激活时说明文字同步变化
		const onDemandBtn = [...(editor?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? [])].find(
			(btn) => btn.textContent?.trim() === "按需激活",
		);
		act(() => onDemandBtn?.click());
		expect(editor?.textContent).toContain("按需激活 (deferred)");

		// 展开高级设置并填写超时
		const advToggle = editor?.querySelector<HTMLButtonElement>(".mcp-editor-advanced-toggle");
		expect(advToggle?.getAttribute("aria-expanded")).toBe("false");
		act(() => advToggle?.click());
		expect(advToggle?.getAttribute("aria-expanded")).toBe("true");
		const advInputs = [
			...(editor?.querySelectorAll<HTMLInputElement>(".mcp-editor-advanced-body input") ?? []),
		];
		act(() => {
			if (advInputs[1]) setValue(advInputs[1], "45");
		});

		await act(async () => {
			editor?.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
			await Promise.resolve();
		});
		expect(data.saveMcpServer).toHaveBeenCalledWith(
			expect.objectContaining({
				name: "filesystem",
				scope: "project",
				cwd: "/work/app",
				config: expect.objectContaining({
					type: "stdio",
					command: "npx",
					args: ["-y", "server-fs", "."],
					exposure: "deferred",
					timeout: 45,
				}),
			}),
		);
		// 保存成功后自动返回列表
		expect(container.querySelector(".mcp-editor")).toBeNull();
	});

	it("内置 MCP 服务器显示内置徽标、不可删除，编辑时仅修改工具加载方式", async () => {
		const builtinState: McpConfigState = {
			...SAMPLE_STATE,
			servers: [
				{
					name: "facet",
					scope: "global",
					isOverride: false,
					config: {
						type: "http",
						url: "http://127.0.0.1:43210/mcp",
						enabled: true,
						exposure: "direct",
						description: "Manage Facet automations and MCP servers.",
					},
					source: "builtin",
					hasOAuthTokens: false,
					builtin: true,
				},
			],
		};
		const data = createData({
			loadMcpConfig: vi.fn(async () => builtinState),
			saveMcpServer: vi.fn(async () => builtinState),
		});

		await act(async () => {
			root.render(
				<I18nProvider language="zh-CN">
					<SettingsMcpSection data={data} />
				</I18nProvider>,
			);
			await Promise.resolve();
		});

		expect(container.textContent).toContain("facet");
		expect(container.textContent).toContain("内置");
		// 不应出现 OAuth 登录按钮
		expect([...container.querySelectorAll("button")].some((b) => b.textContent?.trim() === "登录")).toBe(
			false,
		);

		const moreBtn = container.querySelector<HTMLButtonElement>('button[aria-label="facet 的更多操作"]');
		act(() => moreBtn?.click());
		const menuItems = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].map((el) =>
			el.textContent?.trim(),
		);
		expect(menuItems).toContain("编辑服务器");
		expect(menuItems).not.toContain("删除");

		const editItem = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
			(item) => item.textContent?.trim() === "编辑服务器",
		);
		act(() => editItem?.click());
		const editor = container.querySelector<HTMLElement>(".mcp-editor");
		expect(editor).not.toBeNull();
		// 内置服务器编辑器不包含输入框与高级设置
		expect(editor?.querySelector("input")).toBeNull();
		expect(editor?.querySelector(".mcp-editor-advanced")).toBeNull();

		const deferredBtn = [...(editor?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? [])].find(
			(btn) => btn.textContent?.trim() === "按需激活",
		);
		act(() => deferredBtn?.click());
		await act(async () => {
			editor?.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
			await Promise.resolve();
		});
		expect(data.saveMcpServer).toHaveBeenCalledWith({
			name: "facet",
			scope: "global",
			config: { enabled: true, exposure: "deferred" },
		});
	});
});
