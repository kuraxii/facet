/**
 * 主进程侧的 Plugin Worker IPC 请求与事件分发器。
 *
 * 将来自 `plugin-host-child` 子进程的 `host.*` 调用路由到对应插件在主进程持有的
 * 权限门面（`secrets` / `sessions` / `acp` / `projects` / `terminals` / `automations` / `host`），
 * 并在插件停用或子进程崩溃时统一回收托管订阅、租约、ACP 注册与 MCP 工具。
 */
import type { ExternalAgentEvent, ExternalAgentProviderMeta } from "@facet/agent";
import type {
	ActionFrame,
	AutomationDraft,
	ModelRef,
	PluginBadge,
	StreamingBehavior,
	ThinkingLevel,
} from "@facet/protocol";
import { errorLog, infoLog, warnLog } from "../log.ts";
import type {
	LoadedPlugin,
	PluginAcpAgentRegistration,
	PluginAcpFacade,
	PluginAutomationsFacade,
	PluginCreateSessionOptions,
	PluginHostUtilityFacade,
	PluginMcpToolAnnotations,
	PluginOpenSessionOptions,
	PluginProjectsFacade,
	PluginSecretStore,
	PluginSessionsFacade,
	PluginTerminalsFacade,
	RegisteredPluginMcpTool,
} from "./types.ts";

/** 主进程为每个活跃插件保留的受控门面集合（供 IPC 分发使用）。 */
export interface PluginMainThreadRuntime {
	readonly secrets: PluginSecretStore;
	readonly sessions: PluginSessionsFacade;
	readonly acp: PluginAcpFacade;
	readonly projects: PluginProjectsFacade;
	readonly terminals: PluginTerminalsFacade;
	readonly automations: PluginAutomationsFacade;
	readonly host: PluginHostUtilityFacade;
	/** `subId -> unsubscribe` */
	readonly subscriptions: Map<string, () => void>;
	/** `holdId -> release` */
	readonly holds: Map<string, () => void>;
	/** `agentId -> unregister` */
	readonly acpDisposers: Map<string, () => Promise<void>>;
	/** 插件外部代理会话事件监听表：`sessionId -> onEvent` */
	readonly agentSessionListeners: Map<string, (event: ExternalAgentEvent) => void>;
}

/** 分发器回调依赖。 */
export interface WorkerBridgeCallbacks {
	getPlugin(pluginId: string): LoadedPlugin | undefined;
	getRuntime(pluginId: string): PluginMainThreadRuntime | undefined;
	sanitizeToolName(raw: string): string;
	invokeWorkerMcpTool(pluginId: string, toolName: string, args: Record<string, unknown>): Promise<unknown>;
	registerAgentProvider(pluginId: string, meta: ExternalAgentProviderMeta): () => void;
	unregisterAgentProvider(pluginId: string, agentId: string): void;
	emitSessionFrame(subId: string, frame: ActionFrame): void;
	onChanged(): void;
}

