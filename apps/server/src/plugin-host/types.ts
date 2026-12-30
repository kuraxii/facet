/**
 * 宿主插件管理器内部类型与通用投影/校验辅助。
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type {
	AcpAgentAdapter,
	AcpAgentRuntime,
	ExternalAgentEvent,
	ExternalAgentProbeResult,
	ExternalAgentProviderMeta,
	ExternalAgentSessionBridge,
} from "@facet/agent";
import type {
	ActionFrame,
	AgentAvailability,
	AutomationDefinition,
	AutomationDraft,
	AutomationRun,
	AutomationSummary,
	Entry,
	ImageBlock,
	ModelInfo,
	ModelRef,
	PluginBadge,
	PluginSummary,
	ProjectRecord,
	SessionListItem,
	SessionSnapshot,
	SessionStatus,
	StreamingBehavior,
	TerminalInfo,
	ThinkingLevel,
	WorktreeRecord,
} from "@facet/protocol";
import {
	type ParsedPluginManifest,
	PLUGIN_MANIFEST_FILENAME,
	parsePluginManifest,
} from "../plugin-manifest.ts";

/** 40 位十六进制 Git commit SHA 校验。 */
export const GIT_SHA_PATTERN = /^[0-9a-f]{40}$/i;

/** 插件业务错误：RPC 处理器据此翻成 `rejected`。 */
export class PluginHostError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "PluginHostError";
	}
}

/** 插件注册表里的单条持久化记录。 */
export interface RegistryEntry {
	/** 安装来源（`local:<absPath>` / `git:<url>` / `github:<owner>/<repo>` / `archive:<url>` / `dir:<id>`） */
	source: string;
	/** 磁盘上的插件根目录（相对 `pluginsDir` 托管时直接存绝对路径） */
	installPath: string;
	/** 是否属于 `PluginHost` 托管目录（卸载时删除目录） */
	managed: boolean;
	/** Git 托管插件当前已安装的完整 40 位 commit SHA */
	commit?: string;
	/** GitHub Release 插件当前已安装的标签（如 `v0.2.0`） */
	releaseTag?: string;
	/** 用户意图：是否启用 */
	enabled: boolean;
	/** 用户意图：是否固定到侧栏 */
	pinned: boolean;
	/** 登记安装时间戳（epoch ms） */
	installedAt: number;
}

/** 插件注册表文件结构。 */
export interface RegistryFile {
	version: 1;
	plugins: Record<string, RegistryEntry>;
}

/** 插件后端可调用的私有凭据存储（仅服务端可用，绝不回传前端）。 */
export interface PluginSecretStore {
	get(key: string): Promise<string | undefined>;
	set(key: string, value: string): Promise<void>;
	delete(key: string): Promise<void>;
}

/** 插件创建会话的可选参数。 */
export interface PluginCreateSessionOptions {
	/** 工作目录 */
	cwd?: string;
	/** 初始展示名 */
	name?: string;
	/** 代理后端标识，缺省内置 Pi */
	agentId?: string;
	/** 初始模型 */
	model?: ModelRef;
	/** 初始思考档位 */
	thinkingLevel?: ThinkingLevel;
	/** 插件内子作用域标识（如某个机器人 ID），用于细分 `plugin:<id>:<scope>` 归属 */
	scope?: string;
	/** 是否对侧栏收件箱与清单推送隐藏；缺省 `true` */
	hidden?: boolean;
}

/** 插件打开已有会话的可选参数。 */
export interface PluginOpenSessionOptions {
	/** 工作目录 */
	cwd?: string;
	/** 若附带归属，使用的子作用域标识（仅对无归属新记录或本插件自有记录生效） */
	scope?: string;
	/** 是否标记为侧栏隐藏；未传时保留既有可见性，新记录默认 `false` */
	hidden?: boolean;
}

