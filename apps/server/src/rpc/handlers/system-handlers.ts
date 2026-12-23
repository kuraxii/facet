/**
 * 主机系统域的请求处理器：模型与凭证、文件与 git、设置与诊断。
 *
 * 参数形状已由生成物校验，这里只处理语义：目录必须存在且在项目根内。
 */
import { type CustomProviderEntry, fetchUpstreamModels } from "@facet/agent";
import { type CustomProviderInfo, PROTOCOL_VERSION, type RequestResults } from "@facet/protocol";
import { buildDiagnostics } from "../../diagnostics.ts";
import { listDirectory, readTextFile, writeTextFile } from "../../files.ts";
import { gitAmendCommit, gitCreateCommit, gitPush } from "../../git.ts";
import { gitBranches, gitCheckoutBranch } from "../../git-worktree.ts";
import { getLogFilePath } from "../../log.ts";
import { revealInFileManager } from "../../reveal.ts";
import { RequestError } from "../context.ts";
import type { RequestHandlerMap } from "../gateway.ts";
import { asFileError, resolveProjectDirectory } from "../helpers.ts";
import { normalizeProviderInput } from "../provider-input.ts";
import { syncProviderModels } from "../provider-model-sync.ts";

/** 系统域负责的方法。 */
type SystemMethod =
	| "models"
	| "availableModels"
	| "providers"
	| "listSkills"
	| "listPackages"
	| "installPackage"
	| "removePackage"
	| "updatePackages"
	| "listDirectory"
	| "readFile"
	| "writeFile"
	| "gitStatus"
	| "gitDiff"
	| "gitCreateCommit"
	| "gitAmendCommit"
	| "gitPush"
	| "gitBranches"
	| "gitCheckout"
	| "gitCommits"
	| "gitCommit"
	| "gitCommitDiff"
	| "revealPath"
	| "getSettings"
	| "updateSettings"
	| "getAgentsPrompt"
	| "setAgentsPrompt"
	| "syncAgentsPromptToPi"
	| "getAppendPrompt"
	| "setAppendPrompt"
	| "getAgentDefaults"
	| "setAgentDefaults"
	| "saveCredential"
	| "deleteCredential"
	| "providerLoginStart"
	| "providerLoginRespond"
	| "providerLoginCancel"
	| "diagnostics"
	| "testModel"
	| "listCustomProviders"
	| "fetchProviderModels"
	| "saveCustomProvider"
	| "removeCustomProvider";

/**
 * 自定义提供方清单。
 *
 * 工厂那边的 `models` 是只读数组，线格式里是可写的；两者元素相同，只差数组的只读修饰。
 * 这里逐层复制一份，界面拿到的是自己的副本，不会回写工厂的缓存。
 */
function customProviderList(providers: readonly CustomProviderEntry[]): CustomProviderInfo[] {
	return providers.map((provider) => ({
		...provider,
		models: provider.models.map((model) => ({ ...model })),
	}));
}

