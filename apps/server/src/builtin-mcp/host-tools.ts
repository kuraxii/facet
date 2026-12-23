/**
 * 内置 MCP 的主机资源只读查询工具集。
 *
 * 为创建自动化任务或项目级 MCP 配置提供本机已登记项目、可用模型、代理后端与技能清单，
 * 全部工具均为只读（`readOnlyHint: true`），交互会话与自动化只读端点均可调用。
 */
import { PI_AGENT_ID } from "@facet/protocol";
import { type BuiltinMcpTool, errText, okJson, optionalBoolean, optionalNonEmptyString } from "./types.ts";

/** 构造主机资源只读查询工具集（项目、模型、代理后端、技能）。 */
export function createHostQueryTools(): readonly BuiltinMcpTool[] {
	return [
		{
			name: "list_projects",
			description:
				"List registered project directories on this Facet host. " +
				"Use this to discover exact `cwd` / `projectCwd` paths when creating automations or project-scoped MCP servers.",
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
				if (deps.sessionStore === undefined) {
					return errText("Projects are not available on this host.");
				}
				return okJson({ projects: deps.sessionStore.listProjects() });
			},
		},
		{
			name: "list_models",
			description:
				"List models on this Facet host together with the host default model and thinking level. " +
				"By default returns only models whose provider has configured credentials (`availableOnly: true`); " +
				"pass `availableOnly: false` to list the full model catalog.",
			inputSchema: {
				type: "object",
				properties: {
					availableOnly: {
						type: "boolean",
						description: "Return only models with configured credentials (default true).",
					},
					provider: {
						type: "string",
						description: "Optional provider id to filter the returned models (e.g. 'anthropic', 'openai').",
					},
				},
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			async execute(args, deps) {
				const availableOnly = optionalBoolean(args, "availableOnly") ?? true;
				const provider = optionalNonEmptyString(args, "provider");
				const rawModels = availableOnly
					? await deps.factory.availableModels()
					: deps.factory.models(provider);
				const models =
					availableOnly && provider !== undefined
						? rawModels.filter((item) => item.provider === provider)
						: rawModels;
				const defaults = deps.factory.agentDefaults();
				return okJson({
					models,
					defaults: {
						...(defaults.model === undefined ? {} : { model: defaults.model }),
						...(defaults.thinkingLevel === undefined ? {} : { thinkingLevel: defaults.thinkingLevel }),
					},
				});
			},
		},
		{
			name: "list_agents",
			description:
				"List available agent backends on this Facet host (built-in Pi and configured ACP agents with availability status). " +
				"Use the returned `id` as `agentId` when configuring an automation.",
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
				if (deps.acpRuntime === undefined) {
					return okJson({
						agents: [
							{
								id: PI_AGENT_ID,
								kind: "pi",
								name: "Pi",
								available: true,
								enabled: true,
								builtIn: true,
							},
						],
						profiles: [],
					});
				}
				return okJson({
					agents: deps.acpRuntime.registry.listAvailability(),
					profiles: deps.acpRuntime.registry.listProfiles(),
				});
			},
		},
		{
			name: "list_skills",
			description: "List discovered skills on this Facet host, including built-in and user skills.",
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
				return okJson({ skills: deps.factory.listSkills() });
			},
		},
	];
}