/** 插件后端可调用的受控会话门面（按插件隔离归属命名空间，供 IM 桥接与编排类插件跨进程调用）。 */
export interface PluginSessionsFacade {
	/** 列出对侧栏可见的普通活跃会话 */
	listSessions(): Promise<SessionListItem[]>;
	/** 只列出当前插件（或指定子 scope）名下的未归档会话 */
	listOwnedSessions(scope?: string): Promise<SessionListItem[]>;
	/** 创建会话，默认归属当前插件且 `hidden: true`（侧栏不可见） */
	createSession(options?: PluginCreateSessionOptions): Promise<SessionSnapshot>;
	/** 打开已有会话（支持续聊） */
	openSession(sessionFile: string, options?: PluginOpenSessionOptions): Promise<SessionSnapshot>;
	/** 向会话发送消息（支持图片附件、流式插话或排队） */
	sendMessage(
		sessionId: string,
		text: string,
		options?: { images?: ImageBlock[]; streamingBehavior?: StreamingBehavior },
	): Promise<void>;
	/** 中止会话当前回合与排队任务 */
	abortSession(sessionId: string): Promise<void>;
	/** 订阅指定会话的对话与会话动作流（含流式增量与回合终局），返回退订函数 */
	subscribeSession(sessionId: string, listener: (frame: ActionFrame) => void): Promise<() => void>;
	/** 持有会话租约，防止空闲回收；返回释放函数 */
	holdSession(sessionId: string): () => void;
	/** 列出主机当前可用模型 */
	listModels(): Promise<ModelInfo[]>;
	/** 切换指定会话的模型 */
	setModel(sessionId: string, model: ModelRef): Promise<void>;
	/** 切换指定会话的思考档位 */
	setThinkingLevel(sessionId: string, level: ThinkingLevel): Promise<void>;
	/** 手动压缩指定会话的较早上下文（仅支持压缩的后端可用） */
	compactSession(sessionId: string, customInstructions?: string): Promise<void>;
	/** 读取指定会话最近若干条历史条目 */
	getSessionHistory(sessionId: string, limit?: number): Promise<Entry[]>;
	/** 查询指定会话文件的实时活动状态 */
	getSessionStatus(sessionFile: string): Promise<SessionStatus>;
	/** 按作用域列出主机上的会话（可选包含隐藏会话） */
	listAllSessions(options?: {
		scope?: "workspace" | "archived";
		includeHidden?: boolean;
	}): Promise<SessionListItem[]>;
	/** 重命名指定会话 */
	renameSession(sessionFile: string, name: string): Promise<void>;
	/** 等待指定运行时会话回到空闲态（超时或结束后自动退订） */
	waitForSessionIdle(
		sessionId: string,
		sessionFile: string,
		timeoutMs?: number,
	): Promise<{ timedOut: boolean; status: SessionStatus }>;
	/** 删除当前插件（或指定子 scope）名下全部会话并返回删除条数 */
	deleteOwnedSessions(scope?: string): Promise<number>;
}

/** 插件后端可调用的项目登记与 Git worktree 受控门面（需声明 `projects` / `worktrees` 权限）。 */
export interface PluginProjectsFacade {
	/** 列出已登记项目 */
	listProjects(): Promise<ProjectRecord[]>;
	/** 登记或更新项目展示名 */
	registerProject(cwd: string, name?: string): Promise<ProjectRecord>;
	/** 从登记表移除项目（不删磁盘文件） */
	unregisterProject(path: string): Promise<void>;
	/** 列出 Git worktree（传入 `projectPath` 时同步扫描外部 linked worktree） */
	listWorktrees(projectPath?: string): Promise<WorktreeRecord[]>;
	/** 在托管目录创建游离 HEAD worktree 并登记 */
	createWorktree(projectPath: string, baseRef?: string): Promise<WorktreeRecord>;
	/** 安全移除 worktree（拦截运行中会话与主仓库根目录） */
	removeWorktree(
		path: string,
		options?: { force?: boolean; deleteBranch?: boolean },
	): Promise<{ removedBranch?: string }>;
}

/** 插件后端可调用的内置终端受控门面（需声明 `terminals` 权限）。 */
export interface PluginTerminalsFacade {
	/** 列出全部终端实例 */
	list(): Promise<TerminalInfo[]>;
	/** 按 ID 获取单个终端信息 */
	get(id: string): Promise<TerminalInfo | undefined>;
	/** 读取终端最近回滚输出（按 `maxChars` 截断尾部，默认 16000 字符） */
	readOutput(
		id: string,
		maxChars?: number,
	): Promise<{ text: string; seq: number; cols: number; rows: number }>;
	/** 创建新的内置终端 */
	create(options?: {
		cwd?: string;
		cols?: number;
		rows?: number;
		title?: string;
		command?: string;
		args?: string[];
	}): Promise<TerminalInfo>;
	/** 向指定终端写入输入 */
	write(id: string, data: string): Promise<void>;
	/** 结束指定终端 */
	kill(id: string): Promise<void>;
}

