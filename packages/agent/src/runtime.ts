/**
 * 会话工厂与共享资源。
 *
 * 进程内只建一份 ModelRuntime，凭证、模型目录与可用性检查由所有会话共用；
 * 每个会话自己的资源加载器按工作目录单独构造。这里不登记建好的会话，
 * 谁活着、何时回收由主机侧决定。
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { McpServer as AcpMcpServer } from "@agentclientprotocol/sdk";
import { clampThinkingLevel } from "@earendil-works/pi-ai";
import { registerBunOAuthFlows } from "@earendil-works/pi-ai/bun-oauth";
import { getCurrentSystemPrompt } from "@earendil-works/pi-ai/utils/transcript";
import {
	createAgentSession,
	createCodemodeExtension,
	createToolSearchExtension,
	DefaultResourceLoader,
	type ExtensionAPI,
	type ExtensionUIContext,
	type InlineExtension,
	type LoadExtensionsResult,
	ModelRuntime,
	type SessionEntry,
	SessionManager,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { facetAskUserQuestion } from "@facet/plugin-ask-user-question";
import type {
	AgentDefaults,
	McpConfigScope,
	McpConfigState,
	McpImportResult,
	McpOAuthStatus,
	McpOverridePatch,
	McpProbeResult,
	McpServerConfig,
	McpServerRecord,
	ModelInfo,
	ModelRef,
	PackageListResult,
	ProviderInfo,
	ProviderLoginType,
	SessionSummary,
	SkillInfo,
	ThinkingLevel,
} from "@facet/protocol";
import { writeFileAtomic } from "./atomic-write.ts";
import {
	type BuiltinMcpServerRegistration,
	createBuiltinMcpInlineExtension,
	toAcpBuiltinMcpServer,
	toProbeBuiltinMcpRecord,
	toPublicBuiltinMcpRecord,
	writeBuiltinMcpPrefs,
} from "./builtin-mcp.ts";
import { builtinSkillPaths, filterDisabledSkills, listHostSkills } from "./builtin-skills.ts";
import type { ContextObserverState } from "./context-breakdown/index.ts";
import { toModelInfo } from "./convert.ts";
import { FileCredentialStore } from "./credential-store.ts";
import { ExtensionUi } from "./extension-ui.ts";
import { McpAuthFileStore } from "./mcp-auth-store.ts";
import {
	importMcpServersFromJson,
	loadFacetMcpConfig,
	removeMcpServerConfig,
	resolveAcpMcpServers,
	saveMcpServerConfig,
	setMcpProjectOverrideConfig,
} from "./mcp-config.ts";
import { McpOAuthService } from "./mcp-oauth.ts";
import { probeMcpServer as runMcpProbe } from "./mcp-probe.ts";
import { McpSessionMonitor, type McpSessionMonitorSeed } from "./mcp-session-status.ts";
import {
	type CustomProviderEntry,
	InvalidProviderError,
	ModelConfigStore,
	normalizeBaseUrl,
} from "./model-config-store.ts";
import { installHostPackage, listHostPackages, removeHostPackage, updateHostPackages } from "./packages.ts";
import { applyAgentDir } from "./paths.ts";
import { PiAgent } from "./pi-agent.ts";
import { hasPiConfig, writePiAgentsPrompt } from "./pi-sync.ts";
import { createTurnContextObserver } from "./pi-turn-context.ts";
import { normalizeProjectPath } from "./projects.ts";
import { ProviderLoginService, type ProviderLoginUpdate } from "./provider-login.ts";
import { SessionCatalog } from "./session-catalog.ts";
import { completeSessionName, type SessionNameCompletionInput } from "./session-name.ts";
import { readSessionHeader } from "./session-scan.ts";
import type { SystemContextListener, SystemContextScope } from "./system-context.ts";
import { DEFAULT_AGENTS_PROMPT, DEFAULT_APPEND_SYSTEM_PROMPT } from "./system-prompt.ts";
import { DEFAULT_THINKING_LEVEL } from "./thinking-levels.ts";
import { facetToolConfirm, needsDestructiveConfirmation } from "./tool-confirm.ts";
import type { CatalogModel } from "./upstream-models.ts";

/** 工厂的进程级配置。 */
export interface PiAgentFactoryOptions {
	/** 全局配置目录，凭证、模型配置与会话文件都放在它下面；缺省为 facet 的开发目录 */
	agentDir?: string;
	/** 会话文件目录，缺省按工作目录分组存放 */
	sessionDir?: string;
	/** 是否允许启动时联网刷新模型目录，缺省关闭 */
	allowModelNetwork?: boolean;
	/** 全局错误上报，会话未单独指定时继承 */
	onError?: (error: unknown) => void;
	/** 读取当前禁用的技能名清单；省略或返回空数组时全部启用 */
	disabledSkills?: () => readonly string[];
}

/** 新建会话的参数。 */
export interface PiAgentLaunchOptions {
	/** 工作目录，缺省为进程当前目录 */
	cwd?: string;
	/** 会话文件目录，覆盖运行时的设置 */
	sessionDir?: string;
	/** 初始模型，缺省用设置里的值，否则取第一个可用模型 */
	model?: ModelRef;
	/** 初始思考档位，缺省由模型能力决定 */
	thinkingLevel?: ThinkingLevel;
	/** 允许激活的工具，支持通配 */
	tools?: string[];
	/** 禁止激活的工具，在 tools 之后生效 */
	excludeTools?: string[];
	/** 会话展示名 */
	name?: string;
	/** 调用方提供的交互实现；缺省由 server 会话使用数据桥。 */
	uiContext?: ExtensionUIContext;
	/** 先返回会话，由登记方在订阅可用后调用 initialize。 */
	deferInitialization?: boolean;
	/** 跳过文件里的扩展，内联扩展仍然加载 */
	noExtensions?: boolean;
	/** 追加的内联扩展 */
	extensionFactories?: InlineExtension[];
	/**
	 * 按名字跳过哪些内置扩展。
	 *
	 * 只作用于 `BUILTIN_EXTENSIONS`：文件里的扩展与 `extensionFactories` 不受影响。
	 * 临时会话用它避开不需要的内置扩展（如交互提问）。
	 */
	skipBuiltinExtensions?: string[];
	/**
	 * 自动化会话（无人值守）。
	 *
	 * 跳过 `tool-confirm` 内置扩展，剔除交互类工具（`ask_user_question`），
	 * 初始化后把注解为破坏性的工具从激活清单移除，交互询问一律立即取消。标记不落盘。
	 */
	automation?: boolean;
	onError?: (error: unknown) => void;
}

/** 打开已有会话的参数。模型、思考档位与工具集从会话记录恢复，不能在这里指定。 */
export interface OpenPiAgentOptions {
	/** 会话文件路径 */
	sessionFile: string;
	/** 覆盖会话记录的工作目录，目录已不存在时使用 */
	cwd?: string;
	sessionDir?: string;
	/** 调用方提供的交互实现。 */
	uiContext?: ExtensionUIContext;
	/** 先返回会话，由登记方启动扩展初始化。 */
	deferInitialization?: boolean;
	noExtensions?: boolean;
	extensionFactories?: InlineExtension[];
	/**
	 * 按自动化会话的规则打开（无人值守复用上次会话）。
	 *
	 * 与 `PiAgentLaunchOptions.automation` 同义：跳过 `tool-confirm`，剔除交互类
	 * 与注解为破坏性的工具，交互询问立即取消。不落盘。
	 */
	automation?: boolean;
	onError?: (error: unknown) => void;
}

/** 分叉会话的参数。entryId 缺省时复制整条活动分支。 */
export interface ForkPiAgentOptions extends OpenPiAgentOptions {
	entryId?: string;
}

