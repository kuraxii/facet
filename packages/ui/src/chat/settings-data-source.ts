/**
 * 设置页的数据来源。
 *
 * 由宿主接到主机上；界面不关心这些调用背后是本地还是远端。
 */
import type {
	AcpAgentProfile,
	AgentAvailability,
	AgentDefaults,
	AutomationDefinition,
	AutomationDraft,
	AutomationRun,
	AutomationSettings,
	AutomationSummary,
	CustomProviderInfo,
	FacetSettings,
	McpConfigScope,
	McpConfigState,
	McpImportResult,
	McpOAuthStatus,
	McpOverridePatch,
	McpProbeResult,
	McpServerConfig,
	ModelInfo,
	ModelRef,
	PackageListResult,
	ProjectRecord,
	ProviderInfo,
	ProviderLoginState,
	ProviderLoginType,
	SkillInfo,
	TerminalProfileInfo,
	ThinkingLevel,
	UpstreamModel,
} from "@facet/protocol";

export interface SettingsDataSource {
	/** 读设置 */
	loadSettings: () => Promise<FacetSettings>;
	/** 保存设置，失败时抛错 */
	saveSettings: (settings: FacetSettings) => Promise<FacetSettings>;
	/** 读用户级 AGENTS.md；文件不存在时内容为空串。`piInstalled` 表示本机存在 ~/.pi */
	loadAgentsPrompt?: () => Promise<{
		content: string;
		path: string;
		defaultContent?: string;
		piInstalled?: boolean;
	}>;
	/** 写用户级 AGENTS.md，返回实际写入的内容与路径 */
	saveAgentsPrompt?: (content: string) => Promise<{ content: string; path: string }>;
	/** 把全局指令同步到 pi 的用户级 AGENTS.md，返回目标路径 */
	syncAgentsPromptToPi?: (content: string) => Promise<{ path: string }>;
	/** 读用户级 APPEND_SYSTEM.md；文件不存在时内容为空串 */
	loadAppendPrompt?: () => Promise<{ content: string; path: string; defaultContent?: string }>;
	/** 写用户级 APPEND_SYSTEM.md，返回实际写入的内容与路径 */
	saveAppendPrompt?: (content: string) => Promise<{ content: string; path: string }>;
	/** 读 pi 的默认设置（默认模型、思考档位与自动压缩） */
	loadAgentDefaults: () => Promise<AgentDefaults>;
	/** 改 pi 的默认设置，只传要改的字段；思考档位传 null 表示清掉 */
	saveAgentDefaults: (patch: {
		model?: ModelRef;
		thinkingLevel?: ThinkingLevel | null;
		autoCompaction?: boolean;
	}) => Promise<AgentDefaults>;
	/** 读提供方清单，含授权状态与模型数量 */
	loadProviders: () => Promise<ProviderInfo[]>;
	/** 读全部模型，模型选择与可见性都用它 */
	loadModels: () => Promise<ModelInfo[]>;
	/** 保存提供方凭证，返回更新后的提供方清单 */
	saveCredential: (providerId: string, apiKey: string) => Promise<ProviderInfo[]>;
	/** 删除提供方凭证，返回更新后的提供方清单 */
	deleteCredential: (providerId: string) => Promise<ProviderInfo[]>;
	/** 某个提供方此刻的登录状态；没有登录过时为空 */
	providerLogin: (providerId: string) => ProviderLoginState | undefined;
	/** 订阅登录状态变化，返回取消订阅函数 */
	subscribeProviderLogin: (listener: () => void) => () => void;
	/** 开始一条登录，返回这次登录的标识 */
	startProviderLogin: (providerId: string, authType: ProviderLoginType) => Promise<string>;
	/** 回答登录中的一步；`value` 传 null 表示放弃整条登录 */
	respondProviderLogin: (loginId: string, promptId: string, value: string | null) => Promise<boolean>;
	/** 中止一条登录 */
	cancelProviderLogin: (loginId: string) => Promise<boolean>;
	/** 从上游拉模型清单（能力字段已用 pi 的模型目录补过）；没给 apiKey 时主机用该提供方已存下的密钥 */
	fetchProviderModels: (input: {
		baseUrl: string;
		providerId?: string;
		apiKey?: string;
		api?: string;
	}) => Promise<{ models: UpstreamModel[]; baseUrl: string }>;
	/** 列出自定义提供方 */
	listCustomProviders: () => Promise<CustomProviderInfo[]>;
	/** 保存自定义提供方，返回更新后的清单 */
	saveCustomProvider: (provider: CustomProviderInfo) => Promise<CustomProviderInfo[]>;
	/** 删除自定义提供方，返回更新后的清单 */
	removeCustomProvider: (providerId: string) => Promise<CustomProviderInfo[]>;
	/** 用指定模型发一次最小请求 */
	testModel: (model: ModelRef) => Promise<{ ok: boolean; latencyMs: number; message?: string }>;
	/** 读主机上可用的终端，顺序即「更可能是用户想要的」 */
	loadTerminalProfiles: () => Promise<TerminalProfileInfo[]>;
	/** 列出主机上可见的内置与用户技能 */
	loadSkills: () => Promise<SkillInfo[]>;
	/** 列出主机上已配置的扩展与技能包及解析诊断 */
	loadPackages?: () => Promise<PackageListResult>;
	/** 安装扩展/技能包并返回最新清单 */
	installPackage?: (source: string) => Promise<PackageListResult>;
	/** 卸载扩展/技能包并返回最新清单 */
	removePackage?: (source: string) => Promise<PackageListResult>;
	/** 更新指定或全部扩展/技能包并返回最新清单 */
	updatePackages?: (source?: string) => Promise<PackageListResult>;
	/** 生成诊断文本 */
	diagnostics: () => Promise<string>;
	/** 保存一段文本到用户选定的文件，取消时返回 false */
	saveText: (suggestedName: string, text: string) => Promise<boolean>;
	/** 读取 Agent 可用性与内置配置 */
	loadAgents?: () => Promise<{ agents: AgentAvailability[]; profiles: AcpAgentProfile[] }>;
	/** 探测指定 Agent */
	probeAgent?: (agentId: string) => Promise<AgentAvailability>;
	/** 启动 ACP 交互式登录流程 */
	acpLoginStart?: (agentId: string) => Promise<{ loginId: string; authUrl?: string }>;
	/** 提交授权码完成 ACP 登录 */
	acpLoginSubmit?: (loginId: string, code: string) => Promise<AgentAvailability>;
	/** 取消 ACP 登录流程 */
	acpLoginCancel?: (loginId: string) => Promise<void>;
	/** 读取主机（及可选项目目录）下的 MCP 配置状态 */
	loadMcpConfig?: (cwd?: string) => Promise<McpConfigState>;
	/** 新增、修改或重命名 MCP 服务器 */
	saveMcpServer?: (input: {
		name: string;
		config: McpServerConfig;
		scope?: McpConfigScope;
		cwd?: string;
		previousName?: string;
	}) => Promise<McpConfigState>;
	/** 在项目目录为全局服务器设置或清除轻量化覆写 */
	setMcpProjectOverride?: (
		cwd: string,
		name: string,
		patch: McpOverridePatch | null,
	) => Promise<McpConfigState>;
	/** 移除 MCP 服务器 */
	removeMcpServer?: (
		name: string,
		options?: { scope?: McpConfigScope; cwd?: string },
	) => Promise<McpConfigState>;
	/** 探测单个 MCP 服务器的连接与工具清单 */
	probeMcpServer?: (name: string, cwd?: string) => Promise<McpProbeResult>;
	/** 批量导入 mcpServers JSON */
	importMcpServers?: (input: {
		jsonText: string;
		scope?: McpConfigScope;
		cwd?: string;
		overwrite?: boolean;
	}) => Promise<McpImportResult>;
	/** 启动 HTTP MCP 服务器的 OAuth 登录 */
	mcpOAuthStart?: (name: string, cwd?: string) => Promise<McpOAuthStatus>;
	/** 轮询查询 MCP OAuth 登录状态 */
	mcpOAuthStatus?: (loginId: string) => Promise<McpOAuthStatus>;
	/** 提交重定向 URL 完成 MCP OAuth 登录 */
	mcpOAuthSubmitRedirect?: (loginId: string, redirectUrl: string) => Promise<McpOAuthStatus>;
	/** 取消 MCP OAuth 登录 */
	mcpOAuthCancel?: (loginId: string) => Promise<{ cancelled: boolean }>;
	/** 清除 MCP 服务器的 OAuth Token */
	mcpOAuthLogout?: (name: string, cwd?: string) => Promise<McpConfigState>;
}

