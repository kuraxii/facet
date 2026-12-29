import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BackendIcon } from "./AgentsIcon.tsx";

describe("BackendIcon 插件图标分发", () => {
	it("内置 Pi 渲染官方彩色矢量图标", () => {
		const html = renderToStaticMarkup(<BackendIcon agentId="pi" />);
		expect(html).toContain("#F09082");
		expect(html).toContain("#4D9ABF");
	});

	it("外部 ACP 后端渲染安全图片 data URL 图标", () => {
		const icon = "data:image/png;base64,iVBORw0KGgo=";
		const html = renderToStaticMarkup(<BackendIcon agentId="custom-acp" icon={icon} />);
		expect(html).toContain(`href="${icon}"`);
	});

	it("外部 ACP 后端渲染已识别的线性图标 slug", () => {
		const html = renderToStaticMarkup(<BackendIcon agentId="custom-acp" icon="sparkles" />);
		expect(html).toContain('data-icon="sparkles"');
	});

	it("缺失、未知 slug 或不安全图标统一回退通用 Bot 图标", () => {
		expect(renderToStaticMarkup(<BackendIcon agentId="custom-acp" />)).toContain('data-icon="bot"');
		expect(renderToStaticMarkup(<BackendIcon agentId="custom-acp" icon="nonexistent-icon" />)).toContain(
			'data-icon="bot"',
		);
		expect(renderToStaticMarkup(<BackendIcon agentId="custom-acp" icon="javascript:alert(1)" />)).toContain(
			'data-icon="bot"',
		);
	});
});