/** 内存会话的参数：没有会话文件，可由外部条目起步。 */
export interface InMemoryPiAgentOptions extends Omit<PiAgentLaunchOptions, "sessionDir" | "name"> {
	/**
	 * 起步条目，通常是从另一个会话复制来的活动分支，不带 `SessionHeader`。
	 *
	 * 不带头部时 `SessionManager` 会新建 `sessionId` 与新头部，因此来源会话与它互不影响；
	 * 条目 id 原样保留，调用方据此定位继承段的边界。
	 */
	entries?: readonly SessionEntry[];
}

/** 自定义提供方可以选的接口协议，与 pi 认识的适配器一致。 */
const KNOWN_APIS = [
	"openai-completions",
	"openai-responses",
	"anthropic-messages",
	"google-generative-ai",
	"mistral-conversations",
];

/**
 * 校验思考档位与模型是否相配。
 *
 * 模型支持思考时原样返回；不支持思考或模型未知时丢掉档位，交给 pi 用模型自己的缺省值，
 * 免得把设置里的档位硬套到一个用不上的模型上。
 */
export function thinkingLevelForModel(
	model: { reasoning: boolean } | undefined,
	level: ThinkingLevel | undefined,
): ThinkingLevel | undefined {
	if (level === undefined || model === undefined) {
		return level;
	}
	return model.reasoning ? level : undefined;
}

/**
 * pi 的内置扩展。
 *
 * 命令行入口会自动把它们塞进资源加载器，SDK 这条路要自己加：不加就一个都没有，比如
 * `codemode` 工具根本不会注册（更谈不上激活）。
 *
 * MCP 扩展也在里面，行为与命令行一致：`agentDir/mcp.json`（以及项目里的 `.pi/mcp.json`）
 * 里配了服务器时才会拉起进程。它还负责一件事——服务器的工具只暴露给脚本时（`exposure`
 * 缺省就是这个），自动激活 `codemode`，所以配了 MCP 的目录里 `codemode` 不写 `defaultTools`
 * 也能用。
 */
/** 自动化会话不注入的内置扩展：不做确认弹窗。 */
const AUTOMATION_SKIPPED_BUILTINS: readonly string[] = ["tool-confirm"];

/** 自动化会话剔除的交互类工具：无人值守时没人能作答。 */
const AUTOMATION_EXCLUDED_TOOLS: readonly string[] = ["ask_user_question"];

const BUILTIN_EXTENSIONS: readonly Extract<InlineExtension, { name: string }>[] = [
	{ name: "codemode", factory: createCodemodeExtension(), builtin: true, replaceable: true },
	{ name: "tool-search", factory: createToolSearchExtension(), builtin: true, replaceable: true },
	{ name: "tool-confirm", factory: facetToolConfirm, builtin: true },
	{ name: "ask-user-question", factory: facetAskUserQuestion, builtin: true },
];

/** 内置扩展里不允许被同名用户扩展替换的路径。 */
const PRIORITY_BUILTIN_PATHS = new Set(["builtin:ask-user-question"]);

/**
 * 让指定的内置扩展排在其它扩展前面。
 *
 * pi 按扩展顺序取第一个同名工具；内置扩展默认追加在文件扩展之后，同名时会被用户版本盖住。
 * 这里把受影响的内置扩展挪到最前，并去掉因此产生的冲突诊断。
 */
function prioritizeBuiltinExtensions(result: LoadExtensionsResult): LoadExtensionsResult {
	const prioritized = result.extensions.filter((extension) => PRIORITY_BUILTIN_PATHS.has(extension.path));
	if (prioritized.length === 0) return result;
	const names = new Set(prioritized.flatMap((extension) => [...extension.tools.keys()]));
	const isExpectedConflict = (issue: { path: string; error: string }) =>
		PRIORITY_BUILTIN_PATHS.has(issue.path) &&
		[...names].some((name) => issue.error.startsWith(`Tool "${name}" conflicts with`));
	return {
		...result,
		extensions: [
			...prioritized,
			...result.extensions.filter((extension) => !PRIORITY_BUILTIN_PATHS.has(extension.path)),
		],
		errors: result.errors.filter((issue) => !isExpectedConflict(issue)),
	};
}

/** 为单个会话建立只读上下文观察器，记录 hiddenTools 与本轮 forcedPrompt。 */
function createContextObserver(): { state: ContextObserverState; extension: InlineExtension } {
	const state: ContextObserverState = { hiddenTools: [], forcedPrompt: undefined };
	return {
		state,
		extension: {
			name: "context-observer",
			builtin: true,
			replaceable: false,
			factory(pi: ExtensionAPI) {
				pi.on("before_agent_start", (event) => {
					state.hiddenTools = [...(event.systemPromptOptions.hiddenTools ?? [])];
				});
				pi.on("context_with_system", (event, ctx) => {
					const effective = ctx.getSystemPrompt();
					const replayed = getCurrentSystemPrompt(
						event.messages as Parameters<typeof getCurrentSystemPrompt>[0],
					);
					state.forcedPrompt =
						event.messages.some((message) => message.role === "system") && effective !== replayed
							? effective
							: undefined;
				});
				pi.on("agent_settled", () => {
					state.forcedPrompt = undefined;
				});
				pi.on("session_shutdown", () => {
					state.hiddenTools = [];
					state.forcedPrompt = undefined;
				});
			},
		},
	};
}

export class PiAgentFactory {
	/** 全局配置目录 */
	readonly agentDir: string;
	/** 会话文件目录，未指定时按工作目录分组 */
	readonly sessionDir: string | undefined;
	/** 会话根目录：未指定 sessionDir 时落在 agentDir 下的 sessions */
	readonly sessionsDir: string;
	private readonly modelRuntime: ModelRuntime;
	private readonly onError: ((error: unknown) => void) | undefined;
	/** 读取当前禁用的技能名清单；每次新建、打开或重载会话时动态求值 */
	private readonly disabledSkills: () => readonly string[];
	/** 凭证文件，写盘与运行态更新都经过它 */
	private readonly credentials: FileCredentialStore;
	/** 提供方配置：自定义提供方的名字、地址、协议与模型清单都写在这里 */
	private readonly modelConfig: ModelConfigStore;
	/** 自定义提供方配置里的地址，键为提供方 id；它们的模型不一定带地址，列表要能显示 */
	private customBaseUrls: Record<string, string>;
	/** 会话清单与摘要缓存，按文件缓存读取结果 */
	private readonly sessionCatalog: SessionCatalog;
	/** 提供方登录的编排，与具体会话无关 */
	private readonly providerLogin: ProviderLoginService;
	/** MCP HTTP OAuth 凭据存储（`<agentDir>/mcp-auth.json`） */
	private readonly mcpAuth: McpAuthFileStore;
	/** MCP OAuth 浏览器授权流程编排 */
	private readonly mcpOAuth: McpOAuthService;
	/** 系统上下文变更监听器（由宿主订阅以自动重载受影响的活跃会话） */
	private readonly systemContextListeners = new Set<SystemContextListener>();
	/** 进程内注册的内置 MCP 服务端点（如 `facet`），缺省表示未挂载 */
	private builtinMcp: BuiltinMcpServerRegistration | undefined;
	private pluginMcpProvider: (() => readonly BuiltinMcpServerRegistration[]) | undefined;
	private disposed = false;

