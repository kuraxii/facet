import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ArchivedSection } from "./settings-archived-section.tsx";

/** 渲染一个归档分区，只给用例关心的那几项。 */
function render(props: {
	sessions?: Parameters<typeof ArchivedSection>[0]["sessions"];
	isLoading?: boolean;
	error?: string;
	retentionDays?: number;
}): string {
	return renderToStaticMarkup(
		createElement(ArchivedSection, {
			sessions: props.sessions ?? [],
			isLoading: props.isLoading ?? false,
			error: props.error,
			retentionDays: props.retentionDays,
			onRetentionDaysChange: props.retentionDays === undefined ? undefined : () => {},
			onRefresh: () => {},
			onRestore: async () => {},
			onDelete: async () => {},
		}),
	);
}

describe("设置里的归档分区", () => {
	it("没有归档时只有一句空态", () => {
		const html = render({});
		expect(html).toContain("没有归档的会话");
		expect(html).not.toContain("恢复");
	});

	it("一条归档会话显示标题、目录末段与恢复按钮", () => {
		const html = render({
			sessions: [{ path: "/work/facet/s1.jsonl", title: "压测脚本", cwd: "/work/facet" }],
		});
		expect(html).toContain("压测脚本");
		expect(html).toContain("facet");
		expect(html).toContain("恢复");
		// 全路径不直接铺在行上，末段就够区分
		expect(html).not.toContain("/work/facet/s1.jsonl");
	});

	it("读取失败时给出原话与重试，且保留天数设置照旧可见", () => {
		const html = render({ error: "连接已断开", retentionDays: 7 });
		expect(html).toContain("连接已断开");
		expect(html).toContain("重试");
		expect(html).toContain('value="7"');
	});

	it("第一次加载时不抢着说空，也不写状态文字", () => {
		const html = render({ isLoading: true });
		expect(html).not.toContain("没有归档的会话");
		expect(html).toBe("");
	});
});
