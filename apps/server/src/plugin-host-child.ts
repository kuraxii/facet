/**
 * Facet Plugin Host 独立子进程入口（对标 VS Code Extension Host）。
 *
 * 所有宿主插件的 ESM 后端模块均在此进程中隔离运行，避免插件异常、内存泄漏或主线程阻塞
 * 拖垮主 `apps/server` 进程。插件拿到的 `FacetPluginRuntimeContext` 全部通过 IPC 代理回主进程执行，
 * 权限校验与底层单出口仍牢牢锁在主进程门面内。
 */
import { pathToFileURL } from "node:url";
import type { ActionFrame, ModelRef, PluginBadge, StreamingBehavior, ThinkingLevel } from "@facet/protocol";
import type {
	FacetPluginRuntimeContext,
	PluginBackendModule,
	PluginMcpToolDefinition,
} from "./plugin-host/types.ts";
import { type IpcFrame, IpcRpcEndpoint } from "./plugin-host/worker-protocol.ts";

interface ActivePluginEntry {
	rpcHandlers: Map<string, (params: unknown) => Promise<unknown> | unknown>;
	mcpToolHandlers: Map<string, (args: Record<string, unknown>) => Promise<unknown> | unknown>;
	subscriptionIds: Set<string>;
	holdIds: Set<string>;
	deactivate?: () => Promise<void> | void;
}

const startedAt = Date.now();
const activePlugins = new Map<string, ActivePluginEntry>();
const subscriptions = new Map<string, (frame: ActionFrame) => void>();
let localSeq = 1;

const rpc = new IpcRpcEndpoint({
	send: (frame: IpcFrame) => {
		if (typeof process.send !== "function" || !process.connected) {
			return false;
		}
		try {
			process.send(frame);
			return true;
		} catch {
			return false;
		}
	},
});