/** 插件后端可调用的自动化调度受控门面（需声明 `automations` 权限）。 */
export interface PluginAutomationsFacade {
	/** 列出全部自动化任务及最近运行摘要 */
	list(): Promise<AutomationSummary[]>;
	/** 查询指定任务的运行历史 */
	listRuns(automationId: string, limit?: number): Promise<AutomationRun[]>;
	/** 创建或更新自动化任务 */
	save(draft: AutomationDraft): Promise<AutomationDefinition>;
	/** 删除自动化任务及其归属会话 */
	remove(id: string): Promise<void>;
	/** 立即手动触发一次运行 */
	runNow(id: string): Promise<AutomationRun>;
	/** 取消排队或运行中的任务 */
	cancelRun(runId: string): Promise<boolean>;
}

/** 插件后端可调用的宿主通用工具门面。 */
export interface PluginHostUtilityFacade {
	/** 列出主机全部可用代理后端（Pi + 已注册 ACP） */
	listAgents(): Promise<AgentAvailability[]>;
	/** 在宿主系统文件管理器中定位目录或文件（需声明 `host` 权限） */
	revealPath(path: string): Promise<void>;
}

/** 插件向宿主动态注册的外部 ACP 后端描述；`icon` 必填且需通过安全校验。 */
export interface PluginAcpAgentRegistration {
	/** 代理稳定标识（全局唯一，禁止占用 `pi`） */
	readonly id: string;
	/** 展示名称 */
	readonly name: string;
	/** 必填图标（安全图片 data URL 或内置线性图标 slug） */
	readonly icon: string;
	/** 可执行命令名或绝对路径 */
	readonly command: string;
	/** 启动参数 */
	readonly args: readonly string[];
	/** 附加环境变量 */
	readonly env?: Readonly<Record<string, string>>;
	/** 初始启用态，缺省 `true` */
	readonly enabled?: boolean;
	/** 未安装或未登录时的终端指引 */
	readonly loginHint?: string;
	/** 可选的后端行为适配器（兼容旧式直接注册；新插件推荐使用 `ctx.agents.registerProvider` 在子进程内实现完整逻辑） */
	readonly adapter?: AcpAgentAdapter;
}

/** 插件在子进程内实现的外部代理提供者（全部探测、登录、CLI 启停与事件转换均运行在插件进程内）。 */
export interface PluginAgentProvider extends ExternalAgentProviderMeta {
	probe(): Promise<ExternalAgentProbeResult>;
	getDraftConfig?(options: {
		cwd: string;
		configId?: string;
		configValue?: string;
	}): Promise<{ mode?: unknown; configOptions: unknown[] }>;
	loginStart?(): Promise<{ loginId: string; authUrl?: string }>;
	loginSubmit?(loginId: string, code: string): Promise<ExternalAgentProbeResult>;
	loginCancel?(loginId: string): Promise<void>;
	startSession(options: {
		sessionId: string;
		externalSessionId?: string;
		cwd: string;
		name?: string;
		automation?: boolean;
		mcpServers?: readonly unknown[];
		emit: (event: ExternalAgentEvent) => void;
	}): Promise<ExternalAgentSessionBridge>;
}

/** 插件后端可调用的通用外部代理注册门面（推荐：替代宿主内建 ACP 适配器）。 */
export interface PluginAgentsFacade {
	/** 注册一个运行在插件子进程内的外部代理提供者（支持 ACP 或任意自定义协议），返回注销函数 */
	registerProvider(provider: PluginAgentProvider): Promise<() => Promise<void>>;
}

/** 插件后端可调用的 ACP 注册与运维门面。 */
export interface PluginAcpFacade {
	/** 动态注册一个 ACP 后端（强制要求 `icon`），返回注销函数 */
	registerAgent(registration: PluginAcpAgentRegistration): Promise<() => Promise<void>>;
	/** 更新当前插件已注册的 ACP 后端配置或适配器 */
	updateAgent(agentId: string, patch: Partial<Omit<PluginAcpAgentRegistration, "id">>): Promise<void>;
	/** 查询当前插件已注册的后端可用性 */
	getAvailability(agentId: string): Promise<AgentAvailability | undefined>;
	/** 探测当前插件已注册的后端握手与认证状态 */
	probeAgent(agentId: string): Promise<AgentAvailability>;
	/** 启动当前插件已注册后端的交互式登录流程 */
	loginStart(agentId: string): Promise<{ loginId: string; authUrl?: string }>;
	/** 提交授权码完成登录（校验 `loginId` 归属当前插件） */
	loginSubmit(loginId: string, code: string): Promise<AgentAvailability>;
	/** 取消正在进行的登录会话（校验 `loginId` 归属当前插件） */
	loginCancel(loginId: string): Promise<void>;
}

