import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { InboxCard } from "./InboxCard.tsx";
import type { SidebarTaskCard } from "./inbox-model.ts";
import { SessionHoverCard } from "./SessionHoverCard.tsx";

function makeCard(overrides: Partial<SidebarTaskCard>): SidebarTaskCard {
	return {
		key: "local::/a.jsonl",
		endpoint: "local",
		file: "/a.jsonl",
		hostLabel: "This computer",
		isLocal: true,
		hostOnline: true,
		projectName: "facet",
		projectMonogram: "FA",
		cwd: "/work/facet",
		title: "测试任务",
		agentId: "pi",
		attention: "idle",
		bucket: "done",
		isPinned: false,
		updatedAt: 1_700_000_000_000,
		timeText: "2m",
		...overrides,
	};
}

function renderCard(overrides: Partial<SidebarTaskCard>, showHostRow = false): string {
	return renderToStaticMarkup(
		<I18nProvider language="zh-CN">
			<InboxCard
				card={makeCard(overrides)}
				isActive={false}
				showHostRow={showHostRow}
				onSelect={() => undefined}
				onSettle={() => undefined}
				onContextMenu={() => undefined}
			/>
		</I18nProvider>,
	);
}

describe("InboxCard 单双行与操作切换", () => {
	it("有活跃状态时仅显示原版状态标记，不渲染时间与收起按钮", () => {
		for (const bucket of ["running", "needs_input", "attention", "failed"] as const) {
			const html = renderCard({ bucket });
			expect(html).toContain(`status-mark is-${bucket}`);
			expect(html).not.toContain("inbox-time");
			expect(html).not.toContain("inbox-settle-btn");
		}
	});

	it("done 状态不渲染状态标记，显示时间并保留悬停收起按钮，不渲染更多按钮", () => {
		const html = renderCard({ bucket: "done" });
		expect(html).not.toContain("status-mark");
		expect(html).toContain("inbox-time");
		expect(html).toContain("inbox-settle-btn");
		expect(html).not.toContain("inbox-more-btn");
	});

	it("默认单行不渲染 Host 行，开启 showHostRow 后渲染双行 Host 名称", () => {
		const single = renderCard({ hostLabel: "This computer" }, false);
		expect(single).not.toContain("inbox-card-host");
		expect(single).not.toContain("is-two-line");

		const twoLine = renderCard({ hostLabel: "dev-server" }, true);
		expect(twoLine).toContain("inbox-card-host");
		expect(twoLine).toContain("is-two-line");
		expect(twoLine).toContain("dev-server");
	});
});

describe("SessionHoverCard 悬停详情卡片", () => {
	it("展示两段式结构：标题与项目 / 代理在上段，主机与时间在底栏，不显示路径", () => {
		const withProject = renderToStaticMarkup(
			<I18nProvider language="zh-CN">
				<SessionHoverCard
					card={makeCard({
						title: "完整会话标题测试",
						projectName: "facet",
						cwd: "/work/facet",
						hostLabel: "This computer",
					})}
				/>
			</I18nProvider>,
		);
		const [mainHtml = "", footHtml = ""] = withProject.split('<div class="inbox-hover-foot">');
		expect(mainHtml).toContain("inbox-hover-main");
		expect(mainHtml).toContain("完整会话标题测试");
		expect(mainHtml).toContain("facet");
		expect(mainHtml).toContain("pi");
		expect(mainHtml.indexOf("facet")).toBeLessThan(mainHtml.indexOf("pi"));
		expect(withProject).not.toContain("inbox-hover-cwd");
		expect(withProject).not.toContain("/work/facet");
		expect(footHtml).toContain("This computer");
		expect(footHtml).not.toContain("pi");
		expect(footHtml).toContain("inbox-hover-time");
		expect(withProject).not.toContain("更新于");

		const noProject = renderToStaticMarkup(
			<I18nProvider language="zh-CN">
				<SessionHoverCard card={makeCard({ projectName: "", cwd: "", updatedAt: 0 })} />
			</I18nProvider>,
		);
		expect(noProject).toContain("inbox-hover-project is-empty");
		expect(noProject).toContain("无项目");
		expect(noProject).not.toContain("inbox-hover-cwd");
		expect(noProject).not.toContain("inbox-hover-time");
	});
});
