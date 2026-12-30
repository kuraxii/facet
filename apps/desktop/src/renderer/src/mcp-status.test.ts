/**
 * 会话内 MCP 服务器状态筛选：需要提示的状态与摘要键。
 */
import type { McpSessionServerStatus } from "@facet/protocol";
import { describe, expect, it } from "vitest";
import { formatMcpAttentionToast, mcpAttentionKey, mcpAttentionServers } from "./mcp-status.ts";

function server(
	name: string,
	state: McpSessionServerStatus["state"],
	error?: string,
): McpSessionServerStatus {
	return {
		name,
		state,
		toolCount: state === "connected" ? 2 : 0,
		hasResources: false,
		...(error === undefined ? {} : { error }),
	};
}

describe("会话内 MCP 服务器状态筛选", () => {
	it("只保留需要处理的服务器并保持顺序", () => {
		const servers = [
			server("ok", "connected"),
			server("auth", "needs_auth"),
			server("off", "disabled"),
			server("broken", "failed", "spawn failed"),
			server("dropped", "disconnected"),
			server("starting", "connecting"),
		];
		expect(mcpAttentionServers(servers).map((item) => item.name)).toEqual(["auth", "broken", "dropped"]);
	});

	it("摘要键随状态与错误事实变化", () => {
		const first = mcpAttentionKey([server("broken", "failed", "boom")]);
		expect(mcpAttentionKey([server("broken", "failed", "boom")])).toBe(first);
		expect(mcpAttentionKey([server("broken", "failed", "other")])).not.toBe(first);
		expect(mcpAttentionKey([server("broken", "needs_auth")])).not.toBe(first);
	});

	it("按异常严重度与错误事实格式化 Toast 文案", () => {
		expect(formatMcpAttentionToast([server("broken", "failed", "spawn failed")])).toEqual({
			level: "error",
			message: "MCP · broken: spawn failed",
		});
		expect(
			formatMcpAttentionToast([server("auth", "needs_auth"), server("dropped", "disconnected")]),
		).toEqual({
			level: "warning",
			message: "MCP · auth · dropped",
		});
	});
});