/** 插件向内置 MCP 贡献的工具注解（对齐 MCP 2025-03-26 规范）。 */
export interface PluginMcpToolAnnotations {
	/** 仅读取数据，不产生副作用 */
	readOnlyHint?: boolean;
	/** 可能删除或覆盖数据，或引入外部可执行命令 */
	destructiveHint?: boolean;
	/** 相同入参重复调用无额外副作用 */
	idempotentHint?: boolean;
	/** 是否访问外部网络/未知外部系统 */
	openWorldHint?: boolean;
}

/** 插件 MCP 工具调用返回值（与内置 MCP 文本响应同形）。 */
export interface PluginMcpToolResult {
	/** 文本内容块 */
	content: Array<{ type: "text"; text: string }>;
	/** 是否为业务/参数错误 */
	isError?: boolean;
}

/** 插件通过 `ctx.registerMcpTool` 为自身独立 MCP 服务器注册的工具定义。 */
export interface PluginMcpToolDefinition {
	/** 工具名（在该插件的独立 MCP 服务器内唯一） */
	readonly name: string;
	/** 给模型看的用途与参数说明 */
	readonly description: string;
	/** JSON Schema 对象，描述入参结构 */
	readonly inputSchema: Record<string, unknown>;
	/** MCP 工具注解 */
	readonly annotations?: PluginMcpToolAnnotations;
	/**
	 * 是否允许在自动化只读端点（`/mcp/readonly`）暴露并调用。
	 * 仅在 `annotations.destructiveHint !== true` 时生效，适用于发通知等安全外发场景。
	 */
	readonly allowInAutomation?: boolean;
	/** 执行工具调用；可直接返回 `PluginMcpToolResult`，也可返回任意可序列化对象由宿主自动包装 */
	execute(args: Record<string, unknown>): Promise<unknown> | unknown;
}

/** 已挂载到 `PluginHost` 的单个插件 MCP 工具条目（归属该插件独立 MCP 服务器，不注入默认 `facet` 服务器）。 */
export interface RegisteredPluginMcpTool {
	/** 所属插件 ID */
	readonly pluginId: string;
	/** MCP 工具名（插件独立服务器内唯一，如 `send_message`） */
	readonly name: string;
	/** 工具说明 */
	readonly description: string;
	/** 入参 JSON Schema */
	readonly inputSchema: Record<string, unknown>;
	/** 归一化后的 MCP 工具注解 */
	readonly annotations: PluginMcpToolAnnotations;
	/** 是否允许自动化只读端点调用 */
	readonly allowInAutomation: boolean;
	/** 执行处理器 */
	execute(args: Record<string, unknown>): Promise<unknown> | unknown;
}

/** 单个活跃插件对外提供的独立 MCP 服务器描述。 */
export interface PluginMcpServerDescriptor {
	/** 所属插件 ID（同时作为 MCP 服务器名称） */
	readonly pluginId: string;
	/** 插件版本号 */
	readonly version: string;
	/** 服务器简介 */
	readonly description: string;
	/** 该插件注册的全部 MCP 工具 */
	readonly tools: readonly RegisteredPluginMcpTool[];
}