	private constructor(
		modelRuntime: ModelRuntime,
		credentials: FileCredentialStore,
		modelConfig: ModelConfigStore,
		customBaseUrls: Record<string, string>,
		options: PiAgentFactoryOptions,
		agentDir: string,
	) {
		this.modelRuntime = modelRuntime;
		this.credentials = credentials;
		this.modelConfig = modelConfig;
		this.customBaseUrls = customBaseUrls;
		this.agentDir = agentDir;
		this.sessionDir = options.sessionDir;
		this.sessionsDir = options.sessionDir ?? join(agentDir, "sessions");
		this.onError = options.onError;
		this.disabledSkills = options.disabledSkills ?? (() => []);
		this.sessionCatalog = new SessionCatalog();
		this.providerLogin = new ProviderLoginService({
			runtime: modelRuntime,
			// OpenAI 的账号登录要一个稳定的安装标识，pi 把它存在自己的设置文件里
			getDeviceId: () => this.piSettings().getOrCreateDeviceId(),
		});
		this.mcpAuth = new McpAuthFileStore(agentDir);
		this.mcpOAuth = new McpOAuthService(this.mcpAuth, (scope) => this.emitSystemContextChanged(scope));
	}

	/** 建立共享资源。凭证与模型配置的路径由 agentDir 推出。 */
	static async create(options: PiAgentFactoryOptions = {}): Promise<PiAgentFactory> {
		// pi 的账号登录实现放在单独的模块里，按变量路径懒加载，打包器跟不进去；打出来的产物里
		// 那条路径指向不存在的文件。pi 为此留了静态注册入口，把九条流程一起打进来，登录时用它。
		registerBunOAuthFlows();
		const agentDir = applyAgentDir(options.agentDir);
		const appendPromptFile = join(agentDir, "APPEND_SYSTEM.md");
		if (!existsSync(appendPromptFile)) {
			await writeFileAtomic(appendPromptFile, DEFAULT_APPEND_SYSTEM_PROMPT);
		}
		const agentsPromptFile = join(agentDir, "AGENTS.md");
		if (!existsSync(agentsPromptFile)) {
			await writeFileAtomic(agentsPromptFile, DEFAULT_AGENTS_PROMPT);
		}
		const credentials = new FileCredentialStore(join(agentDir, "auth.json"));
		const modelConfig = new ModelConfigStore({ file: join(agentDir, "models.json") });
		const modelRuntime = await ModelRuntime.create({
			credentials,
			modelsPath: join(agentDir, "models.json"),
			allowModelNetwork: options.allowModelNetwork,
		});
		const customBaseUrls = Object.fromEntries(
			(await modelConfig.customProviders()).map((entry) => [entry.id, entry.baseUrl]),
		);
		return new PiAgentFactory(modelRuntime, credentials, modelConfig, customBaseUrls, options, agentDir);
	}

	/** 列出当前主机上可见的内置与用户技能。 */
	listSkills(): SkillInfo[] {
		return listHostSkills(this.agentDir);
	}

	/** 列出当前主机配置的扩展与技能包及解析诊断。 */
	async listPackages(): Promise<PackageListResult> {
		return await listHostPackages(this.agentDir, this.piSettings());
	}

	/** 安装扩展/技能包并通知活跃会话重载上下文。 */
	async installPackage(source: string): Promise<PackageListResult> {
		const result = await installHostPackage(this.agentDir, this.piSettings(), source);
		this.emitSystemContextChanged({ kind: "global" });
		return result;
	}

	/** 卸载扩展/技能包并通知活跃会话重载上下文。 */
	async removePackage(source: string): Promise<PackageListResult> {
		const result = await removeHostPackage(this.agentDir, this.piSettings(), source);
		this.emitSystemContextChanged({ kind: "global" });
		return result;
	}

	/** 更新指定或全部已安装的扩展/技能包，并通知活跃会话重载上下文。 */
	async updatePackages(source?: string): Promise<PackageListResult> {
		const result = await updateHostPackages(this.agentDir, this.piSettings(), source);
		this.emitSystemContextChanged({ kind: "global" });
		return result;
	}

	/** 订阅影响系统上下文的配置变更事件（提示词、MCP 配置与 OAuth 凭据），返回取消订阅函数。 */
	onSystemContextChanged(listener: SystemContextListener): () => void {
		this.systemContextListeners.add(listener);
		return () => {
			this.systemContextListeners.delete(listener);
		};
	}

	/** 通知监听器系统上下文已变更；单个监听器异常隔离，不影响其余监听器。 */
	private emitSystemContextChanged(scope: SystemContextScope): void {
		for (const listener of [...this.systemContextListeners]) {
			try {
				listener(scope);
			} catch (error) {
				this.onError?.(error);
			}
		}
	}

	/** 提供方清单，附带凭证来源，用于设置面板与模型选择器分组。 */
	providers(): ProviderInfo[] {
		return this.modelRuntime.getProviders().map((provider) => {
			const status = this.modelRuntime.getProviderAuthStatus(provider.id);
			// 只有 pi 给出具体来源（例如环境变量名）时才写出来；存在本机这类状态由状态点表达
			const source = status.label;
			const effective = provider.getModels()[0]?.baseUrl ?? this.customBaseUrls[provider.id];
			// 能走账号登录的提供方标出来；官方给了按钮文字就一起带上，没有就让界面用「登录」
			const oauth = provider.auth.oauth;
			const loginLabel = oauth?.loginLabel;
			return {
				id: provider.id,
				name: provider.name,
				authenticated: status.configured,
				modelCount: provider.getModels().length,
				...(source === undefined ? {} : { authSource: source }),
				...(this.modelRuntime.isUsingSubscription(provider.id) ? { subscription: true } : {}),
				...(oauth === undefined ? {} : { canLogin: true }),
				...(loginLabel === undefined ? {} : { loginLabel }),
				...(this.modelRuntime.isUsingOAuth(provider.id) ? { usingLogin: true } : {}),
				...(effective === undefined ? {} : { baseUrl: effective }),
			};
		});
	}

	/** 配置里声明了模型清单的提供方，也就是用户自己加的提供方。 */
	async customProviders(): Promise<CustomProviderEntry[]> {
		return await this.modelConfig.customProviders();
	}

	/**
	 * 新增或修改一个自定义提供方。
	 *
	 * 标识、名称、接口地址、协议与模型清单都要合法；标识不能与内置提供方重名，否则会盖掉
	 * 内置的配置。写完重读一次模型目录，新提供方立刻可选。
	 */
	async saveCustomProvider(input: {
		id: string;
		name: string;
		baseUrl: string;
		api: string;
		models: readonly {
			id: string;
			name?: string;
			reasoning?: boolean;
			contextWindow?: number;
			maxTokens?: number;
		}[];
	}): Promise<void> {
		const id = input.id.trim();
		if (!/^[a-z0-9][a-z0-9._-]*$/.test(id)) {
			throw new InvalidProviderError(
				"Provider ID must start with a letter or digit and contain only lowercase letters, digits, dots, underscores, and hyphens",
			);
		}
		const isKnownCustom = await this.modelConfig.isCustom(id);
		if (!isKnownCustom && this.modelRuntime.getProvider(id) !== undefined) {
			throw new InvalidProviderError(`Provider ID conflicts with a built-in provider: ${id}`);
		}
		const name = input.name.trim();
		if (name.length === 0) {
			throw new InvalidProviderError("Provider name is required");
		}
		const baseUrl = normalizeBaseUrl(input.baseUrl);
		if (baseUrl === undefined) {
			throw new InvalidProviderError("Base URL is required");
		}
		const api = input.api.trim();
		if (!KNOWN_APIS.includes(api)) {
			throw new InvalidProviderError(`Unsupported API protocol: ${api}`);
		}
		const models = input.models.map((model) => ({ ...model, id: model.id.trim() }));
		if (models.length === 0) {
			throw new InvalidProviderError("At least one model is required");
		}
		for (const model of models) {
			if (model.id.length === 0) {
				throw new InvalidProviderError("Model ID is required");
			}
		}
		await this.modelConfig.saveProvider({ id, name, baseUrl, api, models });
		this.customBaseUrls[id] = baseUrl;
		await this.modelRuntime.refresh({ allowNetwork: false });
		// pi 对 models.json 是整份校验：任何一处不合法，整份配置里的自定义提供方都会一起消失，
		// 而且不报错。写完立刻看它到底认没认这个提供方，不认就把出问题的文件摆出来，
		// 不然界面只看到提供方凭空消失。
		if (this.modelRuntime.getProvider(id) === undefined) {
			throw new InvalidProviderError(
				`pi did not load ${join(this.agentDir, "models.json")}: the provider is missing from the catalog after saving`,
			);
		}
	}