/** 分发子进程发来的 `host.*` 异步 RPC 请求。 */
export async function dispatchWorkerHostRequest(
	method: string,
	rawParams: unknown,
	cb: WorkerBridgeCallbacks,
): Promise<unknown> {
	const params = (typeof rawParams === "object" && rawParams !== null ? rawParams : {}) as Record<
		string,
		unknown
	>;
	const pluginId = String(params.pluginId ?? "");
	const rt = cb.getRuntime(pluginId);
	if (rt === undefined) {
		throw new Error(`Plugin runtime is not active: ${pluginId}`);
	}

	switch (method) {
		// secrets
		case "host.secrets.get":
			return await rt.secrets.get(String(params.key ?? ""));
		case "host.secrets.set":
			await rt.secrets.set(String(params.key ?? ""), String(params.value ?? ""));
			return undefined;
		case "host.secrets.delete":
			await rt.secrets.delete(String(params.key ?? ""));
			return undefined;

		// sessions
		case "host.sessions.listSessions":
			return await rt.sessions.listSessions();
		case "host.sessions.listOwnedSessions":
			return await rt.sessions.listOwnedSessions(typeof params.scope === "string" ? params.scope : undefined);
		case "host.sessions.createSession":
			return await rt.sessions.createSession(params.options as PluginCreateSessionOptions | undefined);
		case "host.sessions.openSession":
			return await rt.sessions.openSession(
				String(params.sessionFile ?? ""),
				params.options as PluginOpenSessionOptions | undefined,
			);
		case "host.sessions.sendMessage":
			await rt.sessions.sendMessage(
				String(params.sessionId ?? ""),
				String(params.text ?? ""),
				params.options as { images?: never[]; streamingBehavior?: StreamingBehavior } | undefined,
			);
			return undefined;
		case "host.sessions.abortSession":
			await rt.sessions.abortSession(String(params.sessionId ?? ""));
			return undefined;
		case "host.sessions.subscribeSession": {
			const sessionId = String(params.sessionId ?? "");
			const subId = String(params.subId ?? "");
			const unsubscribe = await rt.sessions.subscribeSession(sessionId, (frame) => {
				cb.emitSessionFrame(subId, frame);
			});
			rt.subscriptions.set(subId, unsubscribe);
			return { ok: true };
		}
		case "host.sessions.listModels":
			return await rt.sessions.listModels();
		case "host.sessions.setModel":
			await rt.sessions.setModel(String(params.sessionId ?? ""), params.model as ModelRef);
			return undefined;
		case "host.sessions.setThinkingLevel":
			await rt.sessions.setThinkingLevel(String(params.sessionId ?? ""), params.level as ThinkingLevel);
			return undefined;
		case "host.sessions.compactSession":
			await rt.sessions.compactSession(
				String(params.sessionId ?? ""),
				typeof params.customInstructions === "string" ? params.customInstructions : undefined,
			);
			return undefined;
		case "host.sessions.getSessionHistory":
			return await rt.sessions.getSessionHistory(
				String(params.sessionId ?? ""),
				typeof params.limit === "number" ? params.limit : undefined,
			);
		case "host.sessions.getSessionStatus":
			return await rt.sessions.getSessionStatus(String(params.sessionFile ?? ""));
		case "host.sessions.listAllSessions":
			return await rt.sessions.listAllSessions(
				params.options as { scope?: "workspace" | "archived"; includeHidden?: boolean } | undefined,
			);
		case "host.sessions.renameSession":
			await rt.sessions.renameSession(String(params.sessionFile ?? ""), String(params.name ?? ""));
			return undefined;
		case "host.sessions.waitForSessionIdle":
			return await rt.sessions.waitForSessionIdle(
				String(params.sessionId ?? ""),
				String(params.sessionFile ?? ""),
				typeof params.timeoutMs === "number" ? params.timeoutMs : undefined,
			);
		case "host.sessions.deleteOwnedSessions":
			return await rt.sessions.deleteOwnedSessions(
				typeof params.scope === "string" ? params.scope : undefined,
			);

		// external agent providers (running inside plugin worker)
		case "host.agents.registerProvider": {
			const meta = params.meta as ExternalAgentProviderMeta;
			const dispose = cb.registerAgentProvider(pluginId, meta);
			rt.acpDisposers.set(meta.id, async () => {
				dispose();
			});
			return meta.id;
		}
		case "host.agents.unregisterProvider": {
			const agentId = String(params.agentId ?? "");
			const dispose = rt.acpDisposers.get(agentId);
			rt.acpDisposers.delete(agentId);
			await dispose?.();
			cb.unregisterAgentProvider(pluginId, agentId);
			return undefined;
		}

		// acp
		case "host.acp.registerAgent": {
			const reg = params.registration as PluginAcpAgentRegistration;
			const dispose = await rt.acp.registerAgent(reg);
			rt.acpDisposers.set(reg.id, dispose);
			return reg.id;
		}
		case "host.acp.unregisterAgent": {
			const agentId = String(params.agentId ?? "");
			const dispose = rt.acpDisposers.get(agentId);
			rt.acpDisposers.delete(agentId);
			await dispose?.();
			return undefined;
		}
		case "host.acp.updateAgent":
			await rt.acp.updateAgent(
				String(params.agentId ?? ""),
				params.patch as Partial<Omit<PluginAcpAgentRegistration, "id">>,
			);
			return undefined;
		case "host.acp.getAvailability":
			return await rt.acp.getAvailability(String(params.agentId ?? ""));
		case "host.acp.probeAgent":
			return await rt.acp.probeAgent(String(params.agentId ?? ""));
		case "host.acp.loginStart":
			return await rt.acp.loginStart(String(params.agentId ?? ""));
		case "host.acp.loginSubmit":
			return await rt.acp.loginSubmit(String(params.loginId ?? ""), String(params.code ?? ""));
		case "host.acp.loginCancel":
			await rt.acp.loginCancel(String(params.loginId ?? ""));
			return undefined;

		// projects & worktrees
		case "host.projects.listProjects":
			return await rt.projects.listProjects();
		case "host.projects.registerProject":
			return await rt.projects.registerProject(
				String(params.cwd ?? ""),
				typeof params.name === "string" ? params.name : undefined,
			);
		case "host.projects.unregisterProject":
			await rt.projects.unregisterProject(String(params.path ?? ""));
			return undefined;
		case "host.projects.listWorktrees":
			return await rt.projects.listWorktrees(
				typeof params.projectPath === "string" ? params.projectPath : undefined,
			);
		case "host.projects.createWorktree":
			return await rt.projects.createWorktree(
				String(params.projectPath ?? ""),
				typeof params.baseRef === "string" ? params.baseRef : undefined,
			);
		case "host.projects.removeWorktree":
			return await rt.projects.removeWorktree(
				String(params.path ?? ""),
				params.options as { force?: boolean; deleteBranch?: boolean } | undefined,
			);

		// terminals
		case "host.terminals.list":
			return await rt.terminals.list();
		case "host.terminals.get":
			return await rt.terminals.get(String(params.id ?? ""));
		case "host.terminals.readOutput":
			return await rt.terminals.readOutput(
				String(params.id ?? ""),
				typeof params.maxChars === "number" ? params.maxChars : undefined,
			);
		case "host.terminals.create":
			return await rt.terminals.create(params.options as Parameters<PluginTerminalsFacade["create"]>[0]);
		case "host.terminals.write":
			await rt.terminals.write(String(params.id ?? ""), String(params.data ?? ""));
			return undefined;
		case "host.terminals.kill":
			await rt.terminals.kill(String(params.id ?? ""));
			return undefined;

		// automations
		case "host.automations.list":
			return await rt.automations.list();
		case "host.automations.listRuns":
			return await rt.automations.listRuns(
				String(params.automationId ?? ""),
				typeof params.limit === "number" ? params.limit : undefined,
			);
		case "host.automations.save":
			return await rt.automations.save(params.draft as AutomationDraft);
		case "host.automations.remove":
			await rt.automations.remove(String(params.id ?? ""));
			return undefined;
		case "host.automations.runNow":
			return await rt.automations.runNow(String(params.id ?? ""));
		case "host.automations.cancelRun":
			return await rt.automations.cancelRun(String(params.runId ?? ""));

		// host utilities
		case "host.utility.listAgents":
			return await rt.host.listAgents();
		case "host.utility.revealPath":
			await rt.host.revealPath(String(params.path ?? ""));
			return undefined;

		default:
			throw new Error(`Unknown plugin host IPC method: ${method}`);
	}
}