/** 插件后端 `activate(ctx)` 接收的运行时上下文。 */
export interface FacetPluginRuntimeContext {
	/** 插件标识 */
	readonly pluginId: string;
	/** 插件私有数据目录（已自动创建） */
	readonly dataDir: string;
	/** 插件私有凭据存储 */
	readonly secrets: PluginSecretStore;
	/** 注册可供前端页面 `invokePluginRpc` 调用的 RPC 处理器 */
	registerRpc(method: string, handler: (params: unknown) => Promise<unknown> | unknown): void;
	/** 为当前插件的独立 MCP 服务器注册一个工具，返回注销函数；插件停用或卸载时自动清理 */
	registerMcpTool(tool: PluginMcpToolDefinition): () => void;
	/** 更新侧栏与列表展示的状态点或数字角标 */
	setBadge(badge: PluginBadge | undefined): void;
	/** 主动广播 `plugins/changed` 通知订阅端刷新 */
	emitChanged(): void;
	/** 宿主结构化日志出口 */
	readonly log: {
		info(message: string, details?: Record<string, unknown>): void;
		warn(message: string, details?: Record<string, unknown>): void;
		error(message: string, error?: unknown): void;
	};
	/** 受控会话门面 */
	readonly sessions: PluginSessionsFacade;
	/** 通用外部代理提供者注册门面（代理全部逻辑运行在插件子进程内） */
	readonly agents: PluginAgentsFacade;
	/** 外部 ACP 后端注册与运维门面 */
	readonly acp: PluginAcpFacade;
	/** 项目与 Git worktree 受控门面（按清单权限放行） */
	readonly projects: PluginProjectsFacade;
	/** 内置终端受控门面（按清单权限放行） */
	readonly terminals: PluginTerminalsFacade;
	/** 自动化调度受控门面（按清单权限放行） */
	readonly automations: PluginAutomationsFacade;
	/** 宿主通用工具门面 */
	readonly host: PluginHostUtilityFacade;
}

/** 插件后端 ESM 模块应满足的导出形状。 */
export interface PluginBackendModule {
	activate?: (ctx: FacetPluginRuntimeContext) => Promise<void> | void;
	deactivate?: () => Promise<void> | void;
}

/** 单个已加载插件的内存态。 */
export interface LoadedPlugin {
	entry: RegistryEntry;
	manifest?: ParsedPluginManifest;
	error?: string;
	badge?: PluginBadge;
	/** 最近一次检测到的远端 HEAD 完整 SHA */
	latestCommit?: string;
	/** 最近一次检测到的远端 Release 版本号 */
	latestVersion?: string;
	/** 远端是否存在新提交 */
	updateAvailable?: boolean;
	active: boolean;
	rpcHandlers: Map<string, (params: unknown) => Promise<unknown> | unknown>;
	/** 插件通过 `ctx.registerMcpTool` 注册的独立 MCP 工具表（键为工具名） */
	mcpTools: Map<string, RegisteredPluginMcpTool>;
	/** 插件激活期间创建的会话订阅/租约清理回调；停用或卸载时自动兜底释放 */
	cleanups: Set<() => void>;
	sessions?: PluginSessionsFacade;
	deactivate?: () => Promise<void> | void;
}

/** `PluginHost` 构造参数。 */
export interface PluginHostOptions {
	/** 插件托管根目录 */
	pluginsDir: string;
	/** 插件列表、状态或角标变化时的广播回调 */
	onChanged: () => void;
	/** 按插件 ID 构造隔离的会话门面（真实主机环境使用） */
	sessionsFactory?: (pluginId: string) => PluginSessionsFacade;
	/** 单测用的共享会话门面兜底 */
	sessions?: PluginSessionsFacade;
	/** 宿主共享的通用 ACP 运行时（供多 ACP 插件动态注册） */
	acpRuntime?: AcpAgentRuntime;
	/** 某个 ACP 后端注销前的回调（用于在内存中释放活跃会话，保留历史记录） */
	onAgentUnregistered?: (agentId: string) => void;
	/** 按插件 ID 与声明权限构造项目/Worktree 门面 */
	projectsFactory?: (pluginId: string, permissions: ReadonlySet<string>) => PluginProjectsFacade;
	/** 按插件 ID 与声明权限构造终端门面 */
	terminalsFactory?: (pluginId: string, permissions: ReadonlySet<string>) => PluginTerminalsFacade;
	/** 按插件 ID 与声明权限构造自动化门面 */
	automationsFactory?: (pluginId: string, permissions: ReadonlySet<string>) => PluginAutomationsFacade;
	/** 按插件 ID 与声明权限构造宿主工具门面 */
	hostFactory?: (pluginId: string, permissions: ReadonlySet<string>) => PluginHostUtilityFacade;
	/** 可选自定义 `fetch`（用于单测注入 mock，不访问外网） */
	fetchImpl?: typeof fetch;
	/** 可选的 Plugin Worker 子进程管制参数（单测可调短退避与心跳周期） */
	workerOptions?: {
		readonly entry?: string;
		readonly startTimeoutMs?: number;
		readonly heartbeatIntervalMs?: number;
		readonly heartbeatTimeoutMs?: number;
		readonly maxMissedHeartbeats?: number;
		readonly crashWindowMs?: number;
		readonly maxCrashesInWindow?: number;
		readonly backoffMs?: readonly number[];
		readonly shutdownGraceMs?: number;
	};
}

