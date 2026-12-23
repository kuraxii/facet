/**
 * 内置 MCP 的 MCP 服务器配置管理工具集。
 *
 * 将 HTTP 与 stdio 服务器写入拆成两个工具：HTTP 写入直接放行，stdio 写入与删除标记
 * `destructiveHint: true` 以便交互会话自动弹确认框、自动化会话自动拦截。
 */
import { MCP_EXPOSURES, type McpConfigScope, type McpExposure, type McpServerConfig } from "@facet/protocol";
import { resolveProjectDirectory } from "../rpc/helpers.ts";
import {
	type BuiltinMcpTool,
	errText,
	okJson,
	optionalBoolean,
	optionalNonEmptyString,
	optionalNumber,
	optionalStringRecord,
} from "./types.ts";

function parseScope(value: unknown): McpConfigScope {
	return value === "project" ? "project" : "global";
}

function parseExposure(value: unknown): McpExposure | undefined {
	if (typeof value === "string" && (MCP_EXPOSURES as readonly string[]).includes(value)) {
		return value as McpExposure;
	}
	return undefined;
}

function optionalStringArray(args: Record<string, unknown>, key: string): string[] | undefined {
	const value = args[key];
	if (!Array.isArray(value)) {
		return undefined;
	}
	const out: string[] = [];
	for (const item of value) {
		if (typeof item !== "string") {
			return undefined;
		}
		out.push(item);
	}
	return out;
}

async function resolveScopeCwd(
	scope: McpConfigScope,
	rawCwd: string | undefined,
): Promise<string | undefined> {
	if (rawCwd === undefined) {
		if (scope === "project") {
			throw new Error("projectCwd is required when scope is 'project'.");
		}
		return undefined;
	}
	return await resolveProjectDirectory(rawCwd);
}

