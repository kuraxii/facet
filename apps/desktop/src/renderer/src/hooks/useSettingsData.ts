/**
 * 设置页数据源适配器（按指定 `HostRuntime` 路由 RPC）。
 */
import type { SettingsDataSource } from "@facet/ui";
import { useMemo } from "react";
import { bridge } from "../bridge.ts";
import type { HostRuntime } from "../host-runtime.ts";

/** 为指定主机运行时生成设置页数据源。 */
export function useSettingsData(
	runtime: HostRuntime,
	onAgentsChanged: () => void,
	onDefaultsChanged?: () => void,
): SettingsDataSource {
	const client = runtime.client;
	return useMemo<SettingsDataSource>(() => {
		const activeLogins = new Set<string>();
		return {
			loadSettings: () => client.getSettings(),
			saveSettings: (next) => client.saveSettings(next),
			loadAgentsPrompt: () => client.getAgentsPrompt(),
			saveAgentsPrompt: (content) => client.setAgentsPrompt(content),
			syncAgentsPromptToPi: (content) => client.syncAgentsPromptToPi(content),
			loadAppendPrompt: () => client.getAppendPrompt(),
			saveAppendPrompt: (content) => client.setAppendPrompt(content),
			loadTerminalProfiles: () => client.listTerminalProfiles(),
			loadSkills: () => client.listSkills(),
			loadPackages: () => client.listPackages(),
			installPackage: (source) => client.installPackage(source),
			removePackage: (source) => client.removePackage(source),
			updatePackages: (source) => client.updatePackages(source),
			loadProviders: () => client.listProviders(),
			loadModels: () => client.listModels(),
			saveCredential: (providerId, apiKey) =>
				client.saveCredential(providerId, apiKey).then(async (providers) => {
					await runtime.refreshCatalog();
					return providers;
				}),
			deleteCredential: (providerId) =>
				client.deleteCredential(providerId).then(async (providers) => {
					await runtime.refreshCatalog();
					return providers;
				}),
			providerLogin: (providerId) => client.store.providerLogin(providerId),
			subscribeProviderLogin: (listener) =>
				client.store.subscribe(() => {
					let newlyDone = false;
					for (const providerId of [...activeLogins]) {
						const status = client.store.providerLogin(providerId)?.status;
						if (status === "done") {
							activeLogins.delete(providerId);
							newlyDone = true;
						} else if (status === "failed" || status === "cancelled") {
							activeLogins.delete(providerId);
						}
					}
					if (newlyDone) {
						void runtime.refreshCatalog();
					}
					listener();
				}),
			startProviderLogin: (providerId, authType) => {
				activeLogins.add(providerId);
				return client.startProviderLogin(providerId, authType);
			},
			respondProviderLogin: (loginId, promptId, value) =>
				client.respondProviderLogin(loginId, promptId, value),
			cancelProviderLogin: (loginId) => client.cancelProviderLogin(loginId),
			fetchProviderModels: (input) => client.fetchProviderModels(input),
			listCustomProviders: () => client.listCustomProviders(),
			saveCustomProvider: (provider) =>
				client.saveCustomProvider(provider).then(async (providers) => {
					await runtime.refreshCatalog();
					onDefaultsChanged?.();
					return providers;
				}),
			removeCustomProvider: (providerId) =>
				client.removeCustomProvider(providerId).then(async (providers) => {
					await runtime.refreshCatalog();
					onDefaultsChanged?.();
					return providers;
				}),
			testModel: (model) => client.testModel(model),
			loadAgentDefaults: () => client.getAgentDefaults(),
			saveAgentDefaults: (patch) =>
				client.setAgentDefaults(patch).then((defaults) => {
					onDefaultsChanged?.();
					return defaults;
				}),
			diagnostics: () => client.diagnostics(),
			saveText: (suggestedName, text) => bridge.saveText(suggestedName, text),
			loadAgents: () => client.listAgents(),
			probeAgent: (agentId) =>
				client.probeAgent(agentId).then((agent) => {
					onAgentsChanged();
					return agent;
				}),
			acpLoginStart: (agentId) => client.acpLoginStart(agentId),
			acpLoginSubmit: (loginId, code) =>
				client.acpLoginSubmit(loginId, code).then((agent) => {
					onAgentsChanged();
					return agent;
				}),
			acpLoginCancel: (loginId) => client.acpLoginCancel(loginId),
			loadMcpConfig: (cwd) => client.getMcpConfig(cwd),
			saveMcpServer: (input) => client.saveMcpServer(input),
			setMcpProjectOverride: (cwd, name, patch) => client.setMcpProjectOverride(cwd, name, patch),
			removeMcpServer: (name, options) => client.removeMcpServer(name, options),
			probeMcpServer: (name, cwd) => client.probeMcpServer(name, cwd),
			importMcpServers: (input) => client.importMcpServers(input),
			mcpOAuthStart: (name, cwd) => client.mcpOAuthStart(name, cwd),
			mcpOAuthStatus: (loginId) => client.mcpOAuthStatus(loginId),
			mcpOAuthSubmitRedirect: (loginId, redirectUrl) => client.mcpOAuthSubmitRedirect(loginId, redirectUrl),
			mcpOAuthCancel: (loginId) => client.mcpOAuthCancel(loginId),
			mcpOAuthLogout: (name, cwd) => client.mcpOAuthLogout(name, cwd),
		};
	}, [client, onAgentsChanged, onDefaultsChanged, runtime]);
}
