// @vitest-environment jsdom
/**
 * 设置页的技能分节。
 *
 * 覆盖纯逻辑（禁用清单切换与分组排序）以及组件行为：默认全部启用、用户/内置分组渲染、
 * 开关切换写入草稿、读取失败重试、切换主机数据源重新拉取与空列表提示。
 */
import type { FacetSettings, SkillInfo } from "@facet/protocol";
import { DEFAULT_SETTINGS } from "@facet/protocol";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import type { SettingsDataSource } from "./settings-data-source.ts";
import { partitionSkills, toggleDisabledSkill } from "./settings-skills-logic.ts";
import { SkillsSection } from "./settings-skills-section.tsx";

const SAMPLE_SKILLS: SkillInfo[] = [
	{
		name: "beta-builtin",
		description: "Built-in beta skill",
		builtin: true,
		disableModelInvocation: false,
	},
	{
		name: "alpha-user",
		description: "User alpha skill",
		builtin: false,
		disableModelInvocation: false,
	},
	{
		name: "alpha-builtin",
		description: "Built-in alpha skill",
		builtin: true,
		disableModelInvocation: true,
	},
];

function fakeData(load: () => Promise<SkillInfo[]> = async () => SAMPLE_SKILLS): SettingsDataSource {
	const off = async (): Promise<never> => {
		throw new Error("不该调用");
	};
	return {
		loadTerminalProfiles: async () => [],
		loadSkills: load,
		loadSettings: off,
		saveSettings: off,
		loadAgentDefaults: off,
		saveAgentDefaults: off,
		loadProviders: async () => [],
		loadModels: async () => [],
		saveCredential: off,
		deleteCredential: off,
		providerLogin: () => undefined,
		subscribeProviderLogin: () => () => {},
		startProviderLogin: off,
		respondProviderLogin: off,
		cancelProviderLogin: off,
		fetchProviderModels: off,
		listCustomProviders: async () => [],
		saveCustomProvider: off,
		removeCustomProvider: off,
		testModel: off,
		diagnostics: async () => "",
		saveText: async () => false,
	};
}

let unmount: (() => void) | undefined;

beforeAll(() => {
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
	act(() => unmount?.());
	unmount = undefined;
	document.body.innerHTML = "";
});

async function flush(): Promise<void> {
	await act(async () => {
		await Promise.resolve();
		await Promise.resolve();
	});
}

function mount(
	initial: FacetSettings = structuredClone(DEFAULT_SETTINGS),
	initialData: SettingsDataSource = fakeData(),
): {
	container: HTMLDivElement;
	settings: () => FacetSettings;
	rerenderWithData: (nextData: SettingsDataSource) => void;
} {
	const container = document.createElement("div");
	document.body.append(container);
	let draft = initial;
	let currentData = initialData;
	const root = createRoot(container);
	const render = (): void => {
		act(() => {
			root.render(
				<I18nProvider language="zh-CN">
					<SkillsSection
						draft={draft}
						patch={(change) => {
							draft = change(draft);
							render();
						}}
						data={currentData}
					/>
				</I18nProvider>,
			);
		});
	};
	render();
	unmount = () => root.unmount();
	return {
		container,
		settings: () => draft,
		rerenderWithData: (nextData) => {
			currentData = nextData;
			render();
		},
	};
}

function switchFor(container: HTMLElement, name: string): HTMLInputElement | null {
	return container.querySelector(`input[type="checkbox"][role="switch"][aria-label="${name}"]`);
}

function clickSwitch(input: HTMLInputElement): void {
	act(() => {
		input.click();
	});
}

describe("settings-skills-logic", () => {
	it("切换禁用清单时保持其余条目并去重", () => {
		expect(toggleDisabledSkill(["a"], "b", false)).toEqual(["a", "b"]);
		expect(toggleDisabledSkill(["a", "b"], "b", false)).toEqual(["a", "b"]);
		expect(toggleDisabledSkill(["a", "b"], "a", true)).toEqual(["b"]);
	});

	it("按用户与内置分组并按名称排序", () => {
		const grouped = partitionSkills(SAMPLE_SKILLS);
		expect(grouped.user.map((item) => item.name)).toEqual(["alpha-user"]);
		expect(grouped.builtin.map((item) => item.name)).toEqual(["alpha-builtin", "beta-builtin"]);
	});
});

