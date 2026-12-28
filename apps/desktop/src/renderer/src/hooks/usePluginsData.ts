/**
 * 宿主插件数据源适配器：固定接本机 host runtime，与自动化数据源同构。
 *
 * 订阅 `store.pluginRevisionCount` 自动刷新侧栏入口、状态点与计数角标，并把宿主原生能力
 * （目录选择器、轻提示、项目与模型列表）通过 `PluginsDataSource` 注入给插件中心与沙箱容器。
 */
import type { PluginSummary } from "@facet/protocol";
import type { PluginsDataSource, ToastLevel } from "@facet/ui";
import { useEffect, useMemo, useState } from "react";
import { bridge } from "../bridge.ts";
import type { HostRuntime } from "../host-runtime.ts";
import type { ToastApi } from "../toast-provider.tsx";

function toToastLevel(tone?: "info" | "ok" | "warn" | "err"): ToastLevel {
	if (tone === "ok") return "success";
	if (tone === "warn") return "warning";
	if (tone === "err") return "error";
	return "info";
}

/** 返回本机插件数据源与实时同步的插件清单摘要。 */
export function usePluginsData(
	runtime: HostRuntime,
	toast: ToastApi,
): { data: PluginsDataSource; plugins: readonly PluginSummary[]; loaded: boolean } {
	const client = runtime.client;
	const [plugins, setPlugins] = useState<readonly PluginSummary[]>([]);
	const [loaded, setLoaded] = useState(false);

	const data = useMemo<PluginsDataSource>(() => {
		return {
			loadPlugins: () => client.listPlugins(),
			loadDetail: (pluginId) => client.getPluginDetail(pluginId),
			installPlugin: (source) => client.installPlugin(source),
			checkUpdates: () => client.checkPluginUpdates(),
			updatePlugin: (pluginId) => client.updatePlugin(pluginId),
			removePlugin: (pluginId) => client.removePlugin(pluginId),
			setEnabled: (pluginId, enabled) => client.setPluginEnabled(pluginId, enabled),
			setPinned: (pluginId, pinned) => client.setPluginPinned(pluginId, pinned),
			loadPageHtml: (pluginId, pageId) => client.getPluginPageHtml(pluginId, pageId),
			invokeRpc: (pluginId, method, params) => client.invokePluginRpc(pluginId, method, params),
			subscribe: (listener) => {
				let revision = client.store.pluginRevisionCount;
				return client.store.subscribe(() => {
					if (client.store.pluginRevisionCount === revision) {
						return;
					}
					revision = client.store.pluginRevisionCount;
					listener();
				});
			},
			pickFolder: () => bridge.pickDirectory(),
			loadProjects: () => client.listProjects(),
			loadModels: () => client.listAvailableModels(),
			showToast: (message, tone) => toast.show({ level: toToastLevel(tone), message }),
		};
	}, [client, toast]);

	useEffect(() => {
		let cancelled = false;
		const refresh = (): void => {
			if (runtime.getSnapshot().phase !== "ready") {
				return;
			}
			void data
				.loadPlugins()
				.then((list) => {
					if (!cancelled) {
						setPlugins(list);
						setLoaded(true);
					}
				})
				.catch(() => undefined);
		};
		refresh();
		const unsubscribePlugins = data.subscribe(refresh);
		const unsubscribeRuntime = runtime.subscribe(refresh);
		return () => {
			cancelled = true;
			unsubscribePlugins();
			unsubscribeRuntime();
		};
	}, [data, runtime]);

	return { data, plugins, loaded };
}