function buildProxyContext(
	pluginId: string,
	dataDir: string,
	entry: ActivePluginEntry,
): FacetPluginRuntimeContext {
	const callHost = <T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> =>
		rpc.request<T>(method, { pluginId, ...params });

	return {
		pluginId,
		dataDir,
		secrets: {
			get: (key) => callHost<string | undefined>("host.secrets.get", { key }),
			set: (key, value) => callHost<void>("host.secrets.set", { key, value }),
			delete: (key) => callHost<void>("host.secrets.delete", { key }),
		},
		registerRpc: (method, handler) => {
			entry.rpcHandlers.set(method, handler);
		},
		registerMcpTool: (tool: PluginMcpToolDefinition) => {
			const name = tool.name.trim();
			entry.mcpToolHandlers.set(name, (args) => tool.execute(args));
			rpc.emit("host.mcp.register", {
				pluginId,
				tool: {
					name,
					description: tool.description,
					inputSchema: tool.inputSchema,
					annotations: tool.annotations,
					allowInAutomation: tool.allowInAutomation === true,
				},
			});
			return () => {
				entry.mcpToolHandlers.delete(name);
				rpc.emit("host.mcp.unregister", { pluginId, name });
			};
		},
		setBadge: (badge: PluginBadge | undefined) => {
			rpc.emit("host.badge", { pluginId, badge });
		},
		emitChanged: () => {
			rpc.emit("host.changed", { pluginId });
		},
		log: {
			info: (message, details) => rpc.emit("host.log", { pluginId, level: "info", message, details }),
			warn: (message, details) => rpc.emit("host.log", { pluginId, level: "warn", message, details }),
			error: (message, error) =>
				rpc.emit("host.log", {
					pluginId,
					level: "error",
					message,
					error:
						error instanceof Error ? { name: error.name, message: error.message, stack: error.stack } : error,
				}),
		},
		sessions: {
			listSessions: () => callHost("host.sessions.listSessions"),
			listOwnedSessions: (scope) => callHost("host.sessions.listOwnedSessions", { scope }),
			createSession: (options) => callHost("host.sessions.createSession", { options }),
			openSession: (sessionFile, options) => callHost("host.sessions.openSession", { sessionFile, options }),
			sendMessage: (
				sessionId: string,
				text: string,
				options?: { images?: unknown[]; streamingBehavior?: StreamingBehavior },
			) => callHost("host.sessions.sendMessage", { sessionId, text, options }),
			abortSession: (sessionId) => callHost("host.sessions.abortSession", { sessionId }),
			subscribeSession: async (sessionId, listener) => {
				const subId = `sub-${pluginId}-${String(localSeq++)}`;
				subscriptions.set(subId, listener);
				entry.subscriptionIds.add(subId);
				try {
					await callHost("host.sessions.subscribeSession", { sessionId, subId });
				} catch (error) {
					subscriptions.delete(subId);
					entry.subscriptionIds.delete(subId);
					throw error;
				}
				return () => {
					if (!subscriptions.delete(subId)) {
						return;
					}
					entry.subscriptionIds.delete(subId);
					rpc.emit("host.sessions.unsubscribeSession", { pluginId, subId });
				};
			},
			holdSession: (sessionId) => {
				const holdId = `hold-${pluginId}-${String(localSeq++)}`;
				entry.holdIds.add(holdId);
				rpc.emit("host.sessions.holdSession", { pluginId, sessionId, holdId });
				return () => {
					if (!entry.holdIds.delete(holdId)) {
						return;
					}
					rpc.emit("host.sessions.releaseHold", { pluginId, holdId });
				};
			},
			listModels: () => callHost("host.sessions.listModels"),
			setModel: (sessionId: string, model: ModelRef) =>
				callHost("host.sessions.setModel", { sessionId, model }),
			setThinkingLevel: (sessionId: string, level: ThinkingLevel) =>
				callHost("host.sessions.setThinkingLevel", { sessionId, level }),
			compactSession: (sessionId, customInstructions) =>
				callHost("host.sessions.compactSession", { sessionId, customInstructions }),
			getSessionHistory: (sessionId, limit) =>
				callHost("host.sessions.getSessionHistory", { sessionId, limit }),
			getSessionStatus: (sessionFile) => callHost("host.sessions.getSessionStatus", { sessionFile }),
			listAllSessions: (options) => callHost("host.sessions.listAllSessions", { options }),
			renameSession: (sessionFile, name) => callHost("host.sessions.renameSession", { sessionFile, name }),
			waitForSessionIdle: (sessionId, sessionFile, timeoutMs) =>
				callHost("host.sessions.waitForSessionIdle", { sessionId, sessionFile, timeoutMs }),
			deleteOwnedSessions: (scope) => callHost("host.sessions.deleteOwnedSessions", { scope }),
		},
		acp: {
			registerAgent: async (registration) => {
				const agentId = await callHost<string>("host.acp.registerAgent", { registration });
				return async () => {
					await callHost("host.acp.unregisterAgent", { agentId });
				};
			},
			updateAgent: (agentId, patch) => callHost("host.acp.updateAgent", { agentId, patch }),
			getAvailability: (agentId) => callHost("host.acp.getAvailability", { agentId }),
			probeAgent: (agentId) => callHost("host.acp.probeAgent", { agentId }),
			loginStart: (agentId) => callHost("host.acp.loginStart", { agentId }),
			loginSubmit: (loginId, code) => callHost("host.acp.loginSubmit", { loginId, code }),
			loginCancel: (loginId) => callHost("host.acp.loginCancel", { loginId }),
		},
		projects: {
			listProjects: () => callHost("host.projects.listProjects"),
			registerProject: (cwd, name) => callHost("host.projects.registerProject", { cwd, name }),
			unregisterProject: (path) => callHost("host.projects.unregisterProject", { path }),
			listWorktrees: (projectPath) => callHost("host.projects.listWorktrees", { projectPath }),
			createWorktree: (projectPath, baseRef) =>
				callHost("host.projects.createWorktree", { projectPath, baseRef }),
			removeWorktree: (path, options) => callHost("host.projects.removeWorktree", { path, options }),
		},
		terminals: {
			list: () => callHost("host.terminals.list"),
			get: (id) => callHost("host.terminals.get", { id }),
			readOutput: (id, maxChars) => callHost("host.terminals.readOutput", { id, maxChars }),
			create: (options) => callHost("host.terminals.create", { options }),
			write: (id, data) => callHost("host.terminals.write", { id, data }),
			kill: (id) => callHost("host.terminals.kill", { id }),
		},
		automations: {
			list: () => callHost("host.automations.list"),
			listRuns: (automationId, limit) => callHost("host.automations.listRuns", { automationId, limit }),
			save: (draft) => callHost("host.automations.save", { draft }),
			remove: (id) => callHost("host.automations.remove", { id }),
			runNow: (id) => callHost("host.automations.runNow", { id }),
			cancelRun: (runId) => callHost("host.automations.cancelRun", { runId }),
		},
		host: {
			listAgents: () => callHost("host.utility.listAgents"),
			revealPath: (path) => callHost("host.utility.revealPath", { path }),
		},
	};
}