	/** 删除一个自定义提供方：配置、凭证与运行态一起清掉。 */
	async removeCustomProvider(providerId: string): Promise<void> {
		if (!(await this.modelConfig.isCustom(providerId))) {
			throw new InvalidProviderError(`Not a custom provider: ${providerId}`);
		}
		await this.modelConfig.removeProvider(providerId);
		delete this.customBaseUrls[providerId];
		await this.modelRuntime.logout(providerId);
		await this.modelRuntime.refresh({ allowNetwork: false });
	}

	/**
	 * 生成会话名。
	 *
	 * 按候选模型顺序选第一个有凭证的聊天模型发一次最小补全，返回未经清理的原始文本；
	 * 没有可用模型或调用失败时返回 undefined，不抛错。
	 */
	async completeSessionName(input: SessionNameCompletionInput): Promise<string | undefined> {
		return await completeSessionName(this.modelRuntime, input);
	}

	/**
	 * 保存 API key。
	 *
	 * 先写进凭证文件，再让运行态立刻用上：写盘保证重启后还在，运行态更新保证当前会话
	 * 马上就能调用。密钥不回显，读回来只有是否已配置与来源。
	 */
	async saveCredential(providerId: string, apiKey: string): Promise<void> {
		const trimmed = apiKey.trim();
		if (trimmed.length === 0) {
			throw new Error("Credential cannot be empty");
		}
		await this.credentials.modify(providerId, async () => ({ type: "api_key", key: trimmed }));
		await this.modelRuntime.setRuntimeApiKey(providerId, trimmed);
	}

	/**
	 * 用指定模型发一次最小请求。
	 *
	 * 请求只带一句话与很小的输出上限，用来确认凭证、地址与网络是否真的可用；耗时按整次调用
	 * 计。失败不抛错，把原因带回给界面显示。
	 */
	async testModel(ref: ModelRef): Promise<{ ok: boolean; latencyMs: number; message?: string }> {
		const model = this.modelRuntime.getModel(ref.provider, ref.id);
		if (!model) {
			return { ok: false, latencyMs: 0, message: `unknown model: ${ref.provider}/${ref.id}` };
		}
		const started = Date.now();
		try {
			const reply = await this.modelRuntime.completeSimple(
				model,
				{ messages: [{ role: "user", content: [{ type: "text", text: "ping" }], timestamp: Date.now() }] },
				{ maxTokens: 16 },
			);
			const latencyMs = Date.now() - started;
			if (reply.stopReason === "error") {
				return { ok: false, latencyMs, message: reply.errorMessage ?? "Request failed" };
			}
			return { ok: true, latencyMs };
		} catch (error) {
			return {
				ok: false,
				latencyMs: Date.now() - started,
				message: error instanceof Error ? error.message : String(error),
			};
		}
	}

	/**
	 * 解析某个提供方此刻能用的请求认证。
	 *
	 * 走 pi 自己的解析链：`auth.json` 里的凭证、`models.json` 里写的密钥或取密钥的命令、环境
	 * 变量都算，所以界面不用关心用户当初把密钥存在哪。只给主机侧自用（例如从上游拉模型清单），
	 * 密钥不回给界面。
	 */
	async providerAuth(
		providerId: string,
	): Promise<{ apiKey?: string; headers?: Record<string, string | null> } | undefined> {
		// 一、走 pi 的解析链：凭证文件、models.json 的密钥或取密钥的命令、环境变量都算
		try {
			const resolved = await this.modelRuntime.getAuth(providerId);
			const apiKey = resolved?.auth.apiKey;
			const headers = resolved?.auth.headers;
			if (apiKey !== undefined || (headers !== undefined && Object.keys(headers).length > 0)) {
				return {
					...(apiKey === undefined ? {} : { apiKey }),
					...(headers === undefined ? {} : { headers: { ...headers } }),
				};
			}
		} catch {
			// 运行态里还没有这个提供方（例如配置文件是刚被改过的）时退到下面两级
		}
		// 二、凭证文件里的 api_key
		const credential = await this.credentials.read(providerId);
		if (credential?.type === "api_key" && credential.key !== undefined && credential.key.length > 0) {
			return { apiKey: credential.key };
		}
		// 三、models.json 里写的明文密钥（或 $ENV 引用）
		const fromConfig = await this.modelConfig.apiKey(providerId);
		return fromConfig === undefined ? undefined : { apiKey: fromConfig };
	}

	/**
	 * 删除提供方的凭证：文件、运行态与登录态一起删。
	 *
	 * 走 pi 的 `logout`：它一并摘掉运行态里的密钥并广播状态，自己分步删漏一步就会剩下
	 * 一份看似已配置的登录态。
	 */
	async deleteCredential(providerId: string): Promise<void> {
		await this.modelRuntime.logout(providerId);
	}

	/**
	 * 开始一条提供方登录。
	 *
	 * 流程在后台跑，进展与终局由 `onProviderLogin` 给出；同一提供方已有登录在跑时抛
	 * `ProviderLoginBusyError`。
	 */
	startProviderLogin(providerId: string, authType: ProviderLoginType): { loginId: string } {
		return this.providerLogin.start(providerId, authType);
	}

	/** 回答登录中的一步。返回假表示这一步已经不需要回答了。 */
	respondProviderLogin(loginId: string, promptId: string, value: string | null): boolean {
		return this.providerLogin.respond(loginId, promptId, value);
	}

	/** 中止一条登录。 */
	cancelProviderLogin(loginId: string): boolean {
		return this.providerLogin.cancel(loginId);
	}

	/** 订阅登录进展，返回取消订阅函数。 */
	onProviderLogin(listener: (update: ProviderLoginUpdate) => void): () => void {
		return this.providerLogin.subscribe(listener);
	}

	/**
	 * pi 的默认设置。
	 *
	 * 读的是 pi 自己的设置（`agentDir/settings.json` 里的默认模型、思考档位与自动压缩），
	 * 新建会话时由 pi 用它开局，facet 不另存一份。`model` 与 `thinkingLevel` 是设置里存着的
	 * 值，设置页编辑它们；`initialModel` 与 `initialThinkingLevel` 是新建会话实际生效的那一对：
	 * 默认模型要有凭证才算数，思考档位落成一个具体档位并按模型能力夹紧。
	 */
	agentDefaults(): AgentDefaults {
		const settings = this.piSettings();
		const provider = settings.getDefaultProvider();
		const id = settings.getDefaultModel();
		const thinkingLevel = settings.getDefaultThinkingLevel();
		const model =
			provider === undefined || provider.length === 0 || id === undefined || id.length === 0
				? undefined
				: { provider, id };
		const initialModel = this.initialModel(provider, id);
		const initialThinkingLevel = this.initialThinkingLevel(settings, initialModel);
		return {
			...(model === undefined ? {} : { model }),
			...(thinkingLevel === undefined ? {} : { thinkingLevel }),
			...(initialModel === undefined ? {} : { initialModel }),
			...(initialThinkingLevel === undefined ? {} : { initialThinkingLevel }),
			autoCompaction: settings.getCompactionEnabled(),
		};
	}