export const systemHandlers: Pick<RequestHandlerMap, SystemMethod> = {
	models: (params, context): RequestResults["models"] => ({
		models: context.factory.models(params.providerId),
	}),

	availableModels: async (_params, context): Promise<RequestResults["availableModels"]> => ({
		models: await context.factory.availableModels(),
	}),

	providers: (_params, context): RequestResults["providers"] => ({
		providers: context.factory.providers(),
	}),

	listSkills: (_params, context): RequestResults["listSkills"] => ({
		skills: context.factory.listSkills(),
	}),

	listPackages: async (_params, context): Promise<RequestResults["listPackages"]> => {
		try {
			return await context.factory.listPackages();
		} catch (error) {
			throw new RequestError("rejected", error instanceof Error ? error.message : String(error));
		}
	},

	installPackage: async (params, context): Promise<RequestResults["installPackage"]> => {
		try {
			return await context.factory.installPackage(params.source);
		} catch (error) {
			throw new RequestError("rejected", error instanceof Error ? error.message : String(error));
		}
	},

	removePackage: async (params, context): Promise<RequestResults["removePackage"]> => {
		try {
			return await context.factory.removePackage(params.source);
		} catch (error) {
			throw new RequestError("rejected", error instanceof Error ? error.message : String(error));
		}
	},

	updatePackages: async (params, context): Promise<RequestResults["updatePackages"]> => {
		try {
			return await context.factory.updatePackages(params.source);
		} catch (error) {
			throw new RequestError("rejected", error instanceof Error ? error.message : String(error));
		}
	},

	listDirectory: async (params): Promise<RequestResults["listDirectory"]> => {
		const cwd = await resolveProjectDirectory(params.cwd);
		return { entries: await asFileError(listDirectory(cwd, params.path)) };
	},

	readFile: async (params): Promise<RequestResults["readFile"]> => {
		const cwd = await resolveProjectDirectory(params.cwd);
		return await asFileError(readTextFile(cwd, params.path));
	},

	writeFile: async (params): Promise<RequestResults["writeFile"]> => {
		const cwd = await resolveProjectDirectory(params.cwd);
		return await asFileError(writeTextFile(cwd, params.path, params.content, params.expectedRevision));
	},

	gitStatus: async (params, context): Promise<RequestResults["gitStatus"]> =>
		await context.gitRefresh.status(await resolveProjectDirectory(params.cwd), {
			force: params.force === true,
			...(params.scope === undefined ? {} : { scope: params.scope }),
		}),

	gitDiff: async (params, context): Promise<RequestResults["gitDiff"]> =>
		await context.gitRefresh.diff(
			await resolveProjectDirectory(params.cwd),
			params.path,
			params.untracked === true,
			params.scope,
		),

	gitCreateCommit: async (params): Promise<RequestResults["gitCreateCommit"]> => {
		const cwd = await resolveProjectDirectory(params.cwd);
		await gitCreateCommit(cwd, params.message, params.includeUnstaged);
		return {};
	},

	gitAmendCommit: async (params): Promise<RequestResults["gitAmendCommit"]> => {
		const cwd = await resolveProjectDirectory(params.cwd);
		await gitAmendCommit(cwd);
		return {};
	},

	gitPush: async (params): Promise<RequestResults["gitPush"]> => {
		const cwd = await resolveProjectDirectory(params.cwd);
		await gitPush(cwd);
		return {};
	},

	gitBranches: async (params): Promise<RequestResults["gitBranches"]> =>
		await gitBranches(await resolveProjectDirectory(params.cwd)),

	gitCheckout: async (params): Promise<RequestResults["gitCheckout"]> =>
		await gitCheckoutBranch(await resolveProjectDirectory(params.cwd), params.branch),

	gitCommits: async (params, context): Promise<RequestResults["gitCommits"]> =>
		await context.gitRefresh.commits(await resolveProjectDirectory(params.cwd), {
			force: params.force === true,
			...(params.limit === undefined ? {} : { limit: params.limit }),
			...(params.skip === undefined ? {} : { skip: params.skip }),
		}),

	gitCommit: async (params, context): Promise<RequestResults["gitCommit"]> =>
		await context.gitRefresh.commit(await resolveProjectDirectory(params.cwd), params.sha),

	gitCommitDiff: async (params, context): Promise<RequestResults["gitCommitDiff"]> =>
		await context.gitRefresh.commitDiff(
			await resolveProjectDirectory(params.cwd),
			params.sha,
			params.path,
			params.oldPath,
		),

	// 目录由端点指定（会话所在的工作目录），不查项目登记：没添加成项目的目录也要能打开
	revealPath: async (params): Promise<RequestResults["revealPath"]> => {
		await revealInFileManager(params.path);
		return {};
	},

	getSettings: (_params, context): RequestResults["getSettings"] => ({
		settings: context.settingsStore.get(),
	}),

	/**
	 * 保存设置。
	 *
	 * 保留天数决定「已收起多少天后自动归档」，改小之后可能有会话立刻超期，所以存盘后立刻扫
	 * 一次：用户改完就生效，不必等下一次每日扫描。
	 */
	updateSettings: async (params, context): Promise<RequestResults["updateSettings"]> => {
		const before = context.settingsStore.get();
		const settings = await context.settingsStore.save(params.settings);
		if (settings.session.retentionDays !== before.session.retentionDays) {
			context.sweepSessions();
		}
		return { settings };
	},

	getAgentsPrompt: async (_params, context): Promise<RequestResults["getAgentsPrompt"]> => ({
		content: await context.factory.readAgentsPrompt(),
		path: context.factory.agentsPromptFile,
		defaultContent: context.factory.defaultAgentsPrompt,
		piInstalled: context.factory.piInstalled,
	}),

	setAgentsPrompt: async (params, context): Promise<RequestResults["setAgentsPrompt"]> => ({
		content: await context.factory.saveAgentsPrompt(params.content),
		path: context.factory.agentsPromptFile,
	}),

	syncAgentsPromptToPi: async (params, context): Promise<RequestResults["syncAgentsPromptToPi"]> => ({
		path: await context.factory.syncAgentsPromptToPi(params.content),
	}),

	getAppendPrompt: async (_params, context): Promise<RequestResults["getAppendPrompt"]> => ({
		content: await context.factory.readAppendPrompt(),
		path: context.factory.appendPromptFile,
		defaultContent: context.factory.defaultAppendPrompt,
	}),

	setAppendPrompt: async (params, context): Promise<RequestResults["setAppendPrompt"]> => ({
		content: await context.factory.saveAppendPrompt(params.content),
		path: context.factory.appendPromptFile,
	}),

	getAgentDefaults: (_params, context): RequestResults["getAgentDefaults"] => context.factory.agentDefaults(),

	// 写的是 pi 自己的设置，落盘之后再把实际生效的值读回来，界面不用猜
	setAgentDefaults: async (params, context): Promise<RequestResults["setAgentDefaults"]> => {
		await context.factory.setAgentDefaults({
			...(params.model === undefined ? {} : { model: params.model }),
			...(params.thinkingLevel === undefined ? {} : { thinkingLevel: params.thinkingLevel }),
			...(params.autoCompaction === undefined ? {} : { autoCompaction: params.autoCompaction }),
		});
		return context.factory.agentDefaults();
	},

	saveCredential: async (params, context): Promise<RequestResults["saveCredential"]> => {
		await context.factory.saveCredential(params.providerId, params.apiKey);
		return { providers: context.factory.providers() };
	},

	deleteCredential: async (params, context): Promise<RequestResults["deleteCredential"]> => {
		await context.factory.deleteCredential(params.providerId);
		return { providers: context.factory.providers() };
	},

	// 登录的进展从模型通道推给所有端，这里只把这一次登录开起来
	providerLoginStart: (params, context): RequestResults["providerLoginStart"] => {
		return context.factory.startProviderLogin(params.providerId, params.authType ?? "api_key");
	},

	providerLoginRespond: (params, context): RequestResults["providerLoginRespond"] => {
		return {
			accepted: context.factory.respondProviderLogin(params.loginId, params.promptId, params.value),
		};
	},

	providerLoginCancel: (params, context): RequestResults["providerLoginCancel"] => {
		return { cancelled: context.factory.cancelProviderLogin(params.loginId) };
	},

	diagnostics: async (_params, context): Promise<RequestResults["diagnostics"]> => {
		const settings = context.settingsStore.get();
		return {
			text: await buildDiagnostics({
				protocolVersion: PROTOCOL_VERSION,
				hostId: context.hostId,
				hostSource: context.hostSource,
				hostName: context.config.hostName,
				agentDir: context.factory.agentDir,
				dataDir: context.config.dataDir,
				serverLog: getLogFilePath(),
				sessionDir: context.factory.sessionDir,
				sessionCount: context.sessionStore.list().length,
				providers: context.factory.providers(),
				settings,
				now: Date.now(),
			}),
		};
	},

	testModel: async (params, context): Promise<RequestResults["testModel"]> =>
		await context.factory.testModel({ provider: params.provider, id: params.id }),

	listCustomProviders: async (_params, context): Promise<RequestResults["listCustomProviders"]> => ({
		providers: customProviderList(await context.factory.customProviders()),
	}),

	// 界面把输入框里的密钥带过来；没带就按这个提供方此刻能用的认证去解析
	fetchProviderModels: async (params, context): Promise<RequestResults["fetchProviderModels"]> => {
		const typed = params.apiKey?.trim();
		const auth =
			typed !== undefined && typed.length > 0
				? { apiKey: typed }
				: params.providerId === undefined
					? undefined
					: await context.factory.providerAuth(params.providerId);
		return await fetchUpstreamModels({
			baseUrl: params.baseUrl,
			api: params.api,
			apiKey: auth?.apiKey,
			headers: auth !== undefined && "headers" in auth ? auth.headers : undefined,
			// 补能力字段用 pi 的运行时目录，同一标识多来源时优先这个提供方自己那条
			catalog: context.factory.catalogModels(),
			providerId: params.providerId,
		});
	},

	saveCustomProvider: async (params, context): Promise<RequestResults["saveCustomProvider"]> => {
		const providerId = params.provider.id.trim();
		const beforeIds = context.factory.models(providerId).map((model) => model.id);
		await context.factory.saveCustomProvider(normalizeProviderInput(params.provider));
		await syncProviderModels(context, providerId, beforeIds);
		return { providers: customProviderList(await context.factory.customProviders()) };
	},

	removeCustomProvider: async (params, context): Promise<RequestResults["removeCustomProvider"]> => {
		const beforeIds = context.factory.models(params.providerId).map((model) => model.id);
		await context.factory.removeCustomProvider(params.providerId);
		await syncProviderModels(context, params.providerId, beforeIds);
		return { providers: customProviderList(await context.factory.customProviders()) };
	},
};
