/**
 * 进程内回环 Streamable HTTP MCP 服务端。
 *
 * 仅监听 `127.0.0.1` 临时端口并校验每次启动生成的随机 Bearer Token，供 Pi 与 ACP 会话复用：
 * - `POST /mcp` / `POST /mcp/readonly`：Facet 内置 MCP 服务器（`facet`），仅暴露宿主自身工具；
 * - `POST /mcp/plugin/<pluginId>` / `POST /mcp/plugin/<pluginId>/readonly`：各插件独立提供的 MCP 服务器，
 *   彼此隔离，可在设置页按插件独立启停与调整暴露策略。
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { BuiltinMcpServerRegistration } from "@facet/agent";
import { createAutomationTools } from "./automation-tools.ts";
import { createHostQueryTools } from "./host-tools.ts";
import { createMcpConfigTools } from "./mcp-tools.ts";
import { createPluginTools } from "./plugin-tools.ts";
import { createProjectWorktreeTools } from "./project-tools.ts";
import { createSessionTools } from "./session-tools.ts";
import { type BuiltinMcpTool, type BuiltinMcpToolDeps, type BuiltinMcpToolResult, okJson } from "./types.ts";

/** 内置 MCP 服务器的固定名称。 */
export const BUILTIN_MCP_NAME = "facet";

/** 内置 MCP 服务器的默认简介。 */
export const BUILTIN_MCP_DESCRIPTION =
	"Manage Facet sessions, projects, Git worktrees, plugins, scheduled automations, and MCP server configurations, and inspect models, agents, and skills on this host.";

const PROTOCOL_VERSION = "2025-03-26";
const MAX_BODY_BYTES = 1024 * 1024;
const PATH_FULL = "/mcp";
const PATH_READONLY = "/mcp/readonly";
const PLUGIN_PATH_PREFIX = "/mcp/plugin/";

/** 启动后的内置 MCP 服务句柄。 */
export interface BuiltinMcpServerHandle {
	/** 服务器名称（固定为 `facet`） */
	readonly name: string;
	/** 简介 */
	readonly description: string;
	/** 交互会话使用的完整端点 URL */
	readonly url: string;
	/** 自动化无人值守会话使用的只读端点 URL */
	readonly readonlyUrl: string;
	/** 连接鉴权请求头 */
	readonly headers: Record<string, string>;
	/** 列出全部活跃插件各自独立的 MCP 服务器注册项（不混入默认 `facet` 服务器） */
	listPluginRegistrations(): BuiltinMcpServerRegistration[];
	/** 关闭本地 HTTP 监听 */
	close(): Promise<void>;
}

interface JsonRpcRequest {
	jsonrpc?: unknown;
	id?: string | number | null;
	method?: unknown;
	params?: unknown;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
	const body = JSON.stringify(payload);
	res.writeHead(status, {
		"Content-Type": "application/json; charset=utf-8",
		"Content-Length": Buffer.byteLength(body),
	});
	res.end(body);
}

function jsonRpcResult(id: string | number | null, result: unknown): Record<string, unknown> {
	return { jsonrpc: "2.0", id, result };
}

function jsonRpcError(id: string | number | null, code: number, message: string): Record<string, unknown> {
	return { jsonrpc: "2.0", id, error: { code, message } };
}

function hasValidToken(req: IncomingMessage, expected: Buffer): boolean {
	const header = req.headers.authorization;
	if (typeof header !== "string" || !header.startsWith("Bearer ")) {
		return false;
	}
	const provided = Buffer.from(header.slice("Bearer ".length), "utf8");
	return provided.length === expected.length && timingSafeEqual(provided, expected);
}

async function readBody(req: IncomingMessage): Promise<string> {
	const chunks: Buffer[] = [];
	let total = 0;
	for await (const chunk of req) {
		const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : (chunk as Buffer);
		total += buf.length;
		if (total > MAX_BODY_BYTES) {
			throw new Error("Request body too large");
		}
		chunks.push(buf);
	}
	return Buffer.concat(chunks).toString("utf8");
}

function toWireTool(tool: BuiltinMcpTool): Record<string, unknown> {
	return {
		name: tool.name,
		description: tool.description,
		inputSchema: tool.inputSchema,
		annotations: tool.annotations,
	};
}