	/**
	 * 新会话开局的模型。
	 *
	 * 取法与 pi 建会话时一致：设置里写的默认模型要有凭证才算数，否则落到模型目录里第一个有
	 * 凭证的。新建面板显示的就是这一个，界面与实际开局不会出现两个模型。
	 */
	private initialModel(provider: string | undefined, id: string | undefined): ModelRef | undefined {
		const saved =
			provider === undefined || provider.length === 0 || id === undefined || id.length === 0
				? undefined
				: this.modelRuntime.getModel(provider, id);
		if (saved !== undefined && this.modelRuntime.hasConfiguredAuth(saved.provider)) {
			return { provider: saved.provider, id: saved.id };
		}
		const first = this.modelRuntime.getAvailableSnapshot()[0];
		return first === undefined ? undefined : { provider: first.provider, id: first.id };
	}

	/**
	 * 新会话开局的思考档位。
	 *
	 * 顺序与 pi 一致：模型自己的档位设置、全局默认档位、pi 的缺省档位，然后按模型能力夹紧，
	 * 交出去的总是一个具体档位，界面上没有「由模型决定」这一档可显示。
	 */
	private initialThinkingLevel(
		settings: SettingsManager,
		model: ModelRef | undefined,
	): ThinkingLevel | undefined {
		const perModel =
			model === undefined ? undefined : settings.getAllModelThinkingLevels()[`${model.provider}/${model.id}`];
		const level = perModel ?? settings.getDefaultThinkingLevel() ?? DEFAULT_THINKING_LEVEL;
		const resolved = model === undefined ? undefined : this.modelRuntime.getModel(model.provider, model.id);
		return resolved === undefined ? level : clampThinkingLevel(resolved, level);
	}

	/**
	 * 改 pi 的默认设置，只写给了的字段：落盘之后才返回，写失败往上抛。
	 *
	 * `thinkingLevel` 传 `null` 表示清掉这一项，交回模型自己决定——pi 的
	 * `SettingsManager` 没有删除接口，所以直接改它持有的那份全局设置再存。
	 */
	async setAgentDefaults(patch: {
		model?: ModelRef;
		thinkingLevel?: ThinkingLevel | null;
		autoCompaction?: boolean;
	}): Promise<void> {
		const settings = this.piSettings();
		if (patch.model !== undefined) {
			settings.setDefaultModelAndProvider(patch.model.provider, patch.model.id);
		}
		if (patch.thinkingLevel !== undefined) {
			// null 表示清掉这一项：pi 落盘时值为 undefined 的键会被丢掉
			const level = patch.thinkingLevel === null ? undefined : patch.thinkingLevel;
			settings.setDefaultThinkingLevel(level as ThinkingLevel);
		}
		if (patch.autoCompaction !== undefined) {
			settings.setCompactionEnabled(patch.autoCompaction);
		}
		await settings.flush();
		const failure = settings.drainErrors()[0];
		if (failure !== undefined) {
			throw failure.error;
		}
	}

	/**
	 * pi 的设置管理器。
	 *
	 * 只用来读写 agentDir 下的全局设置，项目级设置与它无关；按需建一次，之后共用同一个实例，
	 * 免得每次读取都重新解析一遍文件。
	 */
	private piSettingsManager: SettingsManager | undefined;

	/** 用户级 AGENTS.md 的路径（facet 的 pi 数据目录下）。 */
	get agentsPromptFile(): string {
		return join(this.agentDir, "AGENTS.md");
	}

	/** 用户级 APPEND_SYSTEM.md 的路径（facet 的 pi 数据目录下）。 */
	get appendPromptFile(): string {
		return join(this.agentDir, "APPEND_SYSTEM.md");
	}

	/** 内置默认的系统提示词（APPEND_SYSTEM.md）内容。 */
	get defaultAppendPrompt(): string {
		return DEFAULT_APPEND_SYSTEM_PROMPT;
	}

	/** 内置默认的全局指令（AGENTS.md）内容。 */
	get defaultAgentsPrompt(): string {
		return DEFAULT_AGENTS_PROMPT;
	}

