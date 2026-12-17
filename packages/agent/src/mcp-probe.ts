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
import type { McpProbeResult, McpResourceSummary, McpServerRecord } from "@facet/protocol";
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

/** 单次探测返回的资源与资源模板条目上限，避免大清单拖慢设置页。 */
const MAX_PROBE_RESOURCES = 100;

/** 逐页收齐资源与资源模板，任一清单读取失败都只留空清单。 */
async function collectResourceSummaries(
	client: McpClient,
	timeoutMs: number,
): Promise<{ resources: McpResourceSummary[]; resourceTemplates: McpResourceSummary[] }> {
	const resources: McpResourceSummary[] = [];
	const resourceTemplates: McpResourceSummary[] = [];
	const options = { timeoutMs };
	try {
		let cursor: string | undefined;
		while (resources.length < MAX_PROBE_RESOURCES) {
			const page = await client.listResourcesPage(cursor, options);
			for (const item of page.resources) {
				if (resources.length >= MAX_PROBE_RESOURCES) {
					break;
				}
				resources.push({
					uri: item.uri,
					name: item.name,
					...(item.mimeType === undefined ? {} : { mimeType: item.mimeType }),
					...(item.description === undefined ? {} : { description: item.description }),
				});
			}
			cursor = page.nextCursor;
			if (cursor === undefined) {
				break;
			}
		}
	} catch {
		// 资源清单读取失败不改变已建立的连接结论
	}
	try {
		let cursor: string | undefined;
		while (resourceTemplates.length < MAX_PROBE_RESOURCES) {
			const page = await client.listResourceTemplatesPage(cursor, options);
			for (const item of page.resourceTemplates) {
				if (resourceTemplates.length >= MAX_PROBE_RESOURCES) {
					break;
				}
				resourceTemplates.push({
					uri: item.uriTemplate,
					name: item.name,
					...(item.mimeType === undefined ? {} : { mimeType: item.mimeType }),
					...(item.description === undefined ? {} : { description: item.description }),
				});
			}
			cursor = page.nextCursor;
			if (cursor === undefined) {
				break;
			}
		}
	} catch {
		// 服务器未实现资源模板接口时不视为故障
	}
	return { resources, resourceTemplates };
}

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
			resources: [],
			resourceTemplates: [],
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
		const hasResources = client.serverCapabilities?.resources !== undefined;
		const { resources, resourceTemplates } = hasResources
			? await collectResourceSummaries(client, timeoutMs)
			: { resources: [], resourceTemplates: [] };
		return {
			name,
			status: "connected",
			...(instructions === undefined ? {} : { instructions }),
			hasResources,
			tools: tools.map((tool) => ({
				name: tool.name,
				...(tool.description === undefined ? {} : { description: tool.description }),
				effectiveExposure: resolveMcpToolExposure(config, tool.name),
				...(tool.annotations?.readOnlyHint === undefined ? {} : { readOnly: tool.annotations.readOnlyHint }),
				...(tool.annotations?.destructiveHint === undefined
					? {}
					: { destructive: tool.annotations.destructiveHint }),
			})),
			resources,
			resourceTemplates,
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
			resources: [],
			resourceTemplates: [],
			latencyMs: Date.now() - startedAt,
		};
	} finally {
		await client.close().catch(() => undefined);
		await transport?.close().catch(() => undefined);
	}
}