/** 构造 MCP 配置管理领域的全部内置 MCP 工具。 */
export function createMcpConfigTools(): readonly BuiltinMcpTool[] {
	return [
		{
			name: "list_mcp_servers",
			description: "List configured MCP servers on this Facet host (global and optional project scope).",
			inputSchema: {
				type: "object",
				properties: {
					cwd: {
						type: "string",
						description: "Optional project directory to also include project-level .pi/mcp.json entries.",
					},
				},
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			async execute(args, deps) {
				const rawCwd = optionalNonEmptyString(args, "cwd");
				let cwd: string | undefined;
				try {
					cwd = rawCwd === undefined ? undefined : await resolveProjectDirectory(rawCwd);
				} catch (error) {
					return errText(error instanceof Error ? error.message : String(error));
				}
				return okJson(deps.factory.getMcpConfig(cwd));
			},
		},
		{
			name: "probe_mcp_server",
			description: "Test connectivity of a configured MCP server and return its status, latency, and tools.",
			inputSchema: {
				type: "object",
				properties: {
					name: { type: "string", description: "Configured MCP server name." },
					cwd: { type: "string", description: "Optional project directory for project-scoped servers." },
				},
				required: ["name"],
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: true,
			},
			async execute(args, deps) {
				const name = optionalNonEmptyString(args, "name");
				if (name === undefined) {
					return errText("name is required.");
				}
				const rawCwd = optionalNonEmptyString(args, "cwd");
				try {
					const cwd = rawCwd === undefined ? undefined : await resolveProjectDirectory(rawCwd);
					const result = await deps.factory.probeMcpServer({ name, cwd });
					return okJson(result);
				} catch (error) {
					return errText(error instanceof Error ? error.message : String(error));
				}
			},
		},
		{
			name: "save_mcp_http_server",
			description: "Create or update a remote HTTP / Streamable HTTP MCP server configuration.",
			inputSchema: {
				type: "object",
				properties: {
					name: { type: "string", description: "Server name (letters, digits, '.', '_', '-')." },
					url: { type: "string", description: "Streamable HTTP endpoint URL (https:// or http://)." },
					headers: {
						type: "object",
						additionalProperties: { type: "string" },
						description: "Optional HTTP headers (values may reference environment variables).",
					},
					description: { type: "string", description: "Short description of what this server provides." },
					exposure: {
						type: "string",
						enum: [...MCP_EXPOSURES],
						description: "Tool exposure mode: codemode | deferred | direct | hidden (default codemode).",
					},
					enabled: { type: "boolean", description: "Whether this server is enabled (default true)." },
					timeout: { type: "number", description: "Per-request timeout in seconds." },
					scope: {
						type: "string",
						enum: ["global", "project"],
						description: "Config scope (default global).",
					},
					projectCwd: { type: "string", description: "Project directory required when scope is 'project'." },
					previousName: { type: "string", description: "Original server name when renaming." },
				},
				required: ["name", "url"],
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			async execute(args, deps) {
				const name = optionalNonEmptyString(args, "name");
				const url = optionalNonEmptyString(args, "url");
				if (name === undefined || url === undefined) {
					return errText("name and url are required.");
				}
				if (name === deps.builtinName) {
					return errText(`Cannot overwrite built-in MCP server "${deps.builtinName}".`);
				}
				const scope = parseScope(args.scope);
				const headers = optionalStringRecord(args, "headers");
				const description = optionalNonEmptyString(args, "description");
				const exposure = parseExposure(args.exposure);
				const enabled = optionalBoolean(args, "enabled");
				const timeout = optionalNumber(args, "timeout");
				const previousName = optionalNonEmptyString(args, "previousName");
				const config: McpServerConfig = {
					type: "http",
					url,
					...(headers === undefined ? {} : { headers }),
					...(description === undefined ? {} : { description }),
					...(exposure === undefined ? {} : { exposure }),
					...(enabled === undefined ? {} : { enabled }),
					...(timeout === undefined ? {} : { timeout }),
				};
				try {
					const cwd = await resolveScopeCwd(scope, optionalNonEmptyString(args, "projectCwd"));
					const state = await deps.factory.saveMcpServer({ name, config, scope, cwd, previousName });
					return okJson(state);
				} catch (error) {
					return errText(error instanceof Error ? error.message : String(error));
				}
			},
		},
		{
			name: "save_mcp_stdio_server",
			description:
				"Create or update a local command (stdio) MCP server configuration. Requires user confirmation because it executes a local command.",
			inputSchema: {
				type: "object",
				properties: {
					name: { type: "string", description: "Server name (letters, digits, '.', '_', '-')." },
					command: { type: "string", description: "Executable command path or name." },
					args: {
						type: "array",
						items: { type: "string" },
						description: "Command arguments.",
					},
					env: {
						type: "object",
						additionalProperties: { type: "string" },
						description: "Optional environment variables (values may reference host environment variables).",
					},
					cwd: { type: "string", description: "Optional working directory for the stdio process." },
					description: { type: "string", description: "Short description of what this server provides." },
					exposure: {
						type: "string",
						enum: [...MCP_EXPOSURES],
						description: "Tool exposure mode: codemode | deferred | direct | hidden (default codemode).",
					},
					enabled: { type: "boolean", description: "Whether this server is enabled (default true)." },
					timeout: { type: "number", description: "Per-request timeout in seconds." },
					scope: {
						type: "string",
						enum: ["global", "project"],
						description: "Config scope (default global).",
					},
					projectCwd: { type: "string", description: "Project directory required when scope is 'project'." },
					previousName: { type: "string", description: "Original server name when renaming." },
				},
				required: ["name", "command"],
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: false,
				destructiveHint: true,
				idempotentHint: true,
				openWorldHint: false,
			},
			async execute(args, deps) {
				const name = optionalNonEmptyString(args, "name");
				const command = optionalNonEmptyString(args, "command");
				if (name === undefined || command === undefined) {
					return errText("name and command are required.");
				}
				if (name === deps.builtinName) {
					return errText(`Cannot overwrite built-in MCP server "${deps.builtinName}".`);
				}
				const scope = parseScope(args.scope);
				const cmdArgs = optionalStringArray(args, "args");
				const env = optionalStringRecord(args, "env");
				const processCwd = optionalNonEmptyString(args, "cwd");
				const description = optionalNonEmptyString(args, "description");
				const exposure = parseExposure(args.exposure);
				const enabled = optionalBoolean(args, "enabled");
				const timeout = optionalNumber(args, "timeout");
				const previousName = optionalNonEmptyString(args, "previousName");
				const config: McpServerConfig = {
					type: "stdio",
					command,
					...(cmdArgs === undefined ? {} : { args: cmdArgs }),
					...(env === undefined ? {} : { env }),
					...(processCwd === undefined ? {} : { cwd: processCwd }),
					...(description === undefined ? {} : { description }),
					...(exposure === undefined ? {} : { exposure }),
					...(enabled === undefined ? {} : { enabled }),
					...(timeout === undefined ? {} : { timeout }),
				};
				try {
					const cwd = await resolveScopeCwd(scope, optionalNonEmptyString(args, "projectCwd"));
					const state = await deps.factory.saveMcpServer({ name, config, scope, cwd, previousName });
					return okJson(state);
				} catch (error) {
					return errText(error instanceof Error ? error.message : String(error));
				}
			},
		},
		{
			name: "remove_mcp_server",
			description: "Delete a configured MCP server from global or project configuration.",
			inputSchema: {
				type: "object",
				properties: {
					name: { type: "string", description: "Server name to remove." },
					scope: {
						type: "string",
						enum: ["global", "project"],
						description: "Config scope (default global).",
					},
					projectCwd: { type: "string", description: "Project directory required when scope is 'project'." },
				},
				required: ["name"],
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: false,
				destructiveHint: true,
				idempotentHint: true,
				openWorldHint: false,
			},
			async execute(args, deps) {
				const name = optionalNonEmptyString(args, "name");
				if (name === undefined) {
					return errText("name is required.");
				}
				if (name === deps.builtinName) {
					return errText(`Cannot remove built-in MCP server "${deps.builtinName}".`);
				}
				const scope = parseScope(args.scope);
				try {
					const cwd = await resolveScopeCwd(scope, optionalNonEmptyString(args, "projectCwd"));
					const state = await deps.factory.removeMcpServer({ name, scope, cwd });
					return okJson(state);
				} catch (error) {
					return errText(error instanceof Error ? error.message : String(error));
				}
			},
		},
	];
}
