/**
 * 自动化分节的交互测试：列表与运行历史、新建草稿提交、删除确认。
 */
import type { AutomationDefinition, AutomationRun, AutomationSummary } from "@facet/protocol";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pageLayerStack } from "../layer-stack.ts";
import { AutomationsSection } from "./automations-section.tsx";
import type { AutomationsDataSource } from "./settings-data-source.ts";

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

function setTextareaValue(textarea: HTMLTextAreaElement, value: string): void {
	const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
	setter?.call(textarea, value);
	textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

function automation(overrides: Partial<AutomationDefinition> = {}): AutomationDefinition {
	return {
		id: "a1",
		name: "每晚巡检",
		prompt: "检查一下",
		schedule: { rrule: "FREQ=DAILY;BYHOUR=9;BYMINUTE=0", dtstart: Date.now() },
		enabled: true,
		nextRunAt: Date.now() + 3_600_000,
		cwd: "/work/app",
		createdAt: Date.now(),
		updatedAt: Date.now(),
		...overrides,
	};
}

function run(overrides: Partial<AutomationRun> = {}): AutomationRun {
	return {
		id: "r1",
		automationId: "a1",
		trigger: "scheduled",
		status: "completed",
		scheduledFor: Date.now() - 60_000,
		startedAt: Date.now() - 59_000,
		finishedAt: Date.now() - 58_000,
		sessionFile: "/sessions/r1.jsonl",
		output: "一切正常",
		createdAt: Date.now() - 60_000,
		...overrides,
	};
}

function createDataSource(summaries: readonly AutomationSummary[], runs: readonly AutomationRun[]) {
	const spies = {
		runNow: vi.fn(async () => run({ status: "pending" })),
		saveAutomation: vi.fn(async (draft: Parameters<AutomationsDataSource["saveAutomation"]>[0]) =>
			automation({ id: draft.id ?? "created", name: draft.name }),
		),
		removeAutomation: vi.fn(async () => undefined),
		cancelRun: vi.fn(async () => true),
	};
	const data: AutomationsDataSource = {
		loadAutomations: async () => [...summaries],
		loadRuns: async () => [...runs],
		saveAutomation: spies.saveAutomation,
		removeAutomation: spies.removeAutomation,
		runNow: spies.runNow,
		cancelRun: spies.cancelRun,
		subscribe: () => () => {},
	};
	return { data, spies };
}

async function flush(): Promise<void> {
	await act(async () => {
		await Promise.resolve();
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
}

function textButton(label: string, scope: ParentNode = document.body): HTMLButtonElement | undefined {
	return [...scope.querySelectorAll<HTMLButtonElement>("button")].find(
		(button) => button.textContent?.trim() === label,
	);
}

describe("AutomationsSection", () => {
	it("列出任务与日程，立即运行触发 runNow，历史里展示运行并可打开会话", async () => {
		const { data, spies } = createDataSource(
			[{ automation: automation() }],
			[run({ status: "running", output: undefined, finishedAt: undefined })],
		);
		const onOpenSession = vi.fn();
		act(() => {
			root.render(<AutomationsSection data={data} canEdit onOpenSession={onOpenSession} />);
		});
		await flush();
		expect(container.textContent).toContain("每晚巡检");
		expect(container.textContent).toContain("每天 09:00");

		act(() => textButton("立即运行")?.click());
		await flush();
		expect(spies.runNow).toHaveBeenCalledWith("a1");

		// Master-Detail 自动选中首个任务并展示其运行记录
		expect(textButton("取消运行")).toBeDefined();

		act(() => textButton("打开会话")?.click());
		expect(onOpenSession).toHaveBeenCalledWith("/sessions/r1.jsonl");

		act(() => textButton("取消运行")?.click());
		await flush();
		expect(spies.cancelRun).toHaveBeenCalledWith("r1");
	});

	it("多任务时点击左侧清单切换右侧详情与运行历史", async () => {
		const loadRuns = vi.fn(async (id: string) => [
			run({ id: `run-${id}`, automationId: id, output: `输出-${id}` }),
		]);
		const base = createDataSource(
			[
				{ automation: automation({ id: "a1", name: "任务一" }) },
				{ automation: automation({ id: "a2", name: "任务二" }) },
			],
			[],
		);
		const data: AutomationsDataSource = { ...base.data, loadRuns };
		act(() => {
			root.render(<AutomationsSection data={data} canEdit onOpenSession={() => {}} />);
		});
		await flush();
		expect(container.querySelector(".auto-detail-title")?.textContent).toBe("任务一");
		expect(container.textContent).toContain("输出-a1");

		const secondItem = [...container.querySelectorAll<HTMLButtonElement>(".auto-item-btn")].find((btn) =>
			btn.textContent?.includes("任务二"),
		);
		act(() => secondItem?.click());
		await flush();
		expect(loadRuns).toHaveBeenCalledWith("a2");
		expect(container.querySelector(".auto-detail-title")?.textContent).toBe("任务二");
		expect(container.textContent).toContain("输出-a2");
	});

	it("有导出导入数据源时导出写文件、导入读文件并刷新列表", async () => {
		const base = createDataSource([], []);
		const saveText = vi.fn(async () => true);
		const importJson = vi.fn(async () => []);
		const data: AutomationsDataSource = {
			...base.data,
			exportJson: async () => '{"version":1,"automations":[]}',
			importJson,
			saveText,
		};
		act(() => {
			root.render(<AutomationsSection data={data} canEdit />);
		});
		await flush();
		act(() => textButton("导出")?.click());
		await flush();
		expect(saveText).toHaveBeenCalledWith("automations.json", '{"version":1,"automations":[]}');

		const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]');
		expect(fileInput).not.toBeNull();
		const file = new File(['{"version":1,"automations":[]}'], "automations.json", {
			type: "application/json",
		});
		Object.defineProperty(fileInput, "files", { value: [file], configurable: true });
		act(() => {
			fileInput?.dispatchEvent(new Event("change", { bubbles: true }));
		});
		await vi.waitFor(() => {
			expect(importJson).toHaveBeenCalledWith('{"version":1,"automations":[]}');
		});
	});

	it("新建弹窗提交日程与目标目录；只读连接下不能新建", async () => {
		const { data, spies } = createDataSource([], []);
		act(() => {
			root.render(<AutomationsSection data={data} canEdit />);
		});
		await flush();

		act(() => textButton("新建自动化")?.click());
		await flush();
		const name = document.body.querySelector<HTMLInputElement>('input[placeholder="每晚巡检"]');
		const prompt = document.body.querySelector<HTMLTextAreaElement>("textarea.automation-prompt");
		const directory = document.body.querySelector<HTMLInputElement>('input[placeholder="/绝对路径"]');
		expect(name).not.toBeNull();
		expect(prompt).not.toBeNull();
		expect(directory).not.toBeNull();
		act(() => {
			if (name !== null) setInputValue(name, "晨间汇总");
			if (prompt !== null) setTextareaValue(prompt, "汇总昨天的变更");
			if (directory !== null) setInputValue(directory, "/work/app");
		});
		await flush();
		act(() => textButton("保存")?.click());
		await flush();
		expect(spies.saveAutomation).toHaveBeenCalledTimes(1);
		expect(spies.saveAutomation.mock.calls[0]?.[0]).toMatchObject({
			name: "晨间汇总",
			prompt: "汇总昨天的变更",
			rrule: "FREQ=DAILY;BYHOUR=9;BYMINUTE=0",
			enabled: true,
			cwd: "/work/app",
		});
		// 新建草稿不带 id
		expect(spies.saveAutomation.mock.calls[0]?.[0]).not.toHaveProperty("id");
	});

	it("目标目录用项目选择器：可搜索选项目、选路径按钮挑目录、菜单里添加项目", async () => {
		const base = createDataSource([], []);
		const pickFolder = vi
			.fn<() => Promise<string | undefined>>()
			.mockResolvedValueOnce("/picked/raw")
			.mockResolvedValueOnce("/picked/added");
		const addProject = vi.fn(async (path: string) => path);
		const data: AutomationsDataSource = {
			...base.data,
			loadProjects: async () => [
				{ path: "/work/app", name: "工作台", createdAt: 1, lastUsedAt: 2 },
				{ path: "/work/other", name: undefined, createdAt: 1, lastUsedAt: 1 },
			],
			pickFolder,
			addProject,
		};
		act(() => {
			root.render(<AutomationsSection data={data} canEdit />);
		});
		await flush();
		act(() => textButton("新建自动化")?.click());
		await flush();
		const name = document.body.querySelector<HTMLInputElement>('input[placeholder="每晚巡检"]');
		const prompt = document.body.querySelector<HTMLTextAreaElement>("textarea.automation-prompt");
		const trigger = () => document.body.querySelector<HTMLButtonElement>('button[aria-label="目录"]');
		expect(name).not.toBeNull();
		expect(prompt).not.toBeNull();
		expect(trigger()).not.toBeNull();
		expect(trigger()?.textContent).toContain("选择项目或路径");
		act(() => {
			if (name !== null) setInputValue(name, "巡检");
			if (prompt !== null) setTextareaValue(prompt, "检查");
		});

		// 打开菜单：搜索过滤后点选项目
		act(() => trigger()?.click());
		await flush();
		const search = document.body.querySelector<HTMLInputElement>('input[aria-label="搜索项目"]');
		expect(search).not.toBeNull();
		act(() => {
			if (search !== null) setInputValue(search, "工作");
		});
		await flush();
		expect(textButton("/work/other")).toBeUndefined();
		act(() => textButton("工作台")?.click());
		await flush();
		expect(trigger()?.textContent).toContain("工作台");

		// 菜单外的「选择路径」只挑目录，不登记项目
		act(() => textButton("选择路径")?.click());
		await flush();
		expect(pickFolder).toHaveBeenCalledTimes(1);
		expect(addProject).not.toHaveBeenCalled();
		expect(trigger()?.textContent).toContain("/picked/raw");

		// 菜单里的「添加项目」挑目录并登记
		act(() => trigger()?.click());
		await flush();
		act(() => textButton("添加项目")?.click());
		await flush();
		expect(pickFolder).toHaveBeenCalledTimes(2);
		expect(addProject).toHaveBeenCalledWith("/picked/added");
		expect(trigger()?.textContent).toContain("/picked/added");

		act(() => textButton("保存")?.click());
		await flush();
		expect(base.spies.saveAutomation).toHaveBeenCalledTimes(1);
		expect(base.spies.saveAutomation.mock.calls[0]?.[0]).toMatchObject({ cwd: "/picked/added" });
	});

	it("代理后端可选 ACP Agent，模型只列已配置提供方的模型，切到 ACP 后不再提交模型与档位", async () => {
		const base = createDataSource([], []);
		const model = (provider: string, id: string, name: string) => ({
			provider,
			id,
			name,
			api: "openai-responses",
			reasoning: true,
			contextWindow: 1000,
			maxTokens: 100,
			input: [] as [],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		});
		const data: AutomationsDataSource = {
			...base.data,
			loadModels: async () => [model("openai", "gpt-5", "GPT-5"), model("anthropic", "claude", "Claude")],
			loadProviders: async () => [
				{ id: "openai", name: "OpenAI", authenticated: true, modelCount: 1 },
				{ id: "anthropic", name: "Anthropic", authenticated: false, modelCount: 1 },
			],
			loadAgents: async () => [
				{ id: "pi", kind: "pi", name: "Pi", available: true, enabled: true, builtIn: true },
				{ id: "claude-code", kind: "acp", name: "Claude Code", available: true, enabled: true },
			],
		};
		act(() => {
			root.render(<AutomationsSection data={data} canEdit />);
		});
		await flush();
		act(() => textButton("新建自动化")?.click());
		await flush();
		const name = document.body.querySelector<HTMLInputElement>('input[placeholder="每晚巡检"]');
		const prompt = document.body.querySelector<HTMLTextAreaElement>("textarea.automation-prompt");
		const directory = document.body.querySelector<HTMLInputElement>('input[placeholder="/绝对路径"]');
		const modelSelect = () => document.body.querySelector<HTMLSelectElement>('select[aria-label="模型"]');
		const thinkingSelect = () =>
			document.body.querySelector<HTMLSelectElement>('select[aria-label="思考档位"]');
		const agentSelect = () => document.body.querySelector<HTMLSelectElement>('select[aria-label="代理"]');
		expect(agentSelect()).not.toBeNull();
		expect([...(agentSelect()?.options ?? [])].map((option) => option.textContent)).toEqual([
			"Pi",
			"Claude Code",
		]);
		const modelOptions = [...(modelSelect()?.options ?? [])].map((option) => option.textContent ?? "");
		expect(modelOptions[0]).toBe("默认模型");
		expect(modelOptions.some((label) => label.includes("GPT-5"))).toBe(true);
		expect(modelOptions.some((label) => label.includes("Claude"))).toBe(false);
		expect([...(thinkingSelect()?.options ?? [])][0]?.textContent).toBe("默认");

		act(() => {
			if (name !== null) setInputValue(name, "巡检");
			if (prompt !== null) setTextareaValue(prompt, "检查");
			if (directory !== null) setInputValue(directory, "/work/app");
			const agent = agentSelect();
			if (agent !== null) {
				Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(
					agent,
					"claude-code",
				);
				agent.dispatchEvent(new Event("change", { bubbles: true }));
			}
		});
		await flush();
		expect(modelSelect()).toBeNull();
		expect(thinkingSelect()).toBeNull();

		act(() => textButton("保存")?.click());
		await flush();
		expect(base.spies.saveAutomation).toHaveBeenCalledTimes(1);
		const draft = base.spies.saveAutomation.mock.calls[0]?.[0];
		expect(draft).toMatchObject({ agentId: "claude-code", cwd: "/work/app" });
		expect(draft).not.toHaveProperty("model");
		expect(draft).not.toHaveProperty("thinkingLevel");
	});

	it("进入页面时不挂出编辑弹窗，只有点新建或编辑才打开", async () => {
		const { data } = createDataSource([], []);
		act(() => {
			root.render(<AutomationsSection data={data} canEdit />);
		});
		await flush();
		expect(document.body.querySelector("dialog.is-automation")).toBeNull();
		expect(document.body.querySelector(".modal-slot dialog")).toBeNull();
		expect(container.querySelector(".set-group-title")).toBeNull();
		act(() => textButton("新建自动化")?.click());
		await flush();
		const dialog = document.body.querySelector("dialog.is-automation");
		expect(dialog).not.toBeNull();
		expect(dialog?.textContent).toContain("新建自动化");
	});

	it("日程用分段切换、24 小时制时间与星期胶囊，每小时只显示分钟", async () => {
		const { data, spies } = createDataSource([], []);
		act(() => {
			root.render(<AutomationsSection data={data} canEdit />);
		});
		await flush();
		act(() => textButton("新建自动化")?.click());
		await flush();
		const name = document.body.querySelector<HTMLInputElement>('input[placeholder="每晚巡检"]');
		const prompt = document.body.querySelector<HTMLTextAreaElement>("textarea.automation-prompt");
		const directory = document.body.querySelector<HTMLInputElement>('input[placeholder="/绝对路径"]');
		expect(document.body.querySelector(".auto-form-body.scroll-y")).not.toBeNull();
		const cadence = document.body.querySelector<HTMLElement>('[role="radiogroup"][aria-label="日程"]');
		expect(cadence).not.toBeNull();
		expect(document.body.querySelector('[role="radiogroup"][aria-label="天"]')).toBeNull();
		expect(document.body.querySelector<HTMLInputElement>('input[aria-label="小时"]')?.value).toBe("09");
		expect(document.body.querySelector<HTMLInputElement>('input[aria-label="分钟"]')?.value).toBe("00");
		expect(document.body.querySelector('button[aria-label^="上午或下午"]')).toBeNull();
		act(() => textButton("21:00")?.click());
		await flush();
		expect(document.body.querySelector<HTMLInputElement>('input[aria-label="小时"]')?.value).toBe("21");

		act(() => textButton("每周", cadence ?? document.body)?.click());
		await flush();
		const dayGroup = document.body.querySelector<HTMLElement>('[role="radiogroup"][aria-label="天"]');
		expect(dayGroup).not.toBeNull();
		expect([...(dayGroup?.querySelectorAll('[role="radio"]') ?? [])].map((item) => item.textContent)).toEqual(
			["周日", "周一", "周二", "周三", "周四", "周五", "周六"],
		);
		act(() => {
			textButton("周三", dayGroup ?? document.body)?.click();
			if (name !== null) setInputValue(name, "巡检");
			if (prompt !== null) setTextareaValue(prompt, "检查");
			if (directory !== null) setInputValue(directory, "/work/app");
		});
		await flush();
		act(() => textButton("保存")?.click());
		await flush();
		expect(spies.saveAutomation.mock.calls[0]?.[0]).toMatchObject({
			rrule: "FREQ=WEEKLY;BYDAY=WE;BYHOUR=21;BYMINUTE=0",
		});

		// 每小时档位只显示分钟与分钟预设，不显示小时
		act(() => textButton("新建自动化")?.click());
		await flush();
		const hourlyCadence = document.body.querySelector<HTMLElement>('[role="radiogroup"][aria-label="日程"]');
		act(() => textButton("每小时", hourlyCadence ?? document.body)?.click());
		await flush();
		expect(document.body.querySelector<HTMLInputElement>('input[aria-label="小时"]')).toBeNull();
		expect(document.body.querySelector<HTMLInputElement>('input[aria-label="分钟"]')).not.toBeNull();
		expect(textButton(":00")).toBeDefined();
		expect(textButton(":15")).toBeDefined();
		expect(textButton(":30")).toBeDefined();
		expect(textButton(":45")).toBeDefined();
	});

	it("自定义 cron 面板拆出五段字段并按状态行给出描述或错误", async () => {
		const { data } = createDataSource([], []);
		act(() => {
			root.render(<AutomationsSection data={data} canEdit />);
		});
		await flush();
		act(() => textButton("新建自动化")?.click());
		await flush();
		const cadence = document.body.querySelector<HTMLElement>('[role="radiogroup"][aria-label="日程"]');
		act(() => textButton("自定义 cron", cadence ?? document.body)?.click());
		await flush();
		const cronInput = document.body.querySelector<HTMLTextAreaElement>('textarea[aria-label="cron"]');
		expect(cronInput).not.toBeNull();
		expect(cronInput?.value).toBe("0 9 * * *");
		expect(document.body.querySelector(".auto-cron-status")?.textContent).toContain("每天 9:00");
		act(() => {
			if (cronInput !== null) setTextareaValue(cronInput, "");
		});
		await flush();
		expect(document.body.querySelector(".auto-cron-status")?.textContent).toContain("输入一个五字段 cron");
		act(() => {
			if (cronInput !== null) setTextareaValue(cronInput, "0 9 * * 1-5");
		});
		await flush();
		const chips = [...document.body.querySelectorAll(".auto-cron-field")].map(
			(item) => item.textContent ?? "",
		);
		expect(chips).toEqual(["分钟0", "小时9", "日*", "月*", "星期1-5"]);
		expect(document.body.querySelector(".auto-cron-status")?.textContent).toContain("工作日 9:00");
		expect(document.body.querySelector(".auto-cron-status.is-error")).toBeNull();

		act(() => {
			if (cronInput !== null) setTextareaValue(cronInput, "0 9 * *");
		});
		await flush();
		const status = document.body.querySelector(".auto-cron-status.is-error");
		expect(status?.textContent).toContain("保存前输入有效的五字段 cron");

		// 完整 cron（按月）合法但归入自定义日程
		act(() => {
			if (cronInput !== null) setTextareaValue(cronInput, "0 9 1 * *");
		});
		await flush();
		expect(document.body.querySelector(".auto-cron-status.is-error")).toBeNull();
		expect(document.body.querySelector(".auto-cron-status")?.textContent).toContain("有效的自定义 cron");

		// 多行复合 cron：精确表达分钟与小时都不同的多个时间点
		act(() => {
			if (cronInput !== null) setTextareaValue(cronInput, "10 9 * * 1-5\n30 13 * * 1-5");
		});
		await flush();
		expect(document.body.querySelector(".auto-cron-status.is-error")).toBeNull();
		expect(document.body.querySelector(".auto-cron-status")?.textContent).toContain("09:10, 13:30");
	});

	it("只读连接下新建按钮置灰", async () => {
		const { data } = createDataSource([{ automation: automation() }], []);
		act(() => {
			root.render(<AutomationsSection data={data} canEdit={false} />);
		});
		await flush();
		expect(textButton("新建自动化")?.disabled).toBe(true);
		expect(textButton("立即运行")?.disabled).toBe(true);
	});

	it("删除需要二次确认，确认后调用 removeAutomation", async () => {
		const { data, spies } = createDataSource([{ automation: automation() }], []);
		act(() => {
			root.render(<AutomationsSection data={data} canEdit />);
		});
		await flush();
		const deleteButton = container.querySelector<HTMLButtonElement>('button[aria-label="删除自动化"]');
		expect(deleteButton).not.toBeNull();
		act(() => deleteButton?.click());
		await flush();
		const dialog = document.body.querySelector(".modal-slot");
		expect(dialog?.textContent).toContain("删除「每晚巡检」及其运行记录？");
		const confirm = textButton("删除自动化", dialog ?? document.body);
		act(() => confirm?.click());
		await flush();
		expect(spies.removeAutomation).toHaveBeenCalledWith("a1");
	});

	it("新建弹窗高级选项默认收起，点击展开后显示前置命令、事件触发与开关", async () => {
		const { data } = createDataSource([], []);
		act(() => {
			root.render(<AutomationsSection data={data} canEdit />);
		});
		await flush();
		act(() => textButton("新建自动化")?.click());
		await flush();

		const toggle = document.body.querySelector<HTMLButtonElement>(".auto-advanced-toggle");
		expect(toggle).not.toBeNull();
		expect(toggle?.getAttribute("aria-expanded")).toBe("false");
		expect(document.body.querySelector('input[placeholder="可选 shell 命令"]')).toBeNull();
		expect(document.body.querySelector('select[aria-label="事件触发"]')).toBeNull();

		act(() => toggle?.click());
		await flush();
		expect(toggle?.getAttribute("aria-expanded")).toBe("true");
		expect(document.body.querySelector('input[placeholder="可选 shell 命令"]')).not.toBeNull();
		expect(document.body.querySelector('select[aria-label="事件触发"]')).not.toBeNull();
		expect(document.body.querySelectorAll(".auto-switches .ui-switch")).toHaveLength(3);
	});
});