function isToolResult(value: unknown): value is BuiltinMcpToolResult {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}
	const obj = value as Record<string, unknown>;
	if (!Array.isArray(obj.content)) {
		return false;
	}
	return obj.content.every(
		(item) =>
			typeof item === "object" &&
			item !== null &&
			(item as Record<string, unknown>).type === "text" &&
			typeof (item as Record<string, unknown>).text === "string",
	);
}

function isAllowedInAutomation(tool: BuiltinMcpTool): boolean {
	if (tool.annotations.readOnlyHint === true) {
		return true;
	}
	return tool.allowInAutomation === true && tool.annotations.destructiveHint !== true;
}

interface ResolvedMcpTarget {
	readonly serverName: string;
	readonly serverVersion: string;
	readonly instructions: string;
	readonly tools: readonly BuiltinMcpTool[];
	readonly readonlyMode: boolean;
}

function parsePluginRoute(path: string): { pluginId: string; readonlyMode: boolean } | undefined {
	if (!path.startsWith(PLUGIN_PATH_PREFIX)) {
		return undefined;
	}
	const rest = path.slice(PLUGIN_PATH_PREFIX.length);
	if (rest.length === 0) {
		return undefined;
	}
	const readonlySuffix = "/readonly";
	const readonlyMode = rest.endsWith(readonlySuffix);
	const rawId = readonlyMode ? rest.slice(0, -readonlySuffix.length) : rest;
	if (rawId.length === 0 || rawId.includes("/")) {
		return undefined;
	}
	try {
		const pluginId = decodeURIComponent(rawId);
		return pluginId.length > 0 ? { pluginId, readonlyMode } : undefined;
	} catch {
		return undefined;
	}
}

