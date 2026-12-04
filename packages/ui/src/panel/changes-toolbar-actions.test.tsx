// @vitest-environment jsdom
/**
 * 变更页顶栏交互与 Commit 弹窗的组件单测。
 */
import type { GitDiffScope, GitStatus } from "@facet/protocol";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { CommitDialog } from "./CommitDialog.tsx";
import { ChangesDocument } from "./changes-document.tsx";
import { resolveGitToolbarState } from "./changes-git-controls.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;

beforeEach(() => {
	class MockIntersectionObserver implements IntersectionObserver {
		readonly root = null;
		readonly rootMargin = "0px";
		readonly thresholds: readonly number[] = [];
		disconnect(): void {}
		observe(): void {}
		takeRecords(): IntersectionObserverEntry[] {
			return [];
		}
		unobserve(): void {}
	}
	vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
});

afterEach(() => {
	act(() => root?.unmount());
	root = undefined;
	document.body.innerHTML = "";
	vi.unstubAllGlobals();
});

const STATUS: GitStatus = {
	isRepo: true,
	scope: "uncommitted",
	branch: "feat/review",
	upstream: { name: "origin/feat/review", ahead: 1, behind: 0 },
	originBase: { branch: "main", ref: "origin/main" },
	hasHead: true,
	hasUncommitted: true,
	uncommittedSummary: { files: 2, stagedFiles: 1, added: 37, removed: 0 },
	files: [
		{ path: "a.ts", status: "modified", staged: true, added: 30, removed: 0, binary: false },
		{ path: "b.ts", status: "untracked", staged: false, added: 7, removed: 0, binary: false },
	],
};

describe("ChangesDocument 顶栏与 Git 操作", () => {
	it("左侧可切换 Uncommitted 与 Branch main，右侧支持 Push 与下拉 Commit / Amend", () => {
		const host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);

		const onScopeChange = vi.fn<(scope: GitDiffScope) => void>();
		const onPush = vi.fn();
		const onAmend = vi.fn();
		const onOpenCommit = vi.fn();

		act(() => {
			root?.render(
				<I18nProvider language="zh-CN">
					<ChangesDocument
						status={STATUS}
						error={undefined}
						loadDiff={() => Promise.resolve({ patch: "", truncated: false, binary: false })}
						onRefresh={() => {}}
						gitControls={{
							scope: "uncommitted",
							onScopeChange,
							canWrite: true,
							busyAction: null,
							onPush,
							onAmend,
							onOpenCommit,
						}}
					/>
				</I18nProvider>,
			);
		});

		// 左侧差异范围下拉菜单及紧邻其右侧的变更总量
		const scopeBtn = host.querySelector<HTMLButtonElement>('button[aria-label="差异范围"]');
		expect(scopeBtn?.textContent).toContain("未提交");
		expect(scopeBtn?.nextElementSibling?.textContent).toBe("+37−0");
		act(() => scopeBtn?.click());

		const scopeItems = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
		expect(scopeItems).toHaveLength(2);
		expect(scopeItems[1]?.textContent).toContain("分支 main");
		expect(scopeItems[1]?.textContent).toContain("origin/main");
		act(() => scopeItems[1]?.click());
		expect(onScopeChange).toHaveBeenCalledWith("branch");

		// Push 与更多操作可用时，分裂按钮左右两侧同为主色强调态
		const pushBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
			(btn) => btn.textContent === "推送",
		);
		expect(pushBtn).toBeTruthy();
		expect(pushBtn?.dataset.variant).toBe("primary");
		const moreBtn = host.querySelector<HTMLButtonElement>('button[aria-label="更多 Git 操作"]');
		expect(moreBtn?.dataset.variant).toBe("primary");
		act(() => pushBtn?.click());
		expect(onPush).toHaveBeenCalledTimes(1);

		// 右侧下拉打开 Commit 与 Amend（Amend 直接执行不弹窗，Commit 打开弹窗）
		act(() => moreBtn?.click());
		const menuItems = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
		expect(menuItems.map((item) => item.textContent)).toEqual(["提交", "修补提交"]);

		act(() => menuItems[0]?.click());
		expect(onOpenCommit).toHaveBeenCalledTimes(1);

		act(() => moreBtn?.click());
		const amendItem = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')][1];
		act(() => amendItem?.click());
		expect(onAmend).toHaveBeenCalledTimes(1);
	});

	it("Push 不可用但菜单可打开时，分裂按钮同步切为非强调色", () => {
		const host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);

		const upToDate: GitStatus = {
			...STATUS,
			upstream: { name: "origin/feat/review", ahead: 0, behind: 0 },
		};

		act(() => {
			root?.render(
				<I18nProvider language="zh-CN">
					<ChangesDocument
						status={upToDate}
						error={undefined}
						loadDiff={() => Promise.resolve({ patch: "", truncated: false, binary: false })}
						onRefresh={() => {}}
						gitControls={{
							scope: "uncommitted",
							onScopeChange: () => {},
							canWrite: true,
							busyAction: null,
							onPush: () => {},
							onAmend: () => {},
							onOpenCommit: () => {},
						}}
					/>
				</I18nProvider>,
			);
		});

		const pushBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
			(btn) => btn.textContent === "推送",
		);
		const moreBtn = host.querySelector<HTMLButtonElement>('button[aria-label="更多 Git 操作"]');
		expect(pushBtn?.disabled).toBe(true);
		expect(moreBtn?.disabled).toBe(false);
		expect(moreBtn?.dataset.variant).not.toBe("primary");
		expect(moreBtn?.parentElement?.getAttribute("data-primary")).toBe("false");
	});
});