	/** 读取用户级 APPEND_SYSTEM.md；文件不存在时返回空串。 */
	async readAppendPrompt(): Promise<string> {
		try {
			return await readFile(this.appendPromptFile, "utf8");
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") {
				return "";
			}
			throw error;
		}
	}

	/** 写入用户级 APPEND_SYSTEM.md，返回实际写入的内容。 */
	async saveAppendPrompt(content: string): Promise<string> {
		await writeFileAtomic(this.appendPromptFile, content);
		this.emitSystemContextChanged({ kind: "global" });
		return content;
	}

	/** 读取用户级 AGENTS.md；文件不存在时返回空串。 */
	async readAgentsPrompt(): Promise<string> {
		try {
			return await readFile(this.agentsPromptFile, "utf8");
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") {
				return "";
			}
			throw error;
		}
	}

	/** 写入用户级 AGENTS.md；空白内容保留为空文件，避免下次启动被默认内容覆盖。 */
	async saveAgentsPrompt(content: string): Promise<string> {
		if (content.trim().length === 0) {
			await writeFileAtomic(this.agentsPromptFile, "");
			this.emitSystemContextChanged({ kind: "global" });
			return "";
		}
		await writeFileAtomic(this.agentsPromptFile, content);
		this.emitSystemContextChanged({ kind: "global" });
		return content;
	}

	/** 本机是否安装了 pi：以 `~/.pi` 目录是否存在为准。 */
	get piInstalled(): boolean {
		return hasPiConfig();
	}

	/** 把全局指令同步到 pi 的用户级 AGENTS.md，返回目标路径。 */
	async syncAgentsPromptToPi(content: string): Promise<string> {
		return await writePiAgentsPrompt(content);
	}

	private piSettings(): SettingsManager {
		this.piSettingsManager ??= SettingsManager.create(this.agentDir, this.agentDir);
		return this.piSettingsManager;
	}

	/** 目录里的全部模型，含未配置凭证的模型，是否可用由调用方判断。 */
	models(providerId?: string): ModelInfo[] {
		return this.modelRuntime.getModels(providerId).map(toModelInfo);
	}

	/**
	 * 拉上游模型时用来补能力字段的目录。
	 *
	 * 就是 pi 运行时目录里的 chat 模型（内置目录 + `models.json`），只取预填用得上的那几项：
	 * 与真正发请求用的是同一份数据，不另存快照，免得两处说法不一致。
	 */
	catalogModels(): CatalogModel[] {
		return this.modelRuntime.getModelsOfType("chat").map((model) => ({
			id: model.id,
			provider: model.provider,
			name: model.name,
			contextWindow: model.contextWindow,
			maxTokens: model.maxTokens,
			reasoning: model.reasoning,
			...(model.thinkingLevelMap === undefined ? {} : { thinkingLevelMap: model.thinkingLevelMap }),
			input: model.input,
		}));
	}

	/** 已配置凭证的模型，用于模型选择器的可选项。 */
	async availableModels(): Promise<ModelInfo[]> {
		const models = await this.modelRuntime.getAvailable();
		return models.map(toModelInfo);
	}

	findModel(ref: ModelRef): ModelInfo | undefined {
		const model = this.modelRuntime.getModel(ref.provider, ref.id);
		return model ? toModelInfo(model) : undefined;
	}

	/** 会话文件变了，丢掉它的摘要缓存，下次取时重读。 */
	invalidateSession(file: string): void {
		this.sessionCatalog.invalidate(file);
	}

	/**
	 * 单个会话文件的摘要，读盘结果进缓存。文件不是会话文件时为空。
	 *
	 * 只给两条路用：会话文件变化/首次打开时校正记录，以及迁移补行。侧栏列表读会话记录，
	 * 不走这里。
	 */
	async sessionSummary(file: string): Promise<SessionSummary | undefined> {
		return await this.sessionCatalog.summaryOf(file);
	}

	/** 新建会话。会话文件立即建立，后续每条完成的消息追加写盘。 */
	async create(options: PiAgentLaunchOptions = {}): Promise<PiAgent> {
		this.assertAlive();
		const cwd = options.cwd ?? process.cwd();
		const sessionDir = options.sessionDir ?? this.sessionDir;
		const sessionManager = sessionDir ? SessionManager.create(cwd, sessionDir) : SessionManager.create(cwd);
		const automation = options.automation === true;
		const agent = await this.launch(sessionManager, options, {
			model: options.model,
			thinkingLevel: this.thinkingLevelFor(options.model, options.thinkingLevel),
			tools: options.tools,
			excludeTools: [...(options.excludeTools ?? []), ...(automation ? AUTOMATION_EXCLUDED_TOOLS : [])],
			name: options.name,
			skipBuiltinExtensions: [
				...(options.skipBuiltinExtensions ?? []),
				...(automation ? AUTOMATION_SKIPPED_BUILTINS : []),
			],
			automation,
		});
		return agent;
	}

	/**
	 * 建一个不落盘的内存会话。
	 *
	 * 会话全程只在内存里：`persist` 为假、`sessionFile` 为空，退出即消失，也不会进会话清单与
	 * 会话记录。给出 `entries` 时按它们重建活动分支；条目由 `buildContextEntries()` 取来，
	 * 压缩前的历史因此在入口处就被丢掉（见 `docs/side-question.md` §2.1）。
	 */
	async createInMemory(options: InMemoryPiAgentOptions = {}): Promise<PiAgent> {
		this.assertAlive();
		const cwd = options.cwd ?? process.cwd();
		const sessionManager = SessionManager.inMemory(
			cwd,
			undefined,
			options.entries === undefined ? undefined : [...options.entries],
		);
		if (options.entries !== undefined) {
			// 继承来的 session_info 会让这个会话顶着来源会话的名字，追加一条空名字盖掉它
			sessionManager.appendSessionInfo("");
		}
		return await this.launch(sessionManager, options, {
			model: options.model,
			thinkingLevel: this.thinkingLevelFor(options.model, options.thinkingLevel),
			tools: options.tools,
			excludeTools: options.excludeTools,
			skipBuiltinExtensions: options.skipBuiltinExtensions,
		});
	}

	/**
	 * 会话文件里的会话标识。
	 *
	 * 建立会话要先知道它的 id 才能确定登记键，而 id 在文件头部，这里只读一小段。
	 * 文件不是会话文件时抛错。
	 */
	async peekSessionId(file: string): Promise<string> {
		return (await readSessionHeader(file)).id;
	}

	/** 会话文件头部的目录，文件不在了时抛出。 */
	async peekSessionCwd(file: string): Promise<string> {
		return normalizeProjectPath((await readSessionHeader(file)).cwd);
	}

	/** 打开已有会话。模型回退等提示通过 PiAgent 的 fallbackNotice 取得。 */
	async open(options: OpenPiAgentOptions): Promise<PiAgent> {
		this.assertAlive();
		const sessionManager = SessionManager.open(options.sessionFile, options.sessionDir, options.cwd);
		const automation = options.automation === true;
		return await this.launch(sessionManager, options, {
			excludeTools: automation ? [...AUTOMATION_EXCLUDED_TOOLS] : undefined,
			skipBuiltinExtensions: automation ? [...AUTOMATION_SKIPPED_BUILTINS] : undefined,
			automation,
		});
	}

	/**
	 * 分叉出新会话，原会话不受影响。
	 *
	 * entryId 缺省时取会话的叶子，复制整条活动分支；会话还没有任何条目时无从分叉。
	 */
	async fork(options: ForkPiAgentOptions): Promise<PiAgent> {
		this.assertAlive();
		const source = SessionManager.open(options.sessionFile, options.sessionDir, options.cwd);
		const entryId = options.entryId ?? source.getLeafId() ?? undefined;
		if (entryId === undefined) {
			throw new Error("Session has no messages and cannot be forked");
		}
		const forked = source.createBranchedSession(entryId);
		if (!forked) {
			throw new Error(`cannot fork session ${options.sessionFile} at entry ${entryId}`);
		}
		return await this.open({ ...options, sessionFile: forked });
	}

	/** 注册或移除进程内内置 MCP 服务端点。 */
	setBuiltinMcp(registration: BuiltinMcpServerRegistration | undefined): void {
		this.builtinMcp = registration;
	}

	/** 注册动态查询插件独立 MCP 服务端点的回调（每个贡献 MCP 工具的插件各自作为独立 MCP 服务器暴露）。 */
	setPluginMcpProvider(provider: (() => readonly BuiltinMcpServerRegistration[]) | undefined): void {
		this.pluginMcpProvider = provider;
	}

	/** 通知各端与会话：托管 MCP 服务器列表发生变化（如插件启停或热重载）。 */
	notifyMcpChanged(): void {
		this.emitSystemContextChanged({ kind: "global" });
	}

	/** 返回当前生效的全部宿主托管 MCP 服务器（内置 `facet` 排首位，其后为各插件独立 MCP）。 */
	private managedMcpServers(): BuiltinMcpServerRegistration[] {
		const list: BuiltinMcpServerRegistration[] = [];
		const seen = new Set<string>();
		if (this.builtinMcp !== undefined) {
			list.push(this.builtinMcp);
			seen.add(this.builtinMcp.name);
		}
		for (const item of this.pluginMcpProvider?.() ?? []) {
			if (seen.has(item.name)) {
				continue;
			}
			seen.add(item.name);
			list.push(item);
		}
		return list;
	}

	private findManagedMcp(name: string): BuiltinMcpServerRegistration | undefined {
		return this.managedMcpServers().find((item) => item.name === name);
	}

	/** 读取全局与项目级（`<cwd>/.pi/mcp.json`）MCP 服务器配置状态。 */
	getMcpConfig(cwd?: string): McpConfigState {
		const normalizedCwd = cwd !== undefined && cwd.length > 0 ? normalizeProjectPath(cwd) : undefined;
		const state = loadFacetMcpConfig({
			agentDir: this.agentDir,
			cwd: normalizedCwd,
			authStore: this.mcpAuth,
		});
		const managed = this.managedMcpServers();
		if (managed.length === 0) {
			return state;
		}
		const managedRecords = managed.map((reg) => toPublicBuiltinMcpRecord(this.agentDir, reg));
		const managedNames = new Set(managedRecords.map((record) => record.name));
		// 宿主托管条目（内置与插件 MCP）排在列表首位，同名用户配置不覆盖托管条目
		const others = state.servers.filter((server) => !managedNames.has(server.name));
		return { ...state, servers: [...managedRecords, ...others] };
	}

	/** 新增、更新或重命名单个 MCP 服务器条目并落盘到 `mcp.json`。 */
	async saveMcpServer(input: {
		name: string;
		config: McpServerConfig;
		scope?: McpConfigScope;
		cwd?: string;
		previousName?: string;
	}): Promise<McpConfigState> {
		const normalizedCwd =
			input.cwd !== undefined && input.cwd.length > 0 ? normalizeProjectPath(input.cwd) : undefined;
		const managed = this.findManagedMcp(input.name);
		if (managed !== undefined) {
			await writeBuiltinMcpPrefs(this.agentDir, managed.name, {
				...(input.config.enabled === undefined ? {} : { enabled: input.config.enabled }),
				...(input.config.exposure === undefined ? {} : { exposure: input.config.exposure }),
			});
			this.emitSystemContextChanged({ kind: "global" });
			return this.getMcpConfig(normalizedCwd);
		}
		const scope = input.scope ?? "global";
		await saveMcpServerConfig({
			agentDir: this.agentDir,
			scope,
			cwd: normalizedCwd,
			name: input.name,
			previousName: input.previousName,
			config: input.config,
		});
		this.emitSystemContextChanged(
			scope === "project" && normalizedCwd !== undefined
				? { kind: "project", cwd: normalizedCwd }
				: { kind: "global" },
		);
		return this.getMcpConfig(normalizedCwd);
	}

	/** 在项目 `<cwd>/.pi/mcp.json` 写入或清除轻量化覆写。 */
	async setMcpProjectOverride(input: {
		cwd: string;
		name: string;
		patch: McpOverridePatch | null;
	}): Promise<McpConfigState> {
		const normalizedCwd = normalizeProjectPath(input.cwd);
		const managed = this.findManagedMcp(input.name);
		if (managed !== undefined) {
			if (input.patch !== null) {
				await writeBuiltinMcpPrefs(this.agentDir, managed.name, {
					...(input.patch.enabled === undefined ? {} : { enabled: input.patch.enabled }),
					...(input.patch.exposure === undefined ? {} : { exposure: input.patch.exposure }),
				});
				this.emitSystemContextChanged({ kind: "global" });
			}
			return this.getMcpConfig(normalizedCwd);
		}
		await setMcpProjectOverrideConfig({
			agentDir: this.agentDir,
			cwd: normalizedCwd,
			name: input.name,
			patch: input.patch,
		});
		this.emitSystemContextChanged({ kind: "project", cwd: normalizedCwd });
		return this.getMcpConfig(normalizedCwd);
	}

	/** 从指定作用域 `mcp.json` 删除服务器条目。 */
	async removeMcpServer(input: {
		name: string;
		scope?: McpConfigScope;
		cwd?: string;
	}): Promise<McpConfigState> {
		const managed = this.findManagedMcp(input.name);
		if (managed !== undefined) {
			throw new Error(`Cannot remove built-in MCP server "${managed.name}"`);
		}
		const scope = input.scope ?? "global";
		const normalizedCwd =
			input.cwd !== undefined && input.cwd.length > 0 ? normalizeProjectPath(input.cwd) : undefined;
		const removed = await removeMcpServerConfig({
			agentDir: this.agentDir,
			scope,
			cwd: normalizedCwd,
			name: input.name,
		});
		if (removed) {
			this.emitSystemContextChanged(
				scope === "project" && normalizedCwd !== undefined
					? { kind: "project", cwd: normalizedCwd }
					: { kind: "global" },
			);
		}
		return this.getMcpConfig(normalizedCwd);
	}

	/** 探测单个已配置 MCP 服务器的连接、资源能力与工具列表。 */
	async probeMcpServer(input: { name: string; cwd?: string }): Promise<McpProbeResult> {
		const managed = this.findManagedMcp(input.name);
		const record =
			managed !== undefined
				? toProbeBuiltinMcpRecord(this.agentDir, managed)
				: this.findMcpRecord(input.name, input.cwd);
		const probeCwd =
			input.cwd !== undefined && input.cwd.length > 0 ? normalizeProjectPath(input.cwd) : process.cwd();
		return await runMcpProbe({
			record,
			cwd: probeCwd,
			authStore: this.mcpAuth,
			providerToken: async (provider) => {
				const auth = await this.providerAuth(provider);
				return auth?.apiKey;
			},
		});
	}

	/** 从 JSON 文本批量导入 MCP 服务器定义。 */
	async importMcpServers(input: {
		jsonText: string;
		scope?: McpConfigScope;
		cwd?: string;
		overwrite?: boolean;
	}): Promise<McpImportResult> {
		const scope = input.scope ?? "global";
		const normalizedCwd =
			input.cwd !== undefined && input.cwd.length > 0 ? normalizeProjectPath(input.cwd) : undefined;
		const { imported, skipped } = await importMcpServersFromJson({
			agentDir: this.agentDir,
			scope,
			cwd: normalizedCwd,
			jsonText: input.jsonText,
			overwrite: input.overwrite,
		});
		if (imported.length > 0) {
			this.emitSystemContextChanged(
				scope === "project" && normalizedCwd !== undefined
					? { kind: "project", cwd: normalizedCwd }
					: { kind: "global" },
			);
		}
		return {
			state: this.getMcpConfig(normalizedCwd),
			imported,
			skipped,
		};
	}

	/** 启动指定 HTTP MCP 服务器的 OAuth 授权流程。 */
	async mcpOAuthStart(input: { name: string; cwd?: string }): Promise<McpOAuthStatus> {
		const normalizedCwd =
			input.cwd !== undefined && input.cwd.length > 0 ? normalizeProjectPath(input.cwd) : undefined;
		const record = this.findMcpRecord(input.name, normalizedCwd);
		const scope: SystemContextScope =
			record.scope === "project" && normalizedCwd !== undefined
				? { kind: "project", cwd: normalizedCwd }
				: { kind: "global" };
		return await this.mcpOAuth.start(record, scope);
	}

	/** 查询一次 MCP OAuth 授权流程的状态。 */
	mcpOAuthStatus(loginId: string): McpOAuthStatus {
		return this.mcpOAuth.status(loginId);
	}

	/** 提交用户从浏览器复制的重定向 URL，完成远端/无法回环时的 MCP OAuth 授权。 */
	async mcpOAuthSubmitRedirect(loginId: string, redirectUrl: string): Promise<McpOAuthStatus> {
		return await this.mcpOAuth.submitRedirect(loginId, redirectUrl);
	}

	/** 取消进行中的 MCP OAuth 授权。 */
	mcpOAuthCancel(loginId: string): boolean {
		return this.mcpOAuth.cancel(loginId);
	}

	/** 清除指定 MCP 服务器的 OAuth Token。 */
	async mcpOAuthLogout(input: { name: string; cwd?: string }): Promise<McpConfigState> {
		const normalizedCwd =
			input.cwd !== undefined && input.cwd.length > 0 ? normalizeProjectPath(input.cwd) : undefined;
		const record = this.findMcpRecord(input.name, normalizedCwd);
		if (record.config.url !== undefined) {
			await this.mcpAuth.remove(record.name, record.config.url);
			this.emitSystemContextChanged(
				record.scope === "project" && normalizedCwd !== undefined
					? { kind: "project", cwd: normalizedCwd }
					: { kind: "global" },
			);
		}
		return this.getMcpConfig(normalizedCwd);
	}

	/** 解析传给外部 ACP Agent 的启用 MCP 服务器列表。 */
	resolveAcpMcpServers(options: {
		cwd: string;
		supportsHttp: boolean;
		automation?: boolean;
	}): AcpMcpServer[] {
		const normalizedCwd = normalizeProjectPath(options.cwd);
		const configured = resolveAcpMcpServers({
			agentDir: this.agentDir,
			cwd: normalizedCwd,
			supportsHttp: options.supportsHttp,
			authStore: this.mcpAuth,
		});
		const managed = this.managedMcpServers();
		if (managed.length === 0) {
			return configured;
		}
		const acpManaged = managed
			.map((reg) => toAcpBuiltinMcpServer(this.agentDir, reg, options))
			.filter((item): item is AcpMcpServer => item !== undefined);
		if (acpManaged.length === 0) {
			return configured;
		}
		const managedNames = new Set(acpManaged.map((item) => item.name));
		return [...acpManaged, ...configured.filter((item) => !managedNames.has(item.name))];
	}

	/** 读出当前目录下由 mcp.json 定义的服务器摘要，供会话启动时先列出全部条目。 */
	private mcpMonitorSeed(cwd: string): McpSessionMonitorSeed[] {
		return this.getMcpConfig(cwd).servers.map((record) => ({
			name: record.name,
			exposure: record.config.exposure,
			enabled: record.config.enabled !== false,
		}));
	}

	private findMcpRecord(name: string, cwd?: string): McpServerRecord {
		const state = this.getMcpConfig(cwd);
		const record = state.servers.find((item) => item.name === name);
		if (record === undefined) {
			throw new Error(`Unknown MCP server: ${name}`);
		}
		return record;
	}

	/** 关闭工厂，之后不再建会话。已建会话的回收由调用方负责。 */
	dispose(): void {
		this.disposed = true;
		// 登录可能正卡在等浏览器回调上，没跑完的随工厂一起收掉
		this.providerLogin.dispose();
		this.mcpOAuth.dispose();
		this.systemContextListeners.clear();
	}

	private assertAlive(): void {
		if (this.disposed) {
			throw new Error("Session factory is closed");
		}
	}

	private resolveModel(ref: ModelRef) {
		const model = this.modelRuntime.getModel(ref.provider, ref.id);
		if (!model) {
			throw new Error(`unknown model: ${ref.provider}/${ref.id}`);
		}
		return model;
	}

	/** 按模型能力校验新建会话的思考档位。 */
	private thinkingLevelFor(
		ref: ModelRef | undefined,
		level: ThinkingLevel | undefined,
	): ThinkingLevel | undefined {
		if (ref === undefined) {
			return level;
		}
		return thinkingLevelForModel(this.modelRuntime.getModel(ref.provider, ref.id), level);
	}

	/** 建会话的共同部分。 */
	private async launch(
		sessionManager: SessionManager,
		options: PiAgentLaunchOptions | OpenPiAgentOptions,
		tuning: {
			model?: ModelRef;
			thinkingLevel?: ThinkingLevel;
			tools?: string[];
			excludeTools?: string[];
			name?: string;
			skipBuiltinExtensions?: string[];
			automation?: boolean;
		},
	): Promise<PiAgent> {
		const skippedBuiltins = new Set(tuning.skipBuiltinExtensions ?? []);
		const cwd = sessionManager.getCwd();
		const contextObserver = createContextObserver();
		const turnContextObserver = createTurnContextObserver();
		const mcpMonitor = new McpSessionMonitor(this.mcpMonitorSeed(cwd), () =>
			this.mcpMonitorSeed(sessionManager.getCwd()),
		);
		const hasManagedMcp = this.builtinMcp !== undefined || this.pluginMcpProvider !== undefined;
		const builtinMcpExtension =
			!hasManagedMcp || skippedBuiltins.has("mcp")
				? undefined
				: createBuiltinMcpInlineExtension(
						this.agentDir,
						() => this.managedMcpServers(),
						tuning.automation === true,
					);
		const resourceLoader = new DefaultResourceLoader({
			cwd,
			agentDir: this.agentDir,
			extensionFactories: [
				// 内置 MCP 扩展按会话建立：状态监视器需要按会话收集各服务器连接状态
				...(skippedBuiltins.has("mcp")
					? []
					: [{ name: "mcp", factory: mcpMonitor.extension, builtin: true, replaceable: true }]),
				...(builtinMcpExtension === undefined ? [] : [builtinMcpExtension]),
				// 内置扩展按名字剔除：跳过一个会额外调到模型的扩展，不必复制整份清单
				...BUILTIN_EXTENSIONS.filter((extension) => !skippedBuiltins.has(extension.name)),
				contextObserver.extension,
				turnContextObserver.extension,
				...(options.extensionFactories ?? []),
			],
			extensionsOverride: prioritizeBuiltinExtensions,
			// 过滤用户主动清空后保留的空 AGENTS.md，避免向系统提示词注入空的指令块
			agentsFilesOverride: ({ agentsFiles }) => ({
				agentsFiles: agentsFiles.filter((file) => file.content.trim().length > 0),
			}),
			// 随包分发的内置 skill：按会话注入，不写进 pi 的 agent 目录，用户同名 skill 优先
			additionalSkillPaths: builtinSkillPaths(),
			skillsOverride: ({ skills, diagnostics }) => ({
				skills: filterDisabledSkills(skills, this.disabledSkills()),
				diagnostics,
			}),
			noExtensions: options.noExtensions,
		});
		await resourceLoader.reload();

		const { session, modelFallbackMessage } = await createAgentSession({
			cwd,
			agentDir: this.agentDir,
			modelRuntime: this.modelRuntime,
			model: tuning.model ? this.resolveModel(tuning.model) : undefined,
			thinkingLevel: tuning.thinkingLevel,
			tools: tuning.tools,
			excludeTools: tuning.excludeTools,
			resourceLoader,
			sessionManager,
		});
		// 统一为全部发送，避免排队多条消息时逐条滞留
		session.setSteeringMode("all");
		session.setFollowUpMode("all");

		const onError = options.onError ?? this.onError;
		const ui =
			options.deferInitialization && options.uiContext === undefined
				? new ExtensionUi(session.extensionRunner.getUIContext(), { denyPrompts: tuning.automation === true })
				: undefined;
		const readExtensionIssues = (): string[] => {
			const loaded = resourceLoader.getExtensions();
			return [
				...loaded.errors.map((issue) => `${issue.path}: ${issue.error}`),
				...(loaded.warnings ?? []).map((issue) => `${issue.path}: ${issue.warning}`),
			];
		};
		const stripAutomationDestructiveTools = (): void => {
			if (tuning.automation !== true) {
				return;
			}
			const destructive = new Set(
				session
					.getAllTools()
					.filter((tool) => needsDestructiveConfirmation(tool.annotations))
					.map((tool) => tool.name),
			);
			if (destructive.size > 0) {
				session.setActiveToolsByName(session.getActiveToolNames().filter((name) => !destructive.has(name)));
			}
		};
		const agent: PiAgent = new PiAgent({
			session,
			modelRuntime: this.modelRuntime,
			modelFallbackMessage,
			extensionIssues: readExtensionIssues(),
			readExtensionIssues,
			onAfterReload: stripAutomationDestructiveTools,
			onError,
			ui,
			contextObserver: contextObserver.state,
			turnContext: turnContextObserver,
			mcpStatus: mcpMonitor,
			initialize: async () => {
				await session.bindExtensions({
					uiContext: ui?.context ?? options.uiContext,
					mode: "rpc",
					commandContextActions: {
						waitForIdle: () => session.waitForIdle(),
						reload: () => agent.reload(),
						navigateTree: async (targetId, navigateOptions) => {
							const result = await session.navigateTree(targetId, navigateOptions);
							if (!result.cancelled) {
								agent.syncBranchNavigation();
							}
							return result;
						},
						// 会话创建、分叉与切换由上层 hub / 客户端路由接管，不在扩展命令上下文里原地替换底层 session
						newSession: async () => ({ cancelled: true }),
						fork: async () => ({ cancelled: true }),
						switchSession: async () => ({ cancelled: true }),
					},
					abortHandler: () => {
						void agent.abort();
					},
					onError: (error) => onError?.(error),
				});
				// 扩展注册完工具之后才拿得到注解：自动会话把注解为破坏性的工具从激活清单移除
				stripAutomationDestructiveTools();
			},
		});

		if (tuning.name) {
			session.setSessionName(tuning.name);
		}

		if (!options.deferInitialization) {
			try {
				await agent.initialize();
			} catch (error) {
				agent.dispose();
				throw error;
			}
		}
		return agent;
	}
}
