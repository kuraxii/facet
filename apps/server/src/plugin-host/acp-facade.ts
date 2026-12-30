/**
 * 宿主插件 ACP 动态注册与运维门面。
 *
 * 维护 `agentId -> pluginId` 与 `loginId -> pluginId` 两张归属表，确保插件只能管理自己注册的
 * 后端及自己发起的登录会话；停用/卸载时通过 `state.cleanups` 自动注销并取消悬挂登录。
 */
import {
	type AcpAgentAdapter,
	type AcpAgentRuntime,
	type AcpDeclarativeAdapter,
	compileDeclarativeAcpAdapter,
} from "@facet/agent";
import { type AcpAgentProfile, isValidAgentIcon, PI_AGENT_ID } from "@facet/protocol";
import { warnLog } from "../log.ts";
import { errorText, type LoadedPlugin, type PluginAcpFacade, PluginHostError } from "./types.ts";

/** 创建 ACP 门面所需的共享宿主依赖。 */
export interface PluginAcpFacadeDeps {
	/** 宿主共享 ACP 运行时 */
	acpRuntime: AcpAgentRuntime | undefined;
	/** 动态注册的 ACP 后端归属表：`agentId -> pluginId` */
	agentOwners: Map<string, string>;
	/** 进行中的登录会话归属表：`loginId -> pluginId` */
	loginOwners: Map<string, string>;
	/** 后端注销前回调 */
	onAgentUnregistered: ((agentId: string) => void) | undefined;
	/** 变更广播回调 */
	onChanged: () => void;
}

function resolveRuntimeAdapter(
	raw: AcpDeclarativeAdapter | AcpAgentAdapter | undefined,
): AcpAgentAdapter | undefined {
	if (raw === undefined) {
		return undefined;
	}
	const candidate = raw as Record<string, unknown>;
	if (
		typeof candidate.isInteractiveRequest === "function" ||
		typeof candidate.extractPermissionWarning === "function" ||
		typeof candidate.normalizeToolUpdate === "function" ||
		typeof candidate.resolveCommand === "function" ||
		candidate.withheldCommands instanceof Set
	) {
		return raw as AcpAgentAdapter;
	}
	return compileDeclarativeAcpAdapter(raw as AcpDeclarativeAdapter);
}

