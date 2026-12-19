/**
 * 自动化页的数据源适配器：固定接本机 host runtime。
 *
 * 「自动化」属于设置页的应用组，不随设置页的主机下拉切换：只管理本机，请求与订阅都走本机
 * host runtime。`subscribe` 只在自动化变化的版本号变了时通知，其他会话/模型推送不惊动重取。
 */
import type { AutomationsDataSource } from "@facet/ui";
import { useMemo } from "react";
import { bridge } from "../bridge.ts";
import type { HostRuntime } from "../host-runtime.ts";

/** 为本机运行时生成自动化页数据源。 */
export function useAutomationsData(runtime: HostRuntime): AutomationsDataSource {
	const client = runtime.client;
	return useMemo<AutomationsDataSource>(() => {
		return {
			loadAutomations: () => client.listAutomations(),
			exportJson: () => client.exportAutomations(),
			importJson: (json) => client.importAutomations(json),
			saveText: (suggestedName, text) => bridge.saveText(suggestedName, text),
			loadAgents: async () => (await client.listAgents()).agents,
			loadProviders: () => client.listProviders(),
			loadProjects: () => client.listProjects(),
			pickFolder: () => bridge.pickDirectory(),
			addProject: async (path) => (await client.addProject(path)).path,
			loadSettings: () => client.getAutomationSettings(),
			saveSettings: (settings) => client.saveAutomationSettings(settings),
			loadRuns: (automationId, limit) => client.listAutomationRuns(automationId, limit),
			saveAutomation: (draft) => client.saveAutomation(draft),
			removeAutomation: (id) => client.removeAutomation(id),
			runNow: (id) => client.runAutomationNow(id),
			cancelRun: (runId) => client.cancelAutomationRun(runId),
			subscribe: (listener) => {
				let revision = client.store.automationRevisionCount;
				return client.store.subscribe(() => {
					if (client.store.automationRevisionCount === revision) {
						return;
					}
					revision = client.store.automationRevisionCount;
					listener();
				});
			},
			loadModels: () => client.listModels(),
		};
	}, [client]);
}
