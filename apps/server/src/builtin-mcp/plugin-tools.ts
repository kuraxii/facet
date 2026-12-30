/**
 * 内置 MCP 的宿主插件治理工具集。
 *
 * 复用 `PluginHost` 提供插件清单查询、详情读取、启停切换与更新/热重载能力，
 * 并一并返回每个插件当前向内置 MCP 注册的动态工具清单。
 */
import { type BuiltinMcpTool, errText, okJson, optionalBoolean, optionalNonEmptyString } from "./types.ts";

/** 构造宿主插件治理领域的全部内置 MCP 工具。 */
export function createPluginTools(): readonly BuiltinMcpTool[] {
	return [
		{
			name: "list_plugins",
			description:
				"List installed Facet host plugins with their enabled/error status, version, update availability, and registered MCP tool names.",
			inputSchema: {
				type: "object",
				properties: {},
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			async execute(_args, deps) {
				if (deps.plugins === undefined) {
					return errText("Plugins are not available on this host.");
				}
				const pluginsHost = deps.plugins;
				const plugins = pluginsHost.listPlugins().map((plugin) => ({
					...plugin,
					mcpTools: pluginsHost.listPluginMcpToolNames(plugin.id),
				}));
				return okJson({ plugins });
			},
		},
		{
			name: "get_plugin_detail",
			description:
				"Get detailed metadata, permissions, install path, README, and registered MCP tools for a specific Facet plugin.",
			inputSchema: {
				type: "object",
				properties: {
					pluginId: { type: "string", description: "Installed plugin id (e.g. 'facet-im')." },
				},
				required: ["pluginId"],
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			async execute(args, deps) {
				if (deps.plugins === undefined) {
					return errText("Plugins are not available on this host.");
				}
				const pluginId = optionalNonEmptyString(args, "pluginId");
				if (pluginId === undefined) {
					return errText("pluginId is required.");
				}
				try {
					const detail = await deps.plugins.getPluginDetail(pluginId);
					return okJson({
						...detail,
						mcpTools: deps.plugins.listPluginMcpToolNames(pluginId),
					});
				} catch (error) {
					return errText(error instanceof Error ? error.message : String(error));
				}
			},
		},
		{
			name: "toggle_plugin",
			description: "Enable or disable an installed Facet host plugin.",
			inputSchema: {
				type: "object",
				properties: {
					pluginId: { type: "string", description: "Installed plugin id." },
					enabled: { type: "boolean", description: "Target enabled state." },
				},
				required: ["pluginId", "enabled"],
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			async execute(args, deps) {
				if (deps.plugins === undefined) {
					return errText("Plugins are not available on this host.");
				}
				const pluginId = optionalNonEmptyString(args, "pluginId");
				const enabled = optionalBoolean(args, "enabled");
				if (pluginId === undefined || enabled === undefined) {
					return errText("pluginId and enabled are required.");
				}
				try {
					const result = await deps.plugins.setPluginEnabled(pluginId, enabled);
					return okJson({
						plugin: result.plugin,
						mcpTools: deps.plugins.listPluginMcpToolNames(pluginId),
					});
				} catch (error) {
					return errText(error instanceof Error ? error.message : String(error));
				}
			},
		},
		{
			name: "reload_plugin",
			description:
				"Hot-reload a local Facet plugin or update a remote (Git / GitHub Release) plugin to its latest version.",
			inputSchema: {
				type: "object",
				properties: {
					pluginId: { type: "string", description: "Installed plugin id to reload or update." },
				},
				required: ["pluginId"],
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: true,
			},
			async execute(args, deps) {
				if (deps.plugins === undefined) {
					return errText("Plugins are not available on this host.");
				}
				const pluginId = optionalNonEmptyString(args, "pluginId");
				if (pluginId === undefined) {
					return errText("pluginId is required.");
				}
				try {
					const result = await deps.plugins.updatePlugin(pluginId);
					return okJson({
						plugin: result.plugin,
						updatedIds: result.updatedIds,
						mcpTools: deps.plugins.listPluginMcpToolNames(pluginId),
					});
				} catch (error) {
					return errText(error instanceof Error ? error.message : String(error));
				}
			},
		},
	];
}
