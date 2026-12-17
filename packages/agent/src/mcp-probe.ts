/**
 * 单个 MCP 服务器连接探测。
 *
 * 按服务器配置起一条临时 stdio 或 streamable HTTP 传输并完成 `initialize` 与 `tools/list`，
 * 返回实际连通性、是否需要 OAuth 登录、服务器说明、Resources 能力及各工具的生效暴露策略。
 */
import {
	McpAuthRequiredError,
	McpClient,
	type McpTransport,
	StdioTransport,
	StreamableHttpTransport,
} from "@earendil-works/pi-mcp";
import { createMcpAuthProvider, McpOAuthAuthorizationRequiredError } from "@earendil-works/pi-mcp/oauth";
import type { McpProbeResult, McpServerRecord } from "@facet/protocol";
import type { McpAuthFileStore } from "./mcp-auth-store.ts";
import {
	expandHomePath,
	resolveMcpConfigValue,
	resolveMcpToolExposure,
	resolveStdioCwd,
	usesMcpOAuth,
} from "./mcp-config.ts";
import { toPiMcpOAuthSettings } from "./mcp-oauth.ts";

const DEFAULT_PROBE_TIMEOUT_MS = 15_000;

/** 探测单台已配置的 MCP 服务器并返回即时工具清单与连通状态。 */
export async function probeMcpServer(options: {
	record: McpServerRecord;
	cwd: string;
	authStore: McpAuthFileStore;
	providerToken?: (provider: string) => Promise<string | undefined>;
}): Promise<McpProbeResult> {
	const { record, cwd, authStore, providerToken } = options;
	const { name, config } = record;
	if (config.enabled === false) {
		return {
			name,
			status: "disabled",
			hasResources: false,
			tools: [],
			latencyMs: 0,
		};
	}

	const startedAt = Date.now();
	const timeoutMs =
		config.timeout !== undefined && config.timeout > 0
			? Math.min(config.timeout * 1000, 30_000)
			: DEFAULT_PROBE_TIMEOUT_MS;
	const client = new McpClient({
		name: "facet",
		version: "0.4.0",
		requestTimeoutMs: timeoutMs,
	});
	let transport: McpTransport | undefined;

	try {
		if (config.url !== undefined && config.url.length > 0) {
			const headers: Record<string, string> = {};
			for (const [k, v] of Object.entries(config.headers ?? {})) {
				headers[k] = resolveMcpConfigValue(v, `MCP server "${name}" header "${k}"`);
			}
			const authProvider = usesMcpOAuth(config)
				? createMcpAuthProvider({
						serverUrl: config.url,
						store: authStore.forServer(name, config.url),
						clientName: "facet",
						settings: () => toPiMcpOAuthSettings(config.oauth, name),
						onChallenge: () => undefined,
					})
				: config.auth !== undefined && providerToken !== undefined
					? {
							token: async () => await providerToken(config.auth?.provider ?? ""),
						}
					: undefined;
			transport = new StreamableHttpTransport({
				url: config.url,
				headers,
				...(authProvider === undefined ? {} : { authProvider }),
				openGetStream: false,
			});
		} else if (config.command !== undefined && config.command.length > 0) {
			const env: Record<string, string> = {};
			for (const [k, v] of Object.entries(config.env ?? {})) {
				env[k] = resolveMcpConfigValue(v, `MCP server "${name}" env "${k}"`);
			}
			transport = new StdioTransport({
				command: expandHomePath(config.command),
				args: config.args?.map(expandHomePath),
				cwd: resolveStdioCwd(cwd, config.cwd),
				env,
				stderr: "pipe",
			});
		} else {
			throw new Error(`MCP server "${name}" has neither command nor url`);
		}

		await client.connect(transport);
		const tools = await client.listTools({ timeoutMs });
		const instructions = client.instructions;
		return {
			name,
			status: "connected",
			...(instructions === undefined ? {} : { instructions }),
			hasResources: client.serverCapabilities?.resources !== undefined,
			tools: tools.map((tool) => ({
				name: tool.name,
				...(tool.description === undefined ? {} : { description: tool.description }),
				effectiveExposure: resolveMcpToolExposure(config, tool.name),
				...(tool.annotations?.readOnlyHint === undefined ? {} : { readOnly: tool.annotations.readOnlyHint }),
				...(tool.annotations?.destructiveHint === undefined
					? {}
					: { destructive: tool.annotations.destructiveHint }),
			})),
			latencyMs: Date.now() - startedAt,
		};
	} catch (error) {
		const isNeedsAuth =
			error instanceof McpOAuthAuthorizationRequiredError || error instanceof McpAuthRequiredError;
		return {
			name,
			status: isNeedsAuth ? "needs_auth" : "failed",
			error: error instanceof Error ? error.message : String(error),
			hasResources: false,
			tools: [],
			latencyMs: Date.now() - startedAt,
		};
	} finally {
		await client.close().catch(() => undefined);
		await transport?.close().catch(() => undefined);
	}
}
