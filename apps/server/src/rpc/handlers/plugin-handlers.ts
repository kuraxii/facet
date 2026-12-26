/**
 * 宿主插件域的 RPC 请求处理器。
 *
 * 参数形状已由协议生成守卫校验；这里仅路由到 `PluginHost` 并将业务错误翻译为 `rejected`。
 */
import type { RequestResults } from "@facet/protocol";
import { type PluginHost, PluginHostError } from "../../plugin-host.ts";
import { RequestError, type RpcContext } from "../context.ts";
import type { RequestHandlerMap } from "../gateway.ts";

/** 插件域负责的方法集合。 */
type PluginMethod =
	| "listPlugins"
	| "getPluginDetail"
	| "installPlugin"
	| "checkPluginUpdates"
	| "updatePlugin"
	| "removePlugin"
	| "setPluginEnabled"
	| "setPluginPinned"
	| "getPluginPageHtml"
	| "invokePluginRpc";

function hostOf(context: RpcContext): PluginHost {
	if (context.plugins === undefined) {
		throw new RequestError("rejected", "Plugins are not available on this host");
	}
	return context.plugins;
}

async function translateAsync<T>(work: () => Promise<T>): Promise<T> {
	try {
		return await work();
	} catch (error) {
		if (error instanceof PluginHostError) {
			throw new RequestError("rejected", error.message);
		}
		throw error;
	}
}

export const pluginHandlers: Pick<RequestHandlerMap, PluginMethod> = {
	listPlugins: (_params, context): RequestResults["listPlugins"] => ({
		plugins: hostOf(context).listPlugins(),
	}),

	getPluginDetail: (params, context): Promise<RequestResults["getPluginDetail"]> =>
		translateAsync(() => hostOf(context).getPluginDetail(params.pluginId)),

	installPlugin: (params, context): Promise<RequestResults["installPlugin"]> =>
		translateAsync(() => hostOf(context).installPlugin(params.source)),

	checkPluginUpdates: async (_params, context): Promise<RequestResults["checkPluginUpdates"]> => ({
		plugins: await translateAsync(() => hostOf(context).checkPluginUpdates()),
	}),

	updatePlugin: (params, context): Promise<RequestResults["updatePlugin"]> =>
		translateAsync(() => hostOf(context).updatePlugin(params.pluginId)),

	removePlugin: async (params, context): Promise<RequestResults["removePlugin"]> => ({
		plugins: await translateAsync(() => hostOf(context).removePlugin(params.pluginId)),
	}),

	setPluginEnabled: (params, context): Promise<RequestResults["setPluginEnabled"]> =>
		translateAsync(() => hostOf(context).setPluginEnabled(params.pluginId, params.enabled)),

	setPluginPinned: (params, context): Promise<RequestResults["setPluginPinned"]> =>
		translateAsync(() => hostOf(context).setPluginPinned(params.pluginId, params.pinned)),

	getPluginPageHtml: (params, context): Promise<RequestResults["getPluginPageHtml"]> =>
		translateAsync(() => hostOf(context).getPluginPageHtml(params.pluginId, params.pageId)),

	invokePluginRpc: async (params, context): Promise<RequestResults["invokePluginRpc"]> => ({
		data: await translateAsync(() =>
			hostOf(context).invokePluginRpc(params.pluginId, params.method, params.params),
		),
	}),
};