describe("CommitDialog", () => {
	it("open 为 false 挂载时不渲染模态层，避免切换或打开侧栏时闪烁退场弹窗", () => {
		const host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);

		const toolbar = resolveGitToolbarState(STATUS, { canWrite: true, busyAction: null });
		act(() => {
			root?.render(
				<I18nProvider language="zh-CN">
					<CommitDialog
						open={false}
						summary={toolbar.commitSummary}
						busy={false}
						error={undefined}
						onClose={() => {}}
						onSubmit={() => {}}
					/>
				</I18nProvider>,
			);
		});

		expect(document.body.querySelector(".modal-layer")).toBeNull();
		expect(document.body.querySelector("dialog")).toBeNull();
	});

	it("展示分支与变更统计，填写说明后提交，且可切换包含未暂存变更", () => {
		const host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);

		const toolbar = resolveGitToolbarState(STATUS, { canWrite: true, busyAction: null });
		const onSubmit = vi.fn();

		act(() => {
			root?.render(
				<I18nProvider language="zh-CN">
					<CommitDialog
						open
						summary={toolbar.commitSummary}
						busy={false}
						error={undefined}
						onClose={() => {}}
						onSubmit={onSubmit}
					/>
				</I18nProvider>,
			);
		});

		const dialog = document.body.querySelector("dialog");
		expect(dialog?.textContent).toContain("提交 2 个文件变更到");
		expect(dialog?.textContent).toContain("feat/review");
		expect(dialog?.textContent).toContain("+37");

		const checkbox = dialog?.querySelector<HTMLInputElement>('input[type="checkbox"]');
		expect(checkbox?.checked).toBe(true);
		act(() => checkbox?.click());
		expect(checkbox?.checked).toBe(false);
		expect(dialog?.textContent).toContain("提交 1 个文件变更到");

		const textarea = dialog?.querySelector("textarea");
		expect(textarea).toBeTruthy();
		act(() => {
			if (textarea !== null && textarea !== undefined) {
				const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
				setter?.call(textarea, "feat: add review bar");
				textarea.dispatchEvent(new Event("input", { bubbles: true }));
			}
		});

		const submitBtn = dialog?.querySelector<HTMLButtonElement>('button[type="submit"]');
		expect(submitBtn?.disabled).toBe(false);
		act(() => {
			submitBtn?.closest("form")?.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
		});
		expect(onSubmit).toHaveBeenCalledWith({
			message: "feat: add review bar",
			includeUnstaged: false,
		});
	});
});
