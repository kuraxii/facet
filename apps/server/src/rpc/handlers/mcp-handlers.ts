/**
 * MCP 服务器管理、项目信任确认与 OAuth 授权请求处理器。
 *
 * 将跨边界 `mcp.*` 与 `getProjectTrust`/`setProjectTrust` 请求分发给 `PiAgentFactory`，
 * 对传入的项目目录统一经 `resolveProjectDirectory` 规范化与目录校验。
 */
import type { RequestResults } from "@facet/protocol";
import { RequestError, type RpcContext } from "../context.ts";
import type { RequestHandlerMap } from "../gateway.ts";
import { resolveProjectDirectory } from "../helpers.ts";

/** MCP 域负责的方法。 */
type McpMethod =
	| "getMcpConfig"
	| "saveMcpServer"
	| "setMcpProjectOverride"
	| "removeMcpServer"
	| "probeMcpServer"
	| "importMcpServers"
	| "getProjectTrust"
	| "setProjectTrust"
	| "mcpOAuthStart"
	| "mcpOAuthStatus"
	| "mcpOAuthSubmitRedirect"
	| "mcpOAuthCancel"
	| "mcpOAuthLogout";

async function resolveOptionalCwd(cwd: string | undefined): Promise<string | undefined> {
	if (cwd === undefined || cwd.trim().length === 0) {
		return undefined;
	}
	return await resolveProjectDirectory(cwd);
}

async function runWithBadParams<T>(work: Promise<T> | (() => T)): Promise<T> {
	try {
		return typeof work === "function" ? work() : await work;
	} catch (error) {
		if (error instanceof RequestError) {
			throw error;
		}
		throw new RequestError("bad_params", error instanceof Error ? error.message : String(error));
	}
}

export const mcpHandlers: Pick<RequestHandlerMap, McpMethod> = {
	getMcpConfig: async (params, context: RpcContext): Promise<RequestResults["getMcpConfig"]> => {
		const cwd = await resolveOptionalCwd(params.cwd);
		return context.factory.getMcpConfig(cwd);
	},

	saveMcpServer: async (params, context: RpcContext): Promise<RequestResults["saveMcpServer"]> => {
		const cwd = await resolveOptionalCwd(params.cwd);
		return await runWithBadParams(
			context.factory.saveMcpServer({
				name: params.name,
				config: params.config,
				scope: params.scope,
				cwd,
				previousName: params.previousName,
			}),
		);
	},

	setMcpProjectOverride: async (
		params,
		context: RpcContext,
	): Promise<RequestResults["setMcpProjectOverride"]> => {
		const cwd = await resolveProjectDirectory(params.cwd);
		return await runWithBadParams(
			context.factory.setMcpProjectOverride({
				cwd,
				name: params.name,
				patch: params.patch,
			}),
		);
	},

	removeMcpServer: async (params, context: RpcContext): Promise<RequestResults["removeMcpServer"]> => {
		const cwd = await resolveOptionalCwd(params.cwd);
		return await runWithBadParams(
			context.factory.removeMcpServer({
				name: params.name,
				scope: params.scope,
				cwd,
			}),
		);
	},

	probeMcpServer: async (params, context: RpcContext): Promise<RequestResults["probeMcpServer"]> => {
		const cwd = await resolveOptionalCwd(params.cwd);
		return await runWithBadParams(
			context.factory.probeMcpServer({
				name: params.name,
				cwd,
			}),
		);
	},

	importMcpServers: async (params, context: RpcContext): Promise<RequestResults["importMcpServers"]> => {
		const cwd = await resolveOptionalCwd(params.cwd);
		return await runWithBadParams(
			context.factory.importMcpServers({
				jsonText: params.jsonText,
				scope: params.scope,
				cwd,
				overwrite: params.overwrite,
			}),
		);
	},

	getProjectTrust: async (params, context: RpcContext): Promise<RequestResults["getProjectTrust"]> => {
		const cwd = await resolveProjectDirectory(params.cwd);
		return context.factory.getProjectTrust(cwd);
	},

	setProjectTrust: async (params, context: RpcContext): Promise<RequestResults["setProjectTrust"]> => {
		const cwd = await resolveProjectDirectory(params.cwd);
		return context.factory.setProjectTrust(cwd, params.trusted);
	},

	mcpOAuthStart: async (params, context: RpcContext): Promise<RequestResults["mcpOAuthStart"]> => {
		const cwd = await resolveOptionalCwd(params.cwd);
		return await runWithBadParams(
			context.factory.mcpOAuthStart({
				name: params.name,
				cwd,
			}),
		);
	},

	mcpOAuthStatus: (params, context: RpcContext): RequestResults["mcpOAuthStatus"] => {
		try {
			return context.factory.mcpOAuthStatus(params.loginId);
		} catch (error) {
			throw new RequestError("bad_params", error instanceof Error ? error.message : String(error));
		}
	},

	mcpOAuthSubmitRedirect: async (
		params,
		context: RpcContext,
	): Promise<RequestResults["mcpOAuthSubmitRedirect"]> => {
		return await runWithBadParams(context.factory.mcpOAuthSubmitRedirect(params.loginId, params.redirectUrl));
	},

	mcpOAuthCancel: (params, context: RpcContext): RequestResults["mcpOAuthCancel"] => ({
		cancelled: context.factory.mcpOAuthCancel(params.loginId),
	}),

	mcpOAuthLogout: async (params, context: RpcContext): Promise<RequestResults["mcpOAuthLogout"]> => {
		const cwd = await resolveOptionalCwd(params.cwd);
		return await runWithBadParams(
			context.factory.mcpOAuthLogout({
				name: params.name,
				cwd,
			}),
		);
	},
};