/** 未注入会话门面时的安全空实现。 */
export const NOOP_SESSIONS: PluginSessionsFacade = {
	listSessions: async () => [],
	listOwnedSessions: async () => [],
	createSession: async () => {
		throw new Error("Session facade is not configured on this host");
	},
	openSession: async () => {
		throw new Error("Session facade is not configured on this host");
	},
	sendMessage: async () => {
		throw new Error("Session facade is not configured on this host");
	},
	abortSession: async () => {
		throw new Error("Session facade is not configured on this host");
	},
	subscribeSession: async () => {
		throw new Error("Session facade is not configured on this host");
	},
	holdSession: () => () => {},
	listModels: async () => [],
	setModel: async () => {
		throw new Error("Session facade is not configured on this host");
	},
	setThinkingLevel: async () => {
		throw new Error("Session facade is not configured on this host");
	},
	compactSession: async () => {
		throw new Error("Session facade is not configured on this host");
	},
	getSessionHistory: async () => [],
	getSessionStatus: async () => ({ activity: "idle", turnOutcome: undefined, pendingInput: 0, seenAt: 0 }),
	listAllSessions: async () => [],
	renameSession: async () => {
		throw new Error("Session facade is not configured on this host");
	},
	waitForSessionIdle: async () => ({
		timedOut: false,
		status: { activity: "idle", turnOutcome: undefined, pendingInput: 0, seenAt: 0 },
	}),
	deleteOwnedSessions: async () => 0,
};

/** 校验插件清单是否声明了指定权限（支持多个可接受的权限名任选其一）。 */
export function requirePluginPermission(
	pluginId: string,
	permissions: ReadonlySet<string>,
	...accepted: readonly string[]
): void {
	for (const perm of accepted) {
		if (permissions.has(perm)) {
			return;
		}
	}
	const label = accepted.join(" | ");
	throw new PluginHostError(`Plugin '${pluginId}' is missing required permission '${label}'`);
}

/** 归一化错误对象为可读文本。 */
export function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** 截取 Git SHA 的前 7 位短哈希。 */
export function shortCommit(sha: string | undefined): string | undefined {
	if (sha === undefined || !GIT_SHA_PATTERN.test(sha)) {
		return undefined;
	}
	return sha.slice(0, 7).toLowerCase();
}

/** 将内部记录投影为协议摘要。 */
export function toSummary(id: string, state: LoadedPlugin): PluginSummary {
	const manifest = state.manifest;
	const status: PluginSummary["status"] =
		state.error !== undefined ? "error" : state.entry.enabled ? "enabled" : "disabled";
	const installedCommit = shortCommit(state.entry.commit);
	const latestCommit = shortCommit(state.latestCommit);
	return {
		id,
		name: manifest?.name ?? id,
		version: manifest?.version ?? "0.0.0",
		description: manifest?.description ?? "",
		source: state.entry.source,
		...(manifest?.icon === undefined ? {} : { icon: manifest.icon }),
		status,
		enabled: state.entry.enabled,
		pinned: state.entry.pinned,
		pages: manifest?.pages ?? [],
		...(state.badge === undefined ? {} : { badge: state.badge }),
		...(state.error === undefined ? {} : { error: state.error }),
		...(installedCommit === undefined ? {} : { installedCommit }),
		...(latestCommit === undefined ? {} : { latestCommit }),
		...(state.latestVersion === undefined ? {} : { latestVersion: state.latestVersion }),
		...(state.updateAvailable === true ? { updateAvailable: true } : {}),
		installedAt: state.entry.installedAt,
	};
}

/** 从插件目录读取并校验 `facet-plugin.json`。 */
export async function readManifestFromDir(dir: string): Promise<ParsedPluginManifest> {
	const manifestPath = join(dir, PLUGIN_MANIFEST_FILENAME);
	let text: string;
	try {
		text = await readFile(manifestPath, "utf8");
	} catch {
		throw new PluginHostError(`Missing ${PLUGIN_MANIFEST_FILENAME} in ${dir}`);
	}
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch (error) {
		throw new PluginHostError(`Invalid JSON in ${PLUGIN_MANIFEST_FILENAME}: ${errorText(error)}`);
	}
	const parsed = parsePluginManifest(raw);
	if (!parsed.ok) {
		throw new PluginHostError(parsed.error);
	}
	return parsed.manifest;
}
