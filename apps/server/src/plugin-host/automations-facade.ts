/**
 * 宿主插件的自动化调度受控门面。
 *
 * 复用 `AutomationService` 为声明了 `automations` 权限的插件提供定时/事件自动化读写与触发能力。
 */
import type { AutomationService } from "../automation-service.ts";
import { type PluginAutomationsFacade, PluginHostError, requirePluginPermission } from "./types.ts";

/** 未注入自动化门面时的安全空实现。 */
export const NOOP_AUTOMATIONS_FACADE: PluginAutomationsFacade = {
	list: async () => [],
	listRuns: async () => [],
	save: async () => {
		throw new PluginHostError("Automations facade is not configured on this host");
	},
	remove: async () => {
		throw new PluginHostError("Automations facade is not configured on this host");
	},
	runNow: async () => {
		throw new PluginHostError("Automations facade is not configured on this host");
	},
	cancelRun: async () => {
		throw new PluginHostError("Automations facade is not configured on this host");
	},
};

/** 为指定插件构造受 `automations` 权限保护的自动化调度门面。 */
export function createPluginAutomationsFacade(
	pluginId: string,
	permissions: ReadonlySet<string>,
	automations: Pick<
		AutomationService,
		"listSummaries" | "listRuns" | "save" | "remove" | "runNow" | "cancelRun"
	>,
): PluginAutomationsFacade {
	return {
		list: async () => {
			requirePluginPermission(pluginId, permissions, "automations");
			return automations.listSummaries();
		},
		listRuns: async (automationId, limit) => {
			requirePluginPermission(pluginId, permissions, "automations");
			return automations.listRuns(automationId, limit);
		},
		save: async (draft) => {
			requirePluginPermission(pluginId, permissions, "automations");
			return automations.save(draft);
		},
		remove: async (id) => {
			requirePluginPermission(pluginId, permissions, "automations");
			await automations.remove(id);
		},
		runNow: async (id) => {
			requirePluginPermission(pluginId, permissions, "automations");
			return automations.runNow(id);
		},
		cancelRun: async (runId) => {
			requirePluginPermission(pluginId, permissions, "automations");
			return automations.cancelRun(runId);
		},
	};
}
