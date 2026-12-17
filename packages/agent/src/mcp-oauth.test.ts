/**
 * MCP OAuth 配置换算与登录会话管理的错误分支。
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { McpServerRecord } from "@facet/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { McpAuthFileStore } from "./mcp-auth-store.ts";
import { McpOAuthService, toPiMcpOAuthSettings } from "./mcp-oauth.ts";

let root: string;

beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "facet-mcp-oauth-"));
});

afterEach(async () => {
	await rm(root, { recursive: true, force: true });
});

function record(config: McpServerRecord["config"]): McpServerRecord {
	return {
		name: "docs",
		scope: "global",
		isOverride: false,
		config,
		source: join(root, "mcp.json"),
		hasOAuthTokens: false,
	};
}

describe("MCP OAuth 配置换算", () => {
	it("把 mcp.json 的 oauth 字段换算成 pi-mcp 运行时配置", () => {
		process.env.FACET_MCP_OAUTH_SECRET = "env-secret";
		try {
			const settings = toPiMcpOAuthSettings(
				{
					clientId: "cid",
					clientSecret: "$" + "{FACET_MCP_OAUTH_SECRET}",
					callbackPort: 4321,
					callbackUrl: "http://127.0.0.1:4321/callback",
					scope: "read write",
					clientName: "Facet",
					clientRegistration: "cimd",
					authServerMetadataUrl: "https://auth.example.com/.well-known/oauth-authorization-server",
				},
				"docs",
			);
			expect(settings).toEqual({
				clientId: "cid",
				clientSecret: "env-secret",
				callbackPort: 4321,
				callbackUrl: "http://127.0.0.1:4321/callback",
				scope: "read write",
				clientName: "Facet",
				clientRegistration: "cimd",
				authServerMetadataUrl: new URL("https://auth.example.com/.well-known/oauth-authorization-server"),
			});
		} finally {
			delete process.env.FACET_MCP_OAUTH_SECRET;
		}
	});

	it("缺省注册方式按动态客户端注册处理，未配置的字段不出现在结果里", () => {
		expect(toPiMcpOAuthSettings(undefined, "docs")).toEqual({ clientRegistration: "dcr" });
		expect(toPiMcpOAuthSettings({ clientRegistration: "auto" }, "docs")).toEqual({
			clientRegistration: "dcr",
		});
	});
});

describe("MCP OAuth 会话管理", () => {
	it("拒绝未走 OAuth 的服务器，未知 loginId 查询抛错、取消返回 false", async () => {
		const service = new McpOAuthService(new McpAuthFileStore(join(root, "agent")));
		try {
			await expect(service.start(record({ command: "node" }))).rejects.toThrow("not configured for OAuth");
			await expect(
				service.start(
					record({ url: "https://docs.example.com/mcp", headers: { Authorization: "Bearer x" } }),
				),
			).rejects.toThrow("not configured for OAuth");
			expect(() => service.status("missing")).toThrow("Unknown MCP OAuth loginId");
			expect(service.cancel("missing")).toBe(false);
			await expect(service.submitRedirect("missing", "http://127.0.0.1:1/cb")).rejects.toThrow(
				"Unknown MCP OAuth loginId",
			);
		} finally {
			service.dispose();
		}
	});
});
