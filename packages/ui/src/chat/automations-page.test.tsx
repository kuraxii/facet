/**
 * 自动化页面的用例：作为主栏整页渲染任务列表，页头关闭按钮通知宿主，无数据源时给不可用提示。
 */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AutomationsPage } from "./automations-page.tsx";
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
});

async function flush(): Promise<void> {
	await act(async () => {
		await Promise.resolve();
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
}

function stubData(): AutomationsDataSource {
	return {
		loadAutomations: async () => [],
		loadRuns: async () => [],
		saveAutomation: async (draft) => ({
			id: draft.id ?? "a1",
			name: draft.name,
			prompt: draft.prompt,
			schedule: { rrule: draft.rrule, dtstart: draft.dtstart },
			enabled: draft.enabled,
			nextRunAt: Date.now(),
			cwd: draft.cwd,
			createdAt: Date.now(),
			updatedAt: Date.now(),
		}),
		removeAutomation: async () => undefined,
		runNow: async () => {
			throw new Error("unused");
		},
		cancelRun: async () => true,
		subscribe: () => () => {},
	};
}

describe("AutomationsPage", () => {
	it("整页渲染自动化内容，页头不放关闭按钮", async () => {
		act(() => {
			root.render(<AutomationsPage data={stubData()} />);
		});
		await flush();
		expect(container.querySelector(".auto-page")).not.toBeNull();
		const head = container.querySelector(".auto-head");
		expect(head?.textContent).toContain("自动化");
		expect(head?.textContent).toContain("新建自动化");
		expect(container.textContent).toContain("还没有自动化任务");
		expect(head?.querySelector(".ui-icon-btn")).toBeNull();
	});

	it("没有数据源时给不可用提示", async () => {
		act(() => {
			root.render(<AutomationsPage />);
		});
		await flush();
		expect(container.textContent).toContain("这台主机不支持自动化");
	});
});