/** 启动进程内 Facet 内置 MCP 与插件独立 MCP 路由服务端。 */
export async function startBuiltinMcpServer(
	deps: Omit<BuiltinMcpToolDeps, "builtinName">,
): Promise<BuiltinMcpServerHandle> {
	const token = randomBytes(32).toString("hex");
	const expectedToken = Buffer.from(token, "utf8");
	const fullDeps: BuiltinMcpToolDeps = { ...deps, builtinName: BUILTIN_MCP_NAME };
	const staticTools: readonly BuiltinMcpTool[] = [
		...createAutomationTools(),
		...createMcpConfigTools(),
		...createHostQueryTools(),
		...createSessionTools(),
		...createPluginTools(),
		...createProjectWorktreeTools(),
	];

	const resolveTarget = (path: string): ResolvedMcpTarget | undefined => {
		if (path === PATH_FULL || path === PATH_READONLY) {
			return {
				serverName: BUILTIN_MCP_NAME,
				serverVersion: "1.0.0",
				instructions: BUILTIN_MCP_DESCRIPTION,
				tools: staticTools,
				readonlyMode: path === PATH_READONLY,
			};
		}
		const pluginRoute = parsePluginRoute(path);
		if (pluginRoute === undefined) {
			return undefined;
		}
		const descriptor = fullDeps.plugins?.getPluginMcpServer(pluginRoute.pluginId);
		if (descriptor === undefined) {
			return undefined;
		}
		const tools: BuiltinMcpTool[] = descriptor.tools.map((item) => ({
			name: item.name,
			description: item.description,
			inputSchema: item.inputSchema,
			annotations: item.annotations,
			allowInAutomation: item.allowInAutomation,
			execute: async (args) => {
				const output = await item.execute(args);
				return isToolResult(output) ? output : okJson(output ?? { ok: true });
			},
		}));
		return {
			serverName: descriptor.pluginId,
			serverVersion: descriptor.version,
			instructions: descriptor.description,
			tools,
			readonlyMode: pluginRoute.readonlyMode,
		};
	};

	const handleRpc = async (
		rpc: JsonRpcRequest,
		target: ResolvedMcpTarget,
	): Promise<{ status: number; body?: Record<string, unknown> }> => {
		const id = rpc.id === undefined ? undefined : rpc.id;
		if (typeof rpc.method !== "string") {
			return { status: 200, body: jsonRpcError(id ?? null, -32600, "Invalid Request") };
		}
		// 通知（无 id）直接返回 202 Accepted
		if (id === undefined) {
			return { status: 202 };
		}
		switch (rpc.method) {
			case "initialize":
				return {
					status: 200,
					body: jsonRpcResult(id, {
						protocolVersion: PROTOCOL_VERSION,
						capabilities: { tools: {} },
						serverInfo: { name: target.serverName, version: target.serverVersion },
						instructions: target.instructions,
					}),
				};
			case "ping":
				return { status: 200, body: jsonRpcResult(id, {}) };
			case "tools/list": {
				const list = target.readonlyMode ? target.tools.filter(isAllowedInAutomation) : target.tools;
				return { status: 200, body: jsonRpcResult(id, { tools: list.map(toWireTool) }) };
			}
			case "tools/call": {
				const params =
					typeof rpc.params === "object" && rpc.params !== null && !Array.isArray(rpc.params)
						? (rpc.params as Record<string, unknown>)
						: {};
				const toolName = typeof params.name === "string" ? params.name : "";
				const rawArgs =
					typeof params.arguments === "object" &&
					params.arguments !== null &&
					!Array.isArray(params.arguments)
						? (params.arguments as Record<string, unknown>)
						: {};
				const matched = target.tools.find((tool) => tool.name === toolName);
				if (matched === undefined) {
					return { status: 200, body: jsonRpcError(id, -32602, `Unknown tool: ${toolName}`) };
				}
				if (target.readonlyMode && !isAllowedInAutomation(matched)) {
					return {
						status: 200,
						body: jsonRpcResult(id, {
							content: [{ type: "text", text: `Tool "${toolName}" is disabled in automation sessions.` }],
							isError: true,
						}),
					};
				}
				try {
					const result = await matched.execute(rawArgs, fullDeps);
					return { status: 200, body: jsonRpcResult(id, result) };
				} catch (error) {
					return {
						status: 200,
						body: jsonRpcResult(id, {
							content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
							isError: true,
						}),
					};
				}
			}
			default:
				return { status: 200, body: jsonRpcError(id, -32601, `Method not found: ${rpc.method}`) };
		}
	};

	const server: Server = createServer(async (req, res) => {
		const path = (req.url ?? "").split("?", 1)[0] ?? "";
		if (!hasValidToken(req, expectedToken)) {
			sendJson(res, 401, { error: "Unauthorized" });
			return;
		}
		const target = resolveTarget(path);
		if (target === undefined) {
			res.writeHead(404);
			res.end();
			return;
		}
		if (req.method === "GET") {
			// 无 server-push SSE 流，按 Streamable HTTP 规范返回 405
			res.writeHead(405);
			res.end();
			return;
		}
		if (req.method === "DELETE") {
			res.writeHead(204);
			res.end();
			return;
		}
		if (req.method !== "POST") {
			res.writeHead(405);
			res.end();
			return;
		}
		let parsed: unknown;
		try {
			parsed = JSON.parse(await readBody(req));
		} catch {
			sendJson(res, 400, jsonRpcError(null, -32700, "Parse error"));
			return;
		}
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
			sendJson(res, 400, jsonRpcError(null, -32600, "Invalid Request"));
			return;
		}
		const outcome = await handleRpc(parsed as JsonRpcRequest, target);
		if (outcome.body === undefined) {
			res.writeHead(outcome.status);
			res.end();
			return;
		}
		sendJson(res, outcome.status, outcome.body);
	});

	await new Promise<void>((resolveListen, rejectListen) => {
		server.once("error", rejectListen);
		server.listen(0, "127.0.0.1", () => {
			server.off("error", rejectListen);
			resolveListen();
		});
	});
	const address = server.address() as AddressInfo;
	const baseUrl = `http://127.0.0.1:${String(address.port)}`;
	const headers = { Authorization: `Bearer ${token}` };

	return {
		name: BUILTIN_MCP_NAME,
		description: BUILTIN_MCP_DESCRIPTION,
		url: `${baseUrl}${PATH_FULL}`,
		readonlyUrl: `${baseUrl}${PATH_READONLY}`,
		headers,
		listPluginRegistrations: () =>
			(fullDeps.plugins?.listMcpServers() ?? []).map((item) => {
				const encoded = encodeURIComponent(item.pluginId);
				return {
					name: item.pluginId,
					description: item.description,
					url: `${baseUrl}${PLUGIN_PATH_PREFIX}${encoded}`,
					readonlyUrl: `${baseUrl}${PLUGIN_PATH_PREFIX}${encoded}/readonly`,
					headers: { ...headers },
					defaultExposure: "direct",
				};
			}),
		close: async () => {
			await new Promise<void>((resolveClose) => {
				server.close(() => resolveClose());
			});
		},
	};
}
