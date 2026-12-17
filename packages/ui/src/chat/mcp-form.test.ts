import { describe, expect, it } from "vitest";
import {
	buildMcpConfigFromDraft,
	draftFromMcpRecord,
	formatArgsText,
	parseArgsText,
	parseToolExposureLines,
} from "./mcp-form.ts";

describe("mcp-form 纯逻辑转换", () => {
	it("支持命令行参数与单引号/双引号往返解析", () => {
		const args = parseArgsText('-y @acme/mcp-server "/Users/a b/work"');
		expect(args).toEqual(["-y", "@acme/mcp-server", "/Users/a b/work"]);
		expect(formatArgsText(args)).toBe('-y @acme/mcp-server "/Users/a b/work"');
	});

	it("校验并构建 stdio 与 http 配置，且保留原 oauth 其余字段", () => {
		const badName = buildMcpConfigFromDraft({ ...draftFromMcpRecord(), name: "bad name", command: "npx" });
		expect(badName).toEqual({ ok: false, errorKey: "settings.mcpPage.errNameRequired" });

		const stdio = buildMcpConfigFromDraft({
			...draftFromMcpRecord(),
			name: "fs",
			command: "npx",
			argsText: "-y fs-mcp .",
			envText: "FOO=bar\nTOKEN=abc=123",
			exposure: "direct",
			toolExposureText: "write_file=hidden",
		});
		expect(stdio).toEqual({
			ok: true,
			name: "fs",
			config: {
				type: "stdio",
				enabled: true,
				exposure: "direct",
				command: "npx",
				args: ["-y", "fs-mcp", "."],
				env: { FOO: "bar", TOKEN: "abc=123" },
				toolExposure: { write_file: "hidden" },
			},
		});

		const http = buildMcpConfigFromDraft(
			{
				...draftFromMcpRecord(),
				name: "sentry",
				transport: "http",
				url: "https://mcp.sentry.dev/mcp",
				oauthClientId: "cid-1",
			},
			{
				name: "sentry",
				scope: "global",
				isOverride: false,
				source: "/tmp/mcp.json",
				hasOAuthTokens: true,
				config: {
					url: "https://mcp.sentry.dev/mcp",
					oauth: { callbackPort: 8765, clientRegistration: "dcr" },
				},
			},
		);
		expect(http.ok).toBe(true);
		if (http.ok) {
			expect(http.config.oauth).toEqual({ callbackPort: 8765, clientRegistration: "dcr", clientId: "cid-1" });
		}
	});

	it("拒绝非法的单工具 exposure 语法", () => {
		expect(parseToolExposureLines("foo=invalid")).toEqual({ ok: false });
		expect(parseToolExposureLines("foo=direct\nbar_*=hidden")).toEqual({
			ok: true,
			value: { foo: "direct", "bar_*": "hidden" },
		});
	});
});