/** 处理子进程发来的单向 `host.*` 事件通知。 */
export function dispatchWorkerHostEvent(event: string, rawPayload: unknown, cb: WorkerBridgeCallbacks): void {
	const payload = (typeof rawPayload === "object" && rawPayload !== null ? rawPayload : {}) as Record<
		string,
		unknown
	>;
	const pluginId = String(payload.pluginId ?? "");

	switch (event) {
		case "host.log": {
			const level = String(payload.level ?? "info");
			const message = String(payload.message ?? "");
			const scope = `plugin:${pluginId}`;
			if (level === "warn") {
				warnLog(scope, message, payload.details as Record<string, unknown> | undefined);
			} else if (level === "error") {
				errorLog(scope, message, payload.error);
			} else {
				infoLog(scope, message, payload.details as Record<string, unknown> | undefined);
			}
			return;
		}
		case "host.badge": {
			const state = cb.getPlugin(pluginId);
			if (state !== undefined) {
				state.badge = payload.badge as PluginBadge | undefined;
				cb.onChanged();
			}
			return;
		}
		case "host.changed": {
			cb.onChanged();
			return;
		}
		case "host.sessions.unsubscribeSession": {
			const rt = cb.getRuntime(pluginId);
			const subId = String(payload.subId ?? "");
			const unsub = rt?.subscriptions.get(subId);
			if (unsub !== undefined) {
				rt?.subscriptions.delete(subId);
				unsub();
			}
			return;
		}
		case "host.sessions.holdSession": {
			const rt = cb.getRuntime(pluginId);
			const sessionId = String(payload.sessionId ?? "");
			const holdId = String(payload.holdId ?? "");
			if (rt !== undefined && holdId.length > 0) {
				const release = rt.sessions.holdSession(sessionId);
				rt.holds.set(holdId, release);
			}
			return;
		}
		case "host.sessions.releaseHold": {
			const rt = cb.getRuntime(pluginId);
			const holdId = String(payload.holdId ?? "");
			const release = rt?.holds.get(holdId);
			if (release !== undefined) {
				rt?.holds.delete(holdId);
				release();
			}
			return;
		}
		case "host.agent.event": {
			const rt = cb.getRuntime(pluginId);
			const sessionId = String(payload.sessionId ?? "");
			const agentEvent = payload.event as ExternalAgentEvent | undefined;
			if (rt !== undefined && agentEvent !== undefined) {
				rt.agentSessionListeners.get(sessionId)?.(agentEvent);
			}
			return;
		}
		case "host.mcp.register": {
			const state = cb.getPlugin(pluginId);
			const rawTool = payload.tool as
				| {
						name?: string;
						description?: string;
						inputSchema?: Record<string, unknown>;
						annotations?: PluginMcpToolAnnotations;
						allowInAutomation?: boolean;
				  }
				| undefined;
			if (state === undefined || rawTool === undefined || typeof rawTool.name !== "string") {
				return;
			}
			const toolName = cb.sanitizeToolName(rawTool.name);
			if (toolName.length === 0) {
				return;
			}
			const annotations = {
				readOnlyHint: rawTool.annotations?.readOnlyHint === true,
				destructiveHint: rawTool.annotations?.destructiveHint === true,
				idempotentHint: rawTool.annotations?.idempotentHint === true,
				openWorldHint: rawTool.annotations?.openWorldHint === true,
			};
			const rawToolName = rawTool.name;
			const entry: RegisteredPluginMcpTool = {
				pluginId,
				name: toolName,
				description: rawTool.description ?? "",
				inputSchema: rawTool.inputSchema ?? { type: "object", properties: {} },
				annotations,
				allowInAutomation: rawTool.allowInAutomation === true && !annotations.destructiveHint,
				execute: (args) => cb.invokeWorkerMcpTool(pluginId, rawToolName, args),
			};
			state.mcpTools.set(toolName, entry);
			cb.onChanged();
			return;
		}
		case "host.mcp.unregister": {
			const state = cb.getPlugin(pluginId);
			const toolName = cb.sanitizeToolName(String(payload.name ?? ""));
			if (state?.mcpTools.delete(toolName)) {
				cb.onChanged();
			}
			return;
		}
		default:
			return;
	}
}
