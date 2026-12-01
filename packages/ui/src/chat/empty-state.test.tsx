import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EmptyState } from "./EmptyState.tsx";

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

describe("空状态页", () => {
	it("未选择目录时显示默认欢迎语与未选择目录", () => {
		const html = render(undefined, true);
		expect(html).toContain("嘿，我们接下来做什么?");
		expect(html).toContain("未选择目录");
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
});