/** 为指定插件构造受控的 ACP 门面。 */
export function createPluginAcpFacade(
	pluginId: string,
	state: LoadedPlugin,
	deps: PluginAcpFacadeDeps,
): PluginAcpFacade {
	const requireRuntime = (): AcpAgentRuntime => {
		if (deps.acpRuntime === undefined) {
			throw new PluginHostError("ACP runtime is not configured on this host");
		}
		return deps.acpRuntime;
	};
	const assertOwnedAgent = (agentId: string): AcpAgentRuntime => {
		const runtime = requireRuntime();
		if (deps.agentOwners.get(agentId) !== pluginId) {
			throw new PluginHostError(`ACP agent '${agentId}' is not registered by plugin '${pluginId}'`);
		}
		return runtime;
	};
	const assertOwnedLogin = (loginId: string): AcpAgentRuntime => {
		const runtime = requireRuntime();
		if (deps.loginOwners.get(loginId) !== pluginId) {
			throw new PluginHostError(`ACP login session '${loginId}' is not owned by plugin '${pluginId}'`);
		}
		return runtime;
	};
	return {
		registerAgent: async (reg) => {
			const runtime = requireRuntime();
			const agentId = typeof reg.id === "string" ? reg.id.trim() : "";
			if (agentId.length === 0 || agentId === PI_AGENT_ID) {
				throw new PluginHostError(`Invalid ACP agent id: ${String(reg.id)}`);
			}
			if (typeof reg.icon !== "string" || !isValidAgentIcon(reg.icon)) {
				throw new PluginHostError(`ACP agent '${agentId}' requires a valid 'icon'`);
			}
			const existingOwner = deps.agentOwners.get(agentId);
			if (existingOwner !== undefined && existingOwner !== pluginId) {
				throw new PluginHostError(
					`ACP agent '${agentId}' is already registered by plugin '${existingOwner}'`,
				);
			}
			const profile: AcpAgentProfile = {
				id: agentId,
				name: reg.name,
				icon: reg.icon.trim(),
				command: reg.command,
				args: [...reg.args],
				...(reg.env === undefined ? {} : { env: { ...reg.env } }),
				enabled: reg.enabled ?? true,
				...(reg.loginHint === undefined ? {} : { loginHint: reg.loginHint }),
			};
			let unregister: (() => void) | undefined;
			try {
				unregister = runtime.registerAgent({ profile, adapter: resolveRuntimeAdapter(reg.adapter) });
			} catch (error) {
				throw new PluginHostError(errorText(error));
			}
			deps.agentOwners.set(agentId, pluginId);
			let disposed = false;
			const dispose = async (): Promise<void> => {
				if (disposed) return;
				disposed = true;
				state.cleanups.delete(syncDispose);
				if (deps.agentOwners.get(agentId) === pluginId) {
					deps.agentOwners.delete(agentId);
				}
				try {
					deps.onAgentUnregistered?.(agentId);
				} catch (error) {
					warnLog("plugins", `onAgentUnregistered failed for '${agentId}'`, { error });
				}
				unregister?.();
				deps.onChanged();
			};
			const syncDispose = (): void => {
				void dispose();
			};
			state.cleanups.add(syncDispose);
			deps.onChanged();
			return dispose;
		},
		updateAgent: async (agentId, patch) => {
			const runtime = assertOwnedAgent(agentId);
			if ("icon" in patch && (typeof patch.icon !== "string" || !isValidAgentIcon(patch.icon))) {
				throw new PluginHostError(`ACP agent '${agentId}' requires a valid 'icon'`);
			}
			runtime.updateAgent(agentId, {
				...(patch.name === undefined ? {} : { name: patch.name }),
				...(patch.icon === undefined ? {} : { icon: patch.icon.trim() }),
				...(patch.command === undefined ? {} : { command: patch.command }),
				...(patch.args === undefined ? {} : { args: [...patch.args] }),
				...(patch.env === undefined ? {} : { env: { ...patch.env } }),
				...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
				...(patch.loginHint === undefined ? {} : { loginHint: patch.loginHint }),
				...("adapter" in patch ? { adapter: resolveRuntimeAdapter(patch.adapter) } : {}),
			});
			deps.onChanged();
		},
		getAvailability: async (agentId) => assertOwnedAgent(agentId).getAvailability(agentId),
		probeAgent: async (agentId) => await assertOwnedAgent(agentId).probeAgent(agentId),
		loginStart: async (agentId) => {
			const runtime = assertOwnedAgent(agentId);
			const result = await runtime.loginStart(agentId);
			deps.loginOwners.set(result.loginId, pluginId);
			const cleanupLogin = (): void => {
				if (deps.loginOwners.get(result.loginId) !== pluginId) {
					return;
				}
				deps.loginOwners.delete(result.loginId);
				state.cleanups.delete(cleanupLogin);
				try {
					runtime.loginCancel(result.loginId);
				} catch (error) {
					warnLog("plugins", `Failed to cancel login '${result.loginId}' during cleanup`, { error });
				}
			};
			state.cleanups.add(cleanupLogin);
			return result;
		},
		loginSubmit: async (loginId, code) => {
			const runtime = assertOwnedLogin(loginId);
			try {
				return await runtime.loginSubmit(loginId, code);
			} finally {
				deps.loginOwners.delete(loginId);
			}
		},
		loginCancel: async (loginId) => {
			const runtime = assertOwnedLogin(loginId);
			deps.loginOwners.delete(loginId);
			runtime.loginCancel(loginId);
		},
	};
}
