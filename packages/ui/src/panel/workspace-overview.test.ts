import type { GitStatus } from "@facet/protocol";
import { describe, expect, it } from "vitest";
import { deriveReviewOverviewStats, hasReviewDiffStats, orderOverviewItems } from "./workspace-overview.ts";
import type { WorkspaceTabItem } from "./workspace-tab-bar.tsx";

describe("deriveReviewOverviewStats", () => {
	it("无状态或非 Git 仓库按各自语义返回", () => {
		expect(deriveReviewOverviewStats(undefined)).toBeUndefined();
		const notRepo: GitStatus = { isRepo: false, files: [] };
		expect(deriveReviewOverviewStats(notRepo)).toEqual({
			isRepo: false,
			files: 0,
			added: 0,
			removed: 0,
		});
	});

	it("汇总全部变更文件的新增与删除行数", () => {
		const status: GitStatus = {
			isRepo: true,
			files: [
				{ path: "a.ts", status: "modified", added: 120, removed: 40, binary: false },
				{ path: "b.ts", status: "added", added: 80, removed: 0, binary: false },
				{ path: "c.ts", status: "deleted", added: 0, removed: 100, binary: false },
			],
		};
		expect(deriveReviewOverviewStats(status)).toEqual({
			isRepo: true,
			files: 3,
			added: 200,
			removed: 140,
		});
	});
});

describe("hasReviewDiffStats", () => {
	it("干净工作区或非仓库不展示增删计数", () => {
		expect(hasReviewDiffStats(undefined)).toBe(false);
		expect(hasReviewDiffStats({ isRepo: false, files: 2, added: 5, removed: 1 })).toBe(false);
		expect(hasReviewDiffStats({ isRepo: true, files: 0, added: 0, removed: 0 })).toBe(false);
	});

	it("有文件变更或增删行数时展示计数", () => {
		expect(hasReviewDiffStats({ isRepo: true, files: 1, added: 0, removed: 0 })).toBe(true);
		expect(hasReviewDiffStats({ isRepo: true, files: 2, added: 200, removed: 140 })).toBe(true);
	});
});

describe("orderOverviewItems", () => {
	it("将 Review 排在第一位，其余工具保持原顺序", () => {
		const items: WorkspaceTabItem[] = [
			{ id: "files", label: "Files", icon: null },
			{ id: "changes", label: "Review", icon: null },
			{ id: "git-graph", label: "Git graph", icon: null },
			{ id: "terminal", label: "Terminal", icon: null },
		];
		expect(orderOverviewItems(items).map((item) => item.id)).toEqual([
			"changes",
			"files",
			"git-graph",
			"terminal",
		]);
	});
});