/** 自动化调度设置的读写入口（设置页「自动化」分组用）。 */
export interface AutomationSettingsSource {
	/** 读调度设置 */
	load: () => Promise<AutomationSettings>;
	/** 保存调度设置 */
	save: (settings: AutomationSettings) => Promise<AutomationSettings>;
}

/** 自动化页的数据源：只接本机 host runtime，与设置页的主机下拉无关。 */
export interface AutomationsDataSource {
	/** 全部任务与各自最近一次运行 */
	loadAutomations: () => Promise<AutomationSummary[]>;
	/** 导出全部任务为 JSON 文本；缺省时不显示导出按钮 */
	exportJson?: () => Promise<string>;
	/** 导入任务 JSON；整份校验通过才写入 */
	importJson?: (json: string) => Promise<AutomationDefinition[]>;
	/** 把文本保存为用户选定的文件；缺省时不显示导出按钮 */
	saveText?: (suggestedName: string, text: string) => Promise<boolean>;
	/** 读本机可用 Agent 清单（自动化选择代理后端用） */
	loadAgents?: () => Promise<readonly AgentAvailability[]>;
	/** 读本机提供方清单（自动化模型选择据此过滤未配置凭证的模型） */
	loadProviders?: () => Promise<readonly ProviderInfo[]>;
	/** 读本机已登记项目（自动化目标目录选择用）；缺省时退化为手填路径输入 */
	loadProjects?: () => Promise<readonly ProjectRecord[]>;
	/** 弹出本机目录选择；取消返回 undefined */
	pickFolder?: () => Promise<string | undefined>;
	/** 把目录登记为项目并返回规范化路径；失败抛错 */
	addProject?: (path: string) => Promise<string>;
	/** 读自动化调度设置（并发上限）；缺省时不显示该控件 */
	loadSettings?: () => Promise<AutomationSettings>;
	/** 保存自动化调度设置 */
	saveSettings?: (settings: AutomationSettings) => Promise<AutomationSettings>;
	/** 某个任务的运行历史 */
	loadRuns: (automationId: string, limit?: number) => Promise<AutomationRun[]>;
	/** 新建或更新任务 */
	saveAutomation: (draft: AutomationDraft) => Promise<AutomationDefinition>;
	/** 删除任务及其运行历史 */
	removeAutomation: (id: string) => Promise<void>;
	/** 手动运行一次 */
	runNow: (id: string) => Promise<AutomationRun>;
	/** 取消一条未终态运行 */
	cancelRun: (runId: string) => Promise<boolean>;
	/** 订阅自动化变化，返回取消订阅函数 */
	subscribe: (listener: () => void) => () => void;
	/** 可选的模型清单；缺省时不显示模型选择 */
	loadModels?: () => Promise<ModelInfo[]>;
}
