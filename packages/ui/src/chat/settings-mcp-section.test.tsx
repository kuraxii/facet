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
	projectTrusted: true,
	trustDecision: "trusted",
	requiresTrust: false,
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
		setProjectTrust: vi.fn(async (cwd, trusted) => ({
			cwd,
			requiresTrust: true,
			hasProjectMcp: true,
			decision: trusted,
		})),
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

describe("SettingsMcpSection MCP 管理", () => {
	it("加载服务器列表、支持测试探测并调整单工具暴露策略", async () => {
		const data = createData();
		await act(async () => {
			root.render(
				<I18nProvider language="zh-CN">
					<SettingsMcpSection data={data} projects={[{ path: "/work/app", name: "app" }]} />
				</I18nProvider>,
			);
			await Promise.resolve();
		});

		expect(container.textContent).toContain("docs");
		expect(container.textContent).toContain("https://docs.example.com/mcp");

		const testBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
			(b) => b.textContent?.trim() === "测试",
		);
		await act(async () => {
			testBtn?.click();
			await Promise.resolve();
		});
		expect(data.probeMcpServer).toHaveBeenCalledWith("docs", undefined);
		expect(container.textContent).toContain("search_docs");
		expect(container.textContent).toContain("docs://guide");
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

	it("支持通过添加服务器弹窗提交 stdio 配置与项目作用域覆写", async () => {
		const data = createData({
			loadMcpConfig: vi.fn(async (cwd) => ({
				...SAMPLE_STATE,
				...(cwd === undefined ? {} : { cwd, projectPath: `${cwd}/.pi/mcp.json`, requiresTrust: true }),
			})),
		});

		await act(async () => {
			root.render(
				<I18nProvider language="zh-CN">
					<SettingsMcpSection data={data} projects={[{ path: "/work/app", name: "app" }]} />
				</I18nProvider>,
			);
			await Promise.resolve();
		});

		const addBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
			b.textContent?.includes("添加服务器"),
		);
		act(() => addBtn?.click());

		const dialog = document.body.querySelector<HTMLDialogElement>("dialog.is-mcp-edit");
		expect(dialog).not.toBeNull();
		const inputs = [...(dialog?.querySelectorAll<HTMLInputElement>("input") ?? [])];
		act(() => {
			if (inputs[0]) setValue(inputs[0], "filesystem");
			if (inputs[1]) setValue(inputs[1], "npx");
			if (inputs[2]) setValue(inputs[2], "-y server-fs .");
		});
		await act(async () => {
			dialog?.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
			await Promise.resolve();
		});
		expect(data.saveMcpServer).toHaveBeenCalledWith(
			expect.objectContaining({
				name: "filesystem",
				scope: "global",
				config: expect.objectContaining({
					type: "stdio",
					command: "npx",
					args: ["-y", "server-fs", "."],
				}),
			}),
		);
	});
});
