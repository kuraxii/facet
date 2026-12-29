import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { pageLayerStack } from "../layer-stack.ts";
import { NewSessionView } from "./NewSessionView.tsx";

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
		createElement(NewSessionView, {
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
		expect(html).toContain("我们接下来做什么？");
		expect(html).toContain("无项目");
	});

	it("选中目录时在欢迎语里带出目录名", () => {
		const html = render("/work/app", true);
		expect(html).toContain("我们接下来在 app 里做什么？");
		const winHtml = render("D:\\User\\Desktop\\ZTools", true);
		expect(winHtml).toContain("我们接下来在 ZTools 里做什么？");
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
			createElement(NewSessionView, {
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

	it("项目弹窗展示三段式结构并支持新建、无项目与行内移除", async () => {
		const onSelectCwd = vi.fn();
		const onPickFolder = vi.fn();
		const onRemoveProject = vi.fn().mockResolvedValue(undefined);

		act(() => {
			root.render(
				<NewSessionView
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
					onRemoveProject={onRemoveProject}
				/>,
			);
		});

		expect(container.querySelector("h1")?.textContent).toContain("CLI Project");
		const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="选择项目"]');
		expect(trigger?.textContent).toContain("CLI Project");
		act(() => trigger?.click());

		const pop = container.querySelector<HTMLElement>(".chip-pop.is-project");
		expect(pop).not.toBeNull();
		expect(pop?.querySelectorAll("hr.chip-pop-divider")).toHaveLength(2);
		const labels = [...(pop?.querySelectorAll(".ui-menu-item") ?? [])].map((el) => el.textContent?.trim());
		expect(labels).toEqual(["CLI Project", "other", "新建项目", "无项目"]);
		expect(pop?.querySelector('svg[data-icon="folder-plus-corner"]')).not.toBeNull();
		expect(pop?.querySelector('button[aria-label="重命名"]')).toBeNull();
		const projectRows = pop?.querySelectorAll(".chip-pop-row-wrap .ui-menu-item") ?? [];
		expect(projectRows[0]?.querySelector('svg[data-icon="check"].ui-menu-check')).not.toBeNull();
		expect(projectRows[1]?.querySelector('svg[data-icon="check"]')).toBeNull();

		// 移除项目
		const removeBtn = pop?.querySelectorAll<HTMLButtonElement>('button[aria-label="移除"]')[0];
		expect(removeBtn).toBeDefined();
		expect(removeBtn?.querySelector('svg[data-icon="trash-2"]')).not.toBeNull();
		await act(async () => {
			removeBtn?.click();
			await Promise.resolve();
		});
		expect(onRemoveProject).toHaveBeenCalledWith("/work/app");

		// 点击无项目
		const noProjectBtn = [...(pop?.querySelectorAll<HTMLButtonElement>(".ui-menu-item") ?? [])].find((btn) =>
			btn.textContent?.includes("无项目"),
		);
		expect(noProjectBtn?.querySelector('svg[data-icon="folder-x-corner"]')).not.toBeNull();
		act(() => noProjectBtn?.click());
		expect(onSelectCwd).toHaveBeenCalledWith(undefined);
	});

	it("Git 仓库展示分支与 Work in a New Worktree 开关，且延迟发送失败时不清空草稿", async () => {
		const onCheckoutBranch = vi.fn().mockResolvedValue(undefined);
		const onChangeWorktreeIntent = vi.fn();
		const onRemoveWorktree = vi.fn().mockResolvedValue(undefined);
		const onSend = vi.fn().mockResolvedValue(false);

		act(() => {
			root.render(
				<NewSessionView
					hostName="Local"
					cwd="/work/facet"
					directories={["/work/facet"]}
					agents={AGENTS}
					selectedAgentId="pi"
					onSelectCwd={() => {}}
					onSelectAgent={() => {}}
					canCreate={true}
					value="实现 worktree"
					onSend={onSend}
					onPickFolder={() => {}}
					gitBranches={{
						isRepo: true,
						currentBranch: "main",
						detached: false,
						isDirty: true,
						dirtyCount: 2,
						branches: [
							{ name: "main", current: true },
							{ name: "feat/acp", current: false },
						],
					}}
					worktrees={[
						{
							id: "wt1",
							path: "/wt/facet-1",
							branch: "(detached)",
							baseRef: "main",
							managed: true,
							runningCount: 1,
							sessionCount: 2,
						},
					]}
					worktreeIntent={{ kind: "new-worktree", baseRef: "main" }}
					onCheckoutBranch={onCheckoutBranch}
					onChangeWorktreeIntent={onChangeWorktreeIntent}
					onRemoveWorktree={onRemoveWorktree}
				/>,
			);
		});

		const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="选择分支或工作树"]');
		expect(trigger?.textContent).toContain("main · 新工作树");
		expect(container.querySelector(".composer .empty-selectors")).toBeNull();
		act(() => trigger?.click());

		const pop = container.querySelector<HTMLElement>(".chip-pop.is-worktree");
		expect(pop).not.toBeNull();
		expect(pop?.querySelector(".chip-pop-head")?.textContent).not.toContain("未提交");
		expect(pop?.querySelector(".chip-pop-dirty")).toBeNull();
		const branchRows = pop?.querySelectorAll(".chip-pop-list:not(.is-worktree-list) .ui-menu-item") ?? [];
		expect(branchRows[0]?.getAttribute("data-selected")).toBe("true");
		expect(branchRows[0]?.querySelector('svg[data-icon="check"]')).toBeNull();
		expect(pop?.textContent).toContain("2 条会话");
		expect(pop?.textContent).not.toContain("facet-1 · main");

		// 切换到本地已有分支 feat/acp（处于 new-worktree 模式时更新基准分支）
		const featBtn = [...(pop?.querySelectorAll<HTMLButtonElement>(".ui-menu-item") ?? [])].find((btn) =>
			btn.textContent?.includes("feat/acp"),
		);
		await act(async () => {
			featBtn?.click();
			await Promise.resolve();
		});
		expect(onChangeWorktreeIntent).toHaveBeenCalledWith({ kind: "new-worktree", baseRef: "feat/acp" });

		// 点击发送按钮，onSend 返回 false 时保留草稿（在受控/非受控模式下都不触发清空）
		const onDraftChange = vi.fn();
		act(() => {
			root.render(
				<NewSessionView
					hostName="Local"
					cwd="/work/facet"
					directories={["/work/facet"]}
					agents={AGENTS}
					selectedAgentId="pi"
					onSelectCwd={() => {}}
					onSelectAgent={() => {}}
					canCreate={true}
					value="保留这条草稿"
					onDraftChange={onDraftChange}
					onSend={onSend}
					onPickFolder={() => {}}
				/>,
			);
		});
		const sendBtn = container.querySelector<HTMLButtonElement>('button[aria-label="发送"]');
		await act(async () => {
			sendBtn?.click();
			await Promise.resolve();
		});
		expect(onSend).toHaveBeenCalledWith("保留这条草稿", []);
		expect(onDraftChange).not.toHaveBeenCalled();
	});

	it("本地切换分支前检查工作区是否干净，不干净时弹出二次确认", async () => {
		const cleanBranches = {
			isRepo: true,
			currentBranch: "main",
			detached: false,
			isDirty: false,
			dirtyCount: 0,
			branches: [
				{ name: "main", current: true },
				{ name: "feat/acp", current: false },
			],
		};
		const dirtyBranches = {
			...cleanBranches,
			isDirty: true,
			dirtyCount: 3,
		};
		const onCheckoutBranch = vi
			.fn()
			.mockResolvedValueOnce(undefined)
			.mockRejectedValueOnce(new Error("local changes would be overwritten"))
			.mockResolvedValueOnce(undefined);
		const onRefreshBranches = vi.fn().mockResolvedValueOnce(cleanBranches).mockResolvedValue(dirtyBranches);
		const onChangeWorktreeIntent = vi.fn();

		act(() => {
			root.render(
				<I18nProvider language="zh-CN">
					<NewSessionView
						hostName="Local"
						cwd="/work/facet"
						directories={["/work/facet"]}
						agents={AGENTS}
						selectedAgentId="pi"
						onSelectCwd={() => {}}
						onSelectAgent={() => {}}
						canCreate={true}
						onSend={() => {}}
						onPickFolder={() => {}}
						gitBranches={cleanBranches}
						worktreeIntent={{ kind: "local" }}
						onCheckoutBranch={onCheckoutBranch}
						onRefreshBranches={onRefreshBranches}
						onChangeWorktreeIntent={onChangeWorktreeIntent}
					/>
				</I18nProvider>,
			);
		});

		const openBranchMenu = (): HTMLElement | null => {
			const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="选择分支或工作树"]');
			act(() => trigger?.click());
			return container.querySelector<HTMLElement>(".chip-pop.is-worktree");
		};
		const clickFeatBranch = async (pop: HTMLElement | null): Promise<void> => {
			const featBtn = [...(pop?.querySelectorAll<HTMLButtonElement>(".ui-menu-item") ?? [])].find((btn) =>
				btn.textContent?.includes("feat/acp"),
			);
			await act(async () => {
				featBtn?.click();
				await Promise.resolve();
			});
		};

		// 1) 干净工作区：直接切换，不弹确认框
		await clickFeatBranch(openBranchMenu());
		expect(onCheckoutBranch).toHaveBeenCalledTimes(1);
		expect(onCheckoutBranch).toHaveBeenCalledWith("feat/acp");
		expect(document.body.querySelector("dialog.dialog")).toBeNull();

		// 2) 脏工作区：弹出二次确认，点取消不执行 checkout
		await clickFeatBranch(openBranchMenu());
		expect(onCheckoutBranch).toHaveBeenCalledTimes(1);
		const dialog = document.body.querySelector<HTMLDialogElement>("dialog.dialog");
		expect(dialog).not.toBeNull();
		expect(dialog?.querySelector(".dialog-close")).toBeNull();
		expect(dialog?.textContent).toContain("3 个未提交改动");
		expect(dialog?.textContent).toContain("feat/acp");

		const actionButtons = [...(dialog?.querySelectorAll<HTMLButtonElement>(".dialog-actions button") ?? [])];
		expect(actionButtons.map((btn) => btn.textContent?.trim())).toEqual(["取消", "继续切换"]);
		expect(actionButtons[0]?.getAttribute("data-variant")).toBe("ghost");
		expect(actionButtons[1]?.getAttribute("data-variant")).toBe("secondary");
		expect(document.activeElement).toBe(actionButtons[0]);

		const cancelBtn = actionButtons[0];
		act(() => cancelBtn?.click());
		expect(document.body.querySelector("dialog.dialog")).toBeNull();
		expect(onCheckoutBranch).toHaveBeenCalledTimes(1);

		// 3) 再次点击分支确认切换：失败时在弹窗内保留错误，重试成功后关闭弹窗
		await clickFeatBranch(openBranchMenu());
		const confirmBtn = (): HTMLButtonElement | undefined =>
			[...(document.body.querySelectorAll<HTMLButtonElement>("dialog.dialog button") ?? [])].find(
				(btn) => btn.textContent?.trim() === "继续切换",
			);
		await act(async () => {
			confirmBtn()?.click();
			await Promise.resolve();
		});
		expect(onCheckoutBranch).toHaveBeenCalledTimes(2);
		expect(document.body.querySelector("dialog.dialog .dialog-error")?.textContent).toBe(
			"local changes would be overwritten",
		);

		await act(async () => {
			confirmBtn()?.click();
			await Promise.resolve();
		});
		expect(onCheckoutBranch).toHaveBeenCalledTimes(3);
		expect(document.body.querySelector("dialog.dialog")).toBeNull();
		expect(onChangeWorktreeIntent).toHaveBeenCalledWith({ kind: "local" });
	});

	it("移除 worktree 走统一 ConfirmDialog，脏树错误时自动升级为强制移除", async () => {
		let calls = 0;
		const onRemoveWorktree = vi.fn(async (_path: string, _options?: { force?: boolean }) => {
			calls += 1;
			if (calls === 1) {
				throw Object.assign(new Error("dirty worktree"), { code: "worktree_dirty" });
			}
		});

		act(() => {
			root.render(
				<NewSessionView
					hostName="Local"
					cwd="/work/facet"
					directories={["/work/facet"]}
					agents={AGENTS}
					selectedAgentId="pi"
					onSelectCwd={() => {}}
					onSelectAgent={() => {}}
					canCreate={true}
					value=""
					onSend={async () => true}
					onPickFolder={() => {}}
					gitBranches={{
						isRepo: true,
						currentBranch: "main",
						detached: false,
						isDirty: false,
						dirtyCount: 0,
						branches: [{ name: "main", current: true }],
					}}
					worktrees={[
						{
							id: "wt1",
							path: "/wt/facet-1",
							branch: "feat/demo",
							baseRef: "main",
							managed: true,
							runningCount: 0,
							sessionCount: 0,
						},
					]}
					worktreeIntent={{ kind: "local" }}
					onChangeWorktreeIntent={() => {}}
					onRemoveWorktree={onRemoveWorktree}
				/>,
			);
		});

		act(() => container.querySelector<HTMLButtonElement>('button[aria-label="选择分支或工作树"]')?.click());
		act(() => container.querySelector<HTMLButtonElement>('button[aria-label="移除工作树"]')?.click());
		expect(container.querySelector(".chip-pop.is-worktree")).toBeNull();

		const dialog = document.body.querySelector<HTMLDialogElement>("dialog.dialog.is-confirm");
		expect(dialog).not.toBeNull();
		expect(dialog?.textContent).toContain("移除工作树？");
		const confirmBtn = () =>
			document.body.querySelector<HTMLButtonElement>(
				'dialog.dialog.is-confirm button[data-variant="danger"]',
			);

		await act(async () => {
			confirmBtn()?.click();
			await Promise.resolve();
		});
		expect(onRemoveWorktree).toHaveBeenNthCalledWith(1, "/wt/facet-1", undefined);
		expect(document.body.querySelector("dialog.dialog.is-confirm")?.textContent).toContain(
			"强制移除工作树？",
		);

		await act(async () => {
			confirmBtn()?.click();
			await Promise.resolve();
		});
		expect(onRemoveWorktree).toHaveBeenNthCalledWith(2, "/wt/facet-1", { force: true });
		expect(document.body.querySelector("dialog.dialog.is-confirm")).toBeNull();
	});
});
