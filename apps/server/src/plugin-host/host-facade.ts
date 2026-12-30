/**
 * 宿主插件的通用主机工具门面。
 *
 * 提供只读代理后端枚举（Pi + 已注册 ACP）以及受 `host` 权限保护的系统文件管理器定位能力。
 */
import type { AcpAgentRuntime } from "@facet/agent";
import { PI_AGENT_ID } from "@facet/protocol";
import { revealInFileManager } from "../reveal.ts";
import { PluginHostError, type PluginHostUtilityFacade, requirePluginPermission } from "./types.ts";

/** 未注入宿主工具门面时的安全空实现。 */
export const NOOP_HOST_FACADE: PluginHostUtilityFacade = {
	listAgents: async () => [
		{
			id: PI_AGENT_ID,
			kind: "pi",
			name: "Pi",
			available: true,
			enabled: true,
			builtIn: true,
		},
	],
	revealPath: async () => {
		throw new PluginHostError("Host utility facade is not configured on this host");
	},
};

/** 为指定插件构造通用主机工具门面。 */
export function createPluginHostUtilityFacade(
	pluginId: string,
	permissions: ReadonlySet<string>,
	deps: {
		acpRuntime?: AcpAgentRuntime;
		revealImpl?: (path: string) => Promise<void>;
	},
): PluginHostUtilityFacade {
	const reveal = deps.revealImpl ?? revealInFileManager;
	return {
		listAgents: async () => {
			if (deps.acpRuntime === undefined) {
				return await NOOP_HOST_FACADE.listAgents();
			}
			return deps.acpRuntime.registry.listAvailability();
		},
		revealPath: async (targetPath) => {
			requirePluginPermission(pluginId, permissions, "host");
			await reveal(targetPath);
		},
	};
}
