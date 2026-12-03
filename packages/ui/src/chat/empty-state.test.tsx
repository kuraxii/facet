import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pageLayerStack } from "../layer-stack.ts";
import { EmptyState } from "./EmptyState.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DIRECTORIES = ["/work/app", "/work/other"];
const AGENTS = [
	{ id: "pi", kind: "pi" as const, name: "Pi", available: true, enabled: true, builtIn: true },
	{
		id: "antigravity",
		kind: "acp" as const,
		name: "Antigravity",
		available: true,
		enabled: true,
		builtIn: true,
	},
];

function render(cwd: string | undefined, canCreate: boolean): string {
	return renderToStaticMarkup(
		createElement(EmptyState, {
			hostName: "Local",
			cwd,
			directories: DIRECTORIES,
			agents: AGENTS,
			selectedAgentId: "pi",
			onSelectCwd: () => {},
			onSelectAgent: () => {},
			canCreate,
			onSend: () => {},
			onPickFolder: () => {},
		}),
	);
}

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

describe("空状态页", () => {
	it("未选择目录时显示默认欢迎语与无项目", () => {
		const html = render(undefined, true);
		expect(html).toContain("嘿，我们接下来做什么?");
		expect(html).toContain("无项目");
	});

	it("选中目录时在欢迎语里带出目录名", () => {
		const html = render("/work/app", true);
		expect(html).toContain("嘿，我们接下来在 app 里做什么？");
		const winHtml = render("D:\\User\\Desktop\\ZTools", true);
		expect(winHtml).toContain("嘿，我们接下来在 ZTools 里做什么？");
		expect(winHtml).not.toContain("D:\\User\\Desktop");
	});

	it("草稿为空时发送按钮置灰且不显示状态统计芯片", () => {
		const html = render("/work/app", true);
		expect(html).toMatch(/aria-label="发送"[^>]*disabled/);
		expect(html).not.toContain('data-chip="stats"');
		expect(html).not.toContain('data-chip="context"');
	});

	it("多主机选择器按预期渲染", () => {
		const html = renderToStaticMarkup(
			createElement(EmptyState, {
				hostName: "laptop",
				selectedHostEndpoint: "ssh://laptop",
				hosts: [
					{ endpoint: "local", name: "This computer", isLocal: true, phase: "ready" },
					{ endpoint: "ssh://laptop", name: "laptop", isLocal: false, phase: "ready" },
				],
				cwd: "/work/app",
				directories: DIRECTORIES,
				agents: AGENTS,
				selectedAgentId: "pi",
				onSelectCwd: () => {},
				onSelectAgent: () => {},
				canCreate: true,
				onSend: () => {},
				onPickFolder: () => {},
			}),
		);
		expect(html).toContain("laptop");
	});

	it("项目弹窗展示三段式结构并支持新建、无项目与行内改名移除", async () => {
		const onSelectCwd = vi.fn();
		const onPickFolder = vi.fn();
		const onRenameProject = vi.fn().mockResolvedValue(undefined);
		const onRemoveProject = vi.fn().mockResolvedValue(undefined);

		act(() => {
			root.render(
				<EmptyState
					hostName="Local"
					cwd="/work/app"
					projects={[
						{ path: "/work/app", name: "CLI Project" },
						{ path: "/work/other", name: undefined },
					]}
					directories={DIRECTORIES}
					agents={AGENTS}
					selectedAgentId="pi"
					onSelectCwd={onSelectCwd}
					onSelectAgent={() => {}}
					canCreate={true}
					onSend={() => {}}
					onPickFolder={onPickFolder}
					onRenameProject={onRenameProject}
					onRemoveProject={onRemoveProject}
				/>,
			);
		});

		expect(container.querySelector("h1")?.textContent).toContain("CLI Project");
		const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="选择项目"]');
		expect(trigger?.className).toContain("is-selected");
		act(() => trigger?.click());

		const pop = container.querySelector<HTMLElement>(".chip-pop.is-project");
		expect(pop).not.toBeNull();
		expect(pop?.querySelectorAll("hr.chip-pop-divider")).toHaveLength(2);
		const labels = [...(pop?.querySelectorAll(".chip-pop-item") ?? [])].map((el) => el.textContent?.trim());
		expect(labels).toEqual(["CLI Project", "other", "新建项目", "无项目"]);

		// 悬停改名保存
		const renameBtn = pop?.querySelectorAll<HTMLButtonElement>('button[aria-label="重命名"]')[1];
		expect(renameBtn).toBeDefined();
		act(() => renameBtn?.click());
		const input = pop?.querySelector<HTMLInputElement>('input[aria-label="项目名称"]');
		expect(input).not.toBeNull();
		act(() => {
			if (input) {
				const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
				setter?.call(input, "Other Alias");
				input.dispatchEvent(new Event("input", { bubbles: true }));
			}
		});
		await act(async () => {
			pop
				?.querySelector("form.chip-pop-inline")
				?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
			await Promise.resolve();
		});
		expect(onRenameProject).toHaveBeenCalledWith("/work/other", "Other Alias");

		// 移除项目
		const removeBtn = pop?.querySelectorAll<HTMLButtonElement>('button[aria-label="移除"]')[0];
		expect(removeBtn).toBeDefined();
		await act(async () => {
			removeBtn?.click();
			await Promise.resolve();
		});
		expect(onRemoveProject).toHaveBeenCalledWith("/work/app");

		// 点击无项目
		const noProjectBtn = [...(pop?.querySelectorAll<HTMLButtonElement>(".chip-pop-item") ?? [])].find((btn) =>
			btn.textContent?.includes("无项目"),
		);
		act(() => noProjectBtn?.click());
		expect(onSelectCwd).toHaveBeenCalledWith(undefined);
	});
});
