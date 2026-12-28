import { describe, expect, it } from "vitest";
import {
	baseName,
	compactRelativeTime,
	isScratchCwd,
	recentSessionCwds,
	samePath,
	sessionTitle,
	shortTime,
} from "./sidebar-model.ts";

const NOW = new Date(2024, 10, 6, 15, 0, 0).getTime();

describe("路径与标题", () => {
	it("取路径末段", () => {
		expect(baseName("/work/facet")).toBe("facet");
		expect(baseName("/work/facet/")).toBe("facet");
		expect(baseName("D:\\User\\Desktop\\ZTools")).toBe("ZTools");
		expect(baseName("D:\\User\\Desktop\\ZTools\\")).toBe("ZTools");
		expect(baseName("facet")).toBe("facet");
	});

	it("末尾斜杠不影响目录比较", () => {
		expect(samePath("/work/facet/", "/work/facet")).toBe(true);
		expect(samePath("D:\\User\\Desktop\\facet\\", "D:\\User\\Desktop\\facet")).toBe(true);
		expect(samePath("/work/facet", "/work/linx-icp")).toBe(false);
	});

	it("识别无项目 scratch 目录及历史日期子目录", () => {
		expect(isScratchCwd("C:\\Users\\demo\\.facet\\scratch")).toBe(true);
		expect(isScratchCwd("/home/demo/.facet-dev/scratch")).toBe(true);
		expect(isScratchCwd("/home/demo/.facet/scratch/20261129-abcd1234")).toBe(true);
		expect(isScratchCwd("/work/scratch")).toBe(false);
		expect(isScratchCwd("/work/facet")).toBe(false);
	});

	it("标题回退顺序为会话名、首条消息、占位名", () => {
		expect(sessionTitle("  压测脚本调整 ", "首条消息")).toBe("压测脚本调整");
		expect(sessionTitle(undefined, "  修一下限流策略  ")).toBe("修一下限流策略");
		expect(sessionTitle(undefined, "   ")).toBe("Untitled session");
	});

	it("首条消息生成的标题放宽到 50 字并去掉末尾标点", () => {
		const long = `${"长".repeat(49)}、后`;
		expect(sessionTitle(undefined, long)).toBe("长".repeat(49));
		expect(sessionTitle(undefined, "短标题、")).toBe("短标题");
	});
});

describe("相对时间", () => {
	it("按距离分档", () => {
		expect(shortTime(NOW - 30_000, NOW, undefined, "zh-CN")).toBe("刚刚");
		expect(shortTime(NOW - 8 * 60_000, NOW, undefined, "zh-CN")).toBe("8 分钟");
		expect(shortTime(NOW - 3 * 3_600_000, NOW, undefined, "zh-CN")).toBe("3 小时");
		expect(shortTime(NOW - 30 * 3_600_000, NOW, undefined, "zh-CN")).toBe("昨天");
		expect(shortTime(NOW - 2 * 86_400_000, NOW, undefined, "zh-CN")).toBe("周一");
		expect(shortTime(new Date(2024, 9, 3).getTime(), NOW, undefined, "zh-CN")).toBe("10月3日");
	});

	it("昨天分组显示具体时刻，更早分组保留星期与日期", () => {
		expect(shortTime(NOW - 30 * 3_600_000, NOW, "yesterday", "zh-CN")).toBe("09:00");
		expect(shortTime(NOW - 2 * 86_400_000, NOW, "earlier", "zh-CN")).toBe("周一");
		expect(shortTime(new Date(2024, 9, 3).getTime(), NOW, "earlier", "zh-CN")).toBe("10月3日");
	});

	it("compactRelativeTime 输出极简相对时间并正确处理边界", () => {
		expect(compactRelativeTime(NOW + 5_000, NOW)).toBe("now");
		expect(compactRelativeTime(NOW, NOW)).toBe("now");
		expect(compactRelativeTime(NOW - 59_999, NOW)).toBe("now");
		expect(compactRelativeTime(NOW - 60_000, NOW)).toBe("1m");
		expect(compactRelativeTime(NOW - 59 * 60_000, NOW)).toBe("59m");
		expect(compactRelativeTime(NOW - 3_600_000, NOW)).toBe("1h");
		expect(compactRelativeTime(NOW - 23 * 3_600_000, NOW)).toBe("23h");
		expect(compactRelativeTime(NOW - 86_400_000, NOW)).toBe("1d");
		expect(compactRelativeTime(NOW - 3 * 86_400_000, NOW)).toBe("3d");
		expect(compactRelativeTime(NOW - 26 * 86_400_000, NOW)).toBe("26d");
		expect(compactRelativeTime(NOW - 29 * 86_400_000, NOW)).toBe("29d");
		expect(compactRelativeTime(NOW - 30 * 86_400_000, NOW)).toBe("1mo");
		expect(compactRelativeTime(NOW - 90 * 86_400_000, NOW)).toBe("3mo");
		expect(compactRelativeTime(NOW - 364 * 86_400_000, NOW)).toBe("11mo");
		expect(compactRelativeTime(NOW - 365 * 86_400_000, NOW)).toBe("1y");
		expect(compactRelativeTime(NOW - 800 * 86_400_000, NOW)).toBe("2y");
		expect(compactRelativeTime(Number.NaN, NOW)).toBe("now");
	});
});

describe("打开过的目录", () => {
	const session = (cwd: string, modified: number) => ({ cwd, modified });

	it("同一目录只留一条，取最近活动时间", () => {
		const cwds = recentSessionCwds([session("/work/a", 10), session("/work/b", 30), session("/work/a/", 50)]);
		expect(cwds).toEqual(["/work/a", "/work/b"]);
	});

	it("按最近活动倒序", () => {
		const cwds = recentSessionCwds([session("/work/b", 10), session("/work/a", 30)]);
		expect(cwds).toEqual(["/work/a", "/work/b"]);
	});

	it("scratch 目录与空目录不算", () => {
		const cwds = recentSessionCwds([
			session("C:\\Users\\demo\\.facet\\scratch", 99),
			session("", 99),
			session("/work/a", 1),
		]);
		expect(cwds).toEqual(["/work/a"]);
	});

	it("worktree 会话优先归并回所属主项目目录", () => {
		const cwds = recentSessionCwds([
			{ cwd: "/wt/repo/main", projectPath: "/repo/a", modified: 50 },
			{ cwd: "/repo/b", modified: 20 },
		]);
		expect(cwds).toEqual(["/repo/a", "/repo/b"]);
	});
});
