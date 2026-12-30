/**
 * 会话内 MCP 服务器状态的纯逻辑筛选。
 */
import type { McpSessionServerStatus } from "@facet/protocol";

/** 需要用户处理的连接状态。 */
const ATTENTION_STATES: ReadonlySet<McpSessionServerStatus["state"]> = new Set([
	"needs_auth",
	"failed",
	"disconnected",
]);

/** 挑出需要提示的 MCP 服务器条目，保持原顺序。 */
export function mcpAttentionServers(servers: readonly McpSessionServerStatus[]): McpSessionServerStatus[] {
	return servers.filter((server) => ATTENTION_STATES.has(server.state));
}

/** 生成摘要键，状态与错误事实都没变时界面不重复弹出提示。 */
export function mcpAttentionKey(servers: readonly McpSessionServerStatus[]): string {
	return servers.map((server) => `${server.name}\t${server.state}\t${server.error ?? ""}`).join("\n");
}

/** 将需要关注的 MCP 服务器整理为 Toast 轻提示的等级与事实摘要。 */
export function formatMcpAttentionToast(servers: readonly McpSessionServerStatus[]): {
	level: "warning" | "error";
	message: string;
} {
	const hasFailed = servers.some((server) => server.state === "failed");
	const summary =
		servers.length === 1
			? (() => {
					const only = servers[0];
					if (only === undefined) {
						return "";
					}
					return only.error !== undefined && only.error.length > 0
						? `${only.name}: ${only.error}`
						: only.name;
				})()
			: servers
					.map((server) =>
						server.error !== undefined && server.error.length > 0
							? `${server.name} (${server.error})`
							: server.name,
					)
					.join(" · ");
	return {
		level: hasFailed ? "error" : "warning",
		message: `MCP · ${summary}`,
	};
}
