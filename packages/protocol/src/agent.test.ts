import { describe, expect, it } from "vitest";
import {
	isAcpLocator,
	isAgentImageDataUrl,
	isValidAgentIcon,
	MAX_AGENT_ICON_LENGTH,
	makeAcpLocator,
	parseAcpLocator,
} from "./agent.ts";

describe("ACP 会话定位符工具", () => {
	it("编码与解码保持后端标识和外部会话标识无损", () => {
		const locator = makeAcpLocator("sample-agent", "sess/123:abc");
		expect(locator.startsWith("acp://")).toBe(true);
		expect(isAcpLocator(locator)).toBe(true);
		expect(parseAcpLocator(locator)).toEqual({
			agentId: "sample-agent",
			externalSessionId: "sess/123:abc",
		});
	});

	it("普通文件路径与非法定位符返回 undefined", () => {
		expect(isAcpLocator("/tmp/s1.jsonl")).toBe(false);
		expect(parseAcpLocator("acp://")).toBeUndefined();
		expect(parseAcpLocator("acp://sample-agent/")).toBeUndefined();
		expect(parseAcpLocator("acp:///session")).toBeUndefined();
		expect(parseAcpLocator("acp://%E0%A4%A/session")).toBeUndefined();
	});
});

describe("代理图标校验工具", () => {
	it("接受合法的内置图标 slug、位图 data URL 与安全 SVG data URL", () => {
		const png = "data:image/png;base64,iVBORw0KGgo=";
		const svgB64 = `data:image/svg+xml;base64,${btoa('<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/></svg>')}`;
		const svgPlain = "data:image/svg+xml,%3Csvg%20viewBox%3D%220%200%2024%2024%22%3E%3C/svg%3E";

		expect(isValidAgentIcon("sparkles")).toBe(true);
		expect(isValidAgentIcon("message-square")).toBe(true);
		expect(isValidAgentIcon(png)).toBe(true);
		expect(isValidAgentIcon(svgB64)).toBe(true);
		expect(isValidAgentIcon(svgPlain)).toBe(true);

		expect(isAgentImageDataUrl(png)).toBe(true);
		expect(isAgentImageDataUrl(svgB64)).toBe(true);
		expect(isAgentImageDataUrl("sparkles")).toBe(false);
		expect(isAgentImageDataUrl(undefined)).toBe(false);
	});

	it("拒绝空字符串、危险协议、含脚本或事件属性的 SVG 与超长字符串", () => {
		const badScriptSvg = `data:image/svg+xml;base64,${btoa("<svg><script>alert(1)</script></svg>")}`;
		const badEventSvg = `data:image/svg+xml;base64,${btoa('<svg onload="alert(1)"></svg>')}`;
		const badForeignSvg = `data:image/svg+xml;base64,${btoa("<svg><foreignObject></foreignObject></svg>")}`;
		const oversized = `data:image/png;base64,${"A".repeat(MAX_AGENT_ICON_LENGTH)}`;

		expect(isValidAgentIcon("")).toBe(false);
		expect(isValidAgentIcon("   ")).toBe(false);
		expect(isValidAgentIcon("javascript:alert(1)")).toBe(false);
		expect(isValidAgentIcon("https://evil.example/icon.png")).toBe(false);
		expect(isValidAgentIcon("INVALID_UPPERCASE")).toBe(false);
		expect(isValidAgentIcon(badScriptSvg)).toBe(false);
		expect(isValidAgentIcon(badEventSvg)).toBe(false);
		expect(isValidAgentIcon(badForeignSvg)).toBe(false);
		expect(isValidAgentIcon(oversized)).toBe(false);
		expect(isAgentImageDataUrl(badScriptSvg)).toBe(false);
	});
});