async function deactivatePlugin(pluginId: string): Promise<void> {
	const entry = activePlugins.get(pluginId);
	if (entry === undefined) {
		return;
	}
	activePlugins.delete(pluginId);
	entry.rpcHandlers.clear();
	entry.mcpToolHandlers.clear();
	for (const subId of entry.subscriptionIds) {
		subscriptions.delete(subId);
	}
	entry.subscriptionIds.clear();
	entry.holdIds.clear();
	if (typeof entry.deactivate === "function") {
		await entry.deactivate();
	}
}

rpc.onRequest(async (method, rawParams) => {
	const params = (typeof rawParams === "object" && rawParams !== null ? rawParams : {}) as Record<
		string,
		unknown
	>;
	switch (method) {
		case "worker.ping": {
			const mem = process.memoryUsage();
			return {
				ok: true,
				pid: process.pid,
				rssBytes: mem.rss,
				heapUsedBytes: mem.heapUsed,
				uptimeMs: Date.now() - startedAt,
				pluginCount: activePlugins.size,
			};
		}
		case "worker.loadPlugin": {
			const pluginId = String(params.pluginId ?? "");
			const entryPath = String(params.entryPath ?? "");
			const dataDir = String(params.dataDir ?? "");
			const loadSeq = Number(params.loadSeq ?? 0);
			await deactivatePlugin(pluginId);
			const entry: ActivePluginEntry = {
				rpcHandlers: new Map(),
				mcpToolHandlers: new Map(),
				subscriptionIds: new Set(),
				holdIds: new Set(),
			};
			activePlugins.set(pluginId, entry);
			try {
				const ctx = buildProxyContext(pluginId, dataDir, entry);
				const moduleUrl = `${pathToFileURL(entryPath).href}?v=${String(Date.now())}-${String(loadSeq)}`;
				const loaded = (await import(moduleUrl)) as PluginBackendModule;
				if (typeof loaded.activate === "function") {
					await loaded.activate(ctx);
				}
				entry.deactivate = loaded.deactivate;
				return { ok: true };
			} catch (error) {
				await deactivatePlugin(pluginId).catch(() => undefined);
				throw error;
			}
		}
		case "worker.deactivatePlugin": {
			await deactivatePlugin(String(params.pluginId ?? ""));
			return { ok: true };
		}
		case "worker.invokeRpc": {
			const pluginId = String(params.pluginId ?? "");
			const rpcMethod = String(params.method ?? "");
			const entry = activePlugins.get(pluginId);
			const handler = entry?.rpcHandlers.get(rpcMethod);
			if (handler === undefined) {
				throw new Error(`Plugin '${pluginId}' does not register RPC method '${rpcMethod}'`);
			}
			return await handler(params.params);
		}
		case "worker.invokeMcpTool": {
			const pluginId = String(params.pluginId ?? "");
			const toolName = String(params.name ?? "");
			const args =
				typeof params.args === "object" && params.args !== null && !Array.isArray(params.args)
					? (params.args as Record<string, unknown>)
					: {};
			const entry = activePlugins.get(pluginId);
			const handler = entry?.mcpToolHandlers.get(toolName);
			if (handler === undefined) {
				throw new Error(`Plugin '${pluginId}' does not register MCP tool '${toolName}'`);
			}
			return await handler(args);
		}
		case "worker.shutdown": {
			const ids = [...activePlugins.keys()];
			for (const id of ids) {
				await deactivatePlugin(id).catch(() => undefined);
			}
			setTimeout(() => process.exit(0), 20);
			return { ok: true };
		}
		default:
			throw new Error(`Unknown plugin worker method: ${method}`);
	}
});

rpc.onEvent((event, payload) => {
	if (event === "session.frame" && typeof payload === "object" && payload !== null) {
		const { subId, frame } = payload as { subId?: string; frame?: ActionFrame };
		if (typeof subId === "string" && frame !== undefined) {
			subscriptions.get(subId)?.(frame);
		}
	}
});

process.on("message", (msg) => {
	rpc.handleMessage(msg);
});

process.on("disconnect", () => {
	process.exit(0);
});

process.on("unhandledRejection", (reason) => {
	rpc.emit("host.log", {
		pluginId: "plugin-worker",
		level: "error",
		message: "Unhandled promise rejection in plugin worker",
		error:
			reason instanceof Error
				? { name: reason.name, message: reason.message, stack: reason.stack }
				: String(reason),
	});
});

rpc.emit("worker.ready", { pid: process.pid });