describe("SkillsSection", () => {
	it("默认全部启用，用户与内置技能分别渲染在对应分组中", async () => {
		const view = mount();
		await flush();

		const titles = [...view.container.querySelectorAll(".set-group-title")].map((node) => node.textContent);
		expect(titles).toEqual(["用户技能", "内置技能"]);
		for (const skill of SAMPLE_SKILLS) {
			expect(switchFor(view.container, skill.name)?.checked).toBe(true);
		}
	});

	it("关闭和打开开关会更新 draft.skills.disabled 且不影响其他已禁用项", async () => {
		const initial: FacetSettings = {
			...structuredClone(DEFAULT_SETTINGS),
			skills: { disabled: ["alpha-builtin"] },
		};
		const view = mount(initial);
		await flush();

		expect(switchFor(view.container, "alpha-builtin")?.checked).toBe(false);
		expect(switchFor(view.container, "beta-builtin")?.checked).toBe(true);

		const beta = switchFor(view.container, "beta-builtin");
		expect(beta).not.toBeNull();
		clickSwitch(beta as HTMLInputElement);
		expect(view.settings().skills).toEqual({ disabled: ["alpha-builtin", "beta-builtin"] });
		expect(switchFor(view.container, "beta-builtin")?.checked).toBe(false);

		const alpha = switchFor(view.container, "alpha-builtin");
		expect(alpha).not.toBeNull();
		clickSwitch(alpha as HTMLInputElement);
		expect(view.settings().skills).toEqual({ disabled: ["beta-builtin"] });
		expect(switchFor(view.container, "alpha-builtin")?.checked).toBe(true);
	});

	it("读取失败时显示错误信息，点击重试后恢复列表", async () => {
		const load = vi
			.fn<() => Promise<SkillInfo[]>>()
			.mockRejectedValueOnce(new Error("boom"))
			.mockResolvedValueOnce(SAMPLE_SKILLS);
		const view = mount(structuredClone(DEFAULT_SETTINGS), fakeData(load));
		await flush();

		expect(view.container.textContent).toContain("boom");
		const retry = view.container.querySelector<HTMLButtonElement>(".set-note-action");
		expect(retry).not.toBeNull();
		act(() => {
			retry?.click();
		});
		await flush();

		expect(load).toHaveBeenCalledTimes(2);
		expect(switchFor(view.container, "alpha-user")?.checked).toBe(true);
	});

	it("切换 data 引用时重新拉取新主机的技能列表", async () => {
		const first = fakeData(async () => [SAMPLE_SKILLS[0] as SkillInfo]);
		const second = fakeData(async () => [
			{ name: "remote-only", description: "On remote host", builtin: false, disableModelInvocation: false },
		]);
		const view = mount(structuredClone(DEFAULT_SETTINGS), first);
		await flush();
		expect(switchFor(view.container, "beta-builtin")).not.toBeNull();

		view.rerenderWithData(second);
		await flush();
		expect(switchFor(view.container, "beta-builtin")).toBeNull();
		expect(switchFor(view.container, "remote-only")?.checked).toBe(true);
	});

	it("技能列表为空时显示空提示", async () => {
		const view = mount(
			structuredClone(DEFAULT_SETTINGS),
			fakeData(async () => []),
		);
		await flush();
		expect(view.container.textContent).toContain("没有可用的技能");
	});

	it("支持查看、安装、更新与卸载扩展/技能包，并在变更后刷新技能列表", async () => {
		const loadSkills = vi.fn(async () => SAMPLE_SKILLS);
		let currentPackages = [
			{
				source: "npm:@demo/kit",
				scope: "user" as const,
				installed: true,
				filtered: false,
				extensionCount: 1,
				skillCount: 2,
				promptCount: 0,
				themeCount: 0,
			},
		];
		const loadPackages = vi.fn(async () => ({ packages: currentPackages, issues: [] }));
		const installPackage = vi.fn(async (source: string) => {
			currentPackages = [
				...currentPackages,
				{
					source,
					scope: "user" as const,
					installed: true,
					filtered: false,
					extensionCount: 0,
					skillCount: 1,
					promptCount: 0,
					themeCount: 0,
				},
			];
			return { packages: currentPackages, issues: [] };
		});
		const updatePackages = vi.fn(async () => ({ packages: currentPackages, issues: [] }));
		const removePackage = vi.fn(async (source: string) => {
			currentPackages = currentPackages.filter((item) => item.source !== source);
			return { packages: currentPackages, issues: [] };
		});

		const view = mount(structuredClone(DEFAULT_SETTINGS), {
			...fakeData(loadSkills),
			loadPackages,
			installPackage,
			updatePackages,
			removePackage,
		});
		await flush();

		expect(view.container.textContent).toContain("npm:@demo/kit");
		expect(view.container.textContent).toContain("1 个扩展");
		expect(view.container.textContent).toContain("2 个技能");

		// 安装新包
		const input = view.container.querySelector<HTMLInputElement>("input[placeholder]");
		const form = view.container.querySelector("form");
		if (input === null || form === null) {
			throw new Error("缺少包安装表单");
		}
		act(() => {
			const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
			setter?.call(input, "npm:@demo/extra");
			input.dispatchEvent(new Event("input", { bubbles: true }));
		});
		act(() => {
			form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
		});
		await flush();
		expect(installPackage).toHaveBeenCalledWith("npm:@demo/extra");
		expect(view.container.textContent).toContain("npm:@demo/extra");
		expect(loadSkills).toHaveBeenCalledTimes(2);

		// 更新全部
		const updateAllBtn = Array.from(view.container.querySelectorAll("button")).find((btn) =>
			(btn.textContent ?? "").includes("全部更新"),
		);
		act(() => updateAllBtn?.click());
		await flush();
		expect(updatePackages).toHaveBeenCalledWith(undefined);

		// 卸载需要二次确认
		const removeBtn = view.container.querySelector<HTMLButtonElement>(
			'button[aria-label="卸载 npm:@demo/kit"]',
		);
		act(() => removeBtn?.click());
		await flush();
		const confirmBtn = Array.from(document.querySelectorAll("button")).find(
			(btn) => (btn.textContent ?? "").trim() === "卸载",
		);
		act(() => confirmBtn?.click());
		await flush();
		expect(removePackage).toHaveBeenCalledWith("npm:@demo/kit");
		expect(view.container.textContent).not.toContain("npm:@demo/kit");
	});
});
