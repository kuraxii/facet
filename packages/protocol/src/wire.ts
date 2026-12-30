/**
 * 线格式。
 *
 * 连接建立后主机先发 hello(带本次连接分配的端标识与协议版本),之后端点发请求、主机回响应。
 * 状态变更一律走 action 帧,按通道定序并可回放;请求只用于查询与生命周期,写操作没有响应,
 * 被拒时以带 rejectionReason 的 action 帧回给发起方。
 */

import type { Static, TSchema } from "typebox";
import type { Action, ActionOrigin } from "./action.ts";
import type { AcpAgentProfile, AcpConfigOption, AcpModeState, AgentAvailability } from "./agent.ts";
import type {
	AutomationDefinition,
	AutomationRun,
	AutomationSettings,
	AutomationSummary,
} from "./automation.ts";
import type { Channel } from "./channel.ts";
import type { SlashCommand } from "./command.ts";
import type { FileContent, FileEntry, FileWriteResult } from "./file.ts";
import type { GitBranchesResult, GitCommitDetail, GitCommits, GitDiff, GitStatus } from "./git.ts";
import type { McpConfigState, McpImportResult, McpOAuthStatus, McpProbeResult } from "./mcp.ts";
import type { AgentDefaults, CustomProviderInfo, ModelInfo, ProviderInfo, UpstreamModel } from "./model.ts";
import type { PackageListResult } from "./package.ts";
import type { PluginDetail, PluginPageDocument, PluginRpcResult, PluginSummary } from "./plugin.ts";
import type { ProjectRecord, WorktreeRecord } from "./project.ts";
import type { PairingCodeResult, RemoteAccessStatus } from "./remote-access.ts";
import type { DISPATCH_SCHEMAS, REQUEST_SCHEMAS } from "./schema/contracts.ts";
import type { ContextBreakdown, Entry, SessionListItem, SessionSnapshot } from "./session.ts";
import type { FacetSettings } from "./settings.ts";
import type { TerminalInfo, TerminalProfileInfo } from "./terminal.ts";

/** 主机上已发现的单个技能摘要。 */
export interface SkillInfo {
	/** 技能唯一名称 */
	name: string;
	/** 技能简介 */
	description: string;
	/** 是否来自 Facet 内置技能目录；被用户同名技能覆盖时为 false */
	builtin: boolean;
	/** 是否禁止模型自动触发（仅支持手动调用） */
	disableModelInvocation: boolean;
}

/** 线格式版本。不兼容的改动递增此值，端点据此协商或拒绝握手。 */
export const PROTOCOL_VERSION = 3;

/** 当前实现支持的最低线格式版本（含）。 */
export const MIN_PROTOCOL_VERSION = 3;

/** 当前实现支持的最高线格式版本（含）。 */
export const MAX_PROTOCOL_VERSION = 3;

/**
 * 校验客户端声明的版本区间并算出双方共同支持的最高版本。
 *
 * 缺省字段按旧端兼容口径（仅支持版本 `3`）处理；区间不合法（非正整数或下界高于上界）或与
 * 主机区间 `[MIN_PROTOCOL_VERSION, MAX_PROTOCOL_VERSION]` 无交集时返回 `undefined`。
 */
export function negotiateProtocolVersion(min?: number, max?: number): number | undefined {
	const clientMin = min === undefined ? 3 : min;
	const clientMax = max === undefined ? (min === undefined ? 3 : clientMin) : max;
	if (
		!Number.isInteger(clientMin) ||
		!Number.isInteger(clientMax) ||
		clientMin <= 0 ||
		clientMin > clientMax
	) {
		return undefined;
	}
	const low = Math.max(clientMin, MIN_PROTOCOL_VERSION);
	const high = Math.min(clientMax, MAX_PROTOCOL_VERSION);
	return low <= high ? high : undefined;
}

/** 端侧校验主机 `hello.protocolVersion` 是否落在当前支持区间内。 */
export function isProtocolVersionSupported(version: number): boolean {
	return Number.isInteger(version) && version >= MIN_PROTOCOL_VERSION && version <= MAX_PROTOCOL_VERSION;
}

/** 主机上报的能力标记,端点据此隐藏不可用的入口。 */
export type Capability = "dispatch" | "tools" | "compaction" | "terminal" | "extensionUi" | "heartbeat";

/**
 * 这条连接的权限档。
 *
 * admin 是本机连接，能改设置与凭证、增删项目、结束主机；operator 是允许操作项目的远程
 * 连接，能发消息、停止与应答交互；viewer 是只读的远程连接，只能看。
 */
export type ClientRole = "admin" | "operator" | "viewer";

/**
 * 连接从哪一端发起。
 *
 * desktop 是桌面主进程打开的通道，可能是本机 socket，也可能是 SSH 隧道；web 是浏览器页面里
 * 直接连的 WebSocket。凭证与设置只在 desktop 入口放行：SSH 已经是一道认证，浏览器
 * 只有一个令牌。
 */
export type ClientEntry = "desktop" | "web";

/** 请求失败的分类。端点按 code 决定提示方式,message 仅用于展示与日志。 */
export type ErrorCode =
	/** 方法名未知或该版本不支持 */
	| "unknown_method"
	/** 参数缺失或结构不符 */
	| "bad_params"
	/** 通道 URI 无法解析或该通道未实现 */
	| "unknown_channel"
	/** 会话不存在或已被释放 */
	| "unknown_session"
	/** 会话已归档：读得到历史，写一律拒绝，要先解档 */
	| "session_archived"
	/** 主机侧拒绝执行,例如会话正在运行而动作未指定投递方式 */
	| "rejected"
	/** 文件或目录不存在 */
	| "file_not_found"
	/** 路径不在项目根内，含符号链接指到根外 */
	| "outside_project"
	/** 目标不是文件 */
	| "not_a_file"
	/** 目标不是目录 */
	| "not_a_directory"
	/** 文件超过读写上限 */
	| "file_too_large"
	/** 文件在磁盘上已被改动，与预期版本不一致 */
	| "file_conflict"
	/** Worktree 存在未提交改动或未合入提交，需显式强制确认才能删除 */
	| "worktree_dirty"
	/** 握手阶段协议版本区间无交集，客户端不得重连 */
	| "incompatible_protocol"
	/** 主机侧内部错误 */
	| "internal";

/** 失败详情。 */
export interface ProtocolError {
	code: ErrorCode;
	message: string;
}

/** 连接建立后主机立即发出的首帧。 */
export interface HelloFrame {
	type: "hello";
	protocolVersion: number;
	/** 主机标识,同一次进程运行内保持不变 */
	hostId: string;
	/** 主机展示名 */
	hostName: string;
	/** 本次连接分配的端标识,派发动作时主机把它回填到 origin */
	clientId: string;
	/** 这条连接能做什么 */
	role: ClientRole;
	/** 这条连接能不能改设置、凭证这类主机配置 */
	canManage: boolean;
	/** 主机实际生效的 pi 数据目录，远端排查时看它 */
	agentDir: string;
	capabilities: Capability[];
}

/**
 * 连接建立后的第一帧。
 *
 * 主机校验通过才发 hello；令牌不对直接断开，端点拿不到 hello 也就无法发请求。
 * 不设令牌的主机用 `withoutToken` 显式声明，用来隔离本地调试环境。
 */
export interface AuthFrame {
	type: "auth";
	token: string;
	/**
	 * 请求的权限档。
	 *
	 * 缺省按管理档处理（本机连接）；远程端自己声明要只读还是操作档，主机会按自己的配置
	 * 收窄。能拿到令牌就等于能用这台主机，所以这里限制的是操作习惯，不是安全边界。
	 */
	role?: "operator" | "viewer";
	/**
	 * 连接来源，缺省按 desktop 算。
	 *
	 * 浏览器里那套界面自己声明 web；桌面主进程与它的 SSH 通道不声明。
	 */
	entry?: ClientEntry;
	/** 端侧支持的最低协议版本；缺省与 `maxProtocolVersion` 一起按仅支持 3 处理 */
	minProtocolVersion?: number;
	/** 端侧支持的最高协议版本；缺省按 3 处理 */
	maxProtocolVersion?: number;
}

/** 认证或协议版本协商失败时主机关闭连接前发出的拒绝帧。 */
export interface AuthRejectedFrame {
	type: "auth_rejected";
	/** 失败分类，端侧据此决定是否停止自动重连 */
	code: "incompatible_protocol" | "auth_required" | "token_mismatch";
	/** 展示与日志用说明 */
	message: string;
}

/** 未认证 TCP 连接发送的一次性配对请求帧，用限时配对码换取独立设备 Token。 */
export interface PairFrame {
	type: "pair";
	/** 宿主端签发的一次性配对码 */
	code: string;
	/** 发起配对的客户端设备名称 */
	deviceName: string;
}

/** 一次性配对请求的结果帧；发完即关闭连接，对端随后持 `deviceToken` 走常规 `auth` 握手。 */
export type PairResultFrame =
	| {
			type: "pair_result";
			ok: true;
			deviceId: string;
			deviceToken: string;
			hostName: string;
	  }
	| {
			type: "pair_result";
			ok: false;
			message: string;
	  };

/** 端点发出的请求。id 由端点生成,响应原样带回。 */
export interface RequestFrame {
	type: "request";
	/** 请求 id,同一连接内唯一 */
	id: string;
	method: RequestMethod;
	params?: unknown;
}

/** 主机对请求的应答。ok 为 false 时带错误详情。 */
export type ResponseFrame =
	| { type: "response"; id: string; ok: true; data: unknown }
	| { type: "response"; id: string; ok: false; error: ProtocolError };

/**
 * 端点派发的动作。
 *
 * clientSeq 由端点自己递增,主机把它连同 clientId 写进回放的 origin,
 * 端点重连后据此对账,避免同一条动作生效两次。
 */
export interface DispatchFrame {
	type: "dispatch";
	channel: Channel;
	clientSeq: number;
	action: Action;
}

/** 主机推送的动作帧。 */
export interface ActionFrame {
	type: "action";
	channel: Channel;
	action: Action;
	/** 通道内的递增序号,从 1 开始 */
	serverSeq: number;
	/** 动作来源,缺省表示主机侧产生 */
	origin: ActionOrigin | undefined;
	/** 主机拒绝该动作时的说明;出现即表示该动作未被应用 */
	rejectionReason?: string;
	/** 主机拒绝该动作时的机器可读错误码 */
	rejectionCode?: ErrorCode;
}

/** 主机对一条客户端派发的统一受理回执。不进 ActionFrame，也不占通道 serverSeq。 */
export interface DispatchAckFrame {
	type: "dispatch_ack";
	/** 原样回发发起方 `DispatchFrame` 的 `channel` */
	channel: Channel;
	/** 被受理的动作种类，例如 `"chat/turnStarted"` 或 `"session/compact"` */
	actionType: string;
	/** 动作来源（`clientId` + `clientSeq`），与 `RejectedActionFrame` 对称 */
	origin: ActionOrigin;
	/** 动作是否已被会话消费为一条用户输入；为真时发起端据此收起草稿 */
	handled?: boolean;
}

/** 端侧发往主机的应用层心跳探测。 */
export interface PingFrame {
	type: "ping";
	/** 发起时间戳（毫秒），原样回显或用于观测，不参与协议语义 */
	ts?: number;
}

/** 主机侧发往端点的应用层心跳应答。 */
export interface PongFrame {
	type: "pong";
	/** 回显客户端携带的时间戳（毫秒） */
	ts?: number;
}

/** 主机发往端点的帧。 */
export type ServerFrame =
	| HelloFrame
	| ResponseFrame
	| ActionFrame
	| DispatchAckFrame
	| AuthRejectedFrame
	| PongFrame;

/**
 * 被拒动作的回显。
 *
 * 主机拒绝一条派发时把客户端发来的动作原样带回，端点只读 `type` 认出是哪一类动作、
 * 并按 `origin` 核销自己的发送。被拒的动作不保证符合契约，因此这里只声明它是一个
 * 带 `type` 的对象。
 */
export interface ActionEcho {
	/** 动作种类，原样回显 */
	type: string;
}

/** 主机发出的一条被拒动作帧：动作原样回显，`rejectionReason` 一定在。 */
export interface RejectedActionFrame {
	type: "action";
	channel: Channel;
	action: ActionEcho;
	/** 通道内的序号，取该通道当前已发的最后一个 */
	serverSeq: number;
	/** 动作来源，缺省表示主机侧产生 */
	origin: ActionOrigin | undefined;
	/** 拒绝原因 */
	rejectionReason: string;
	/** 机器可读拒绝分类 */
	rejectionCode?: ErrorCode;
}

/** 一条动作帧：正常动作，或被拒时回显动作的那一种。 */
export type ServerActionFrame = ActionFrame | RejectedActionFrame;

/** 主机写出的帧：正常帧，加上拒绝时回显动作的那一种。 */
export type OutboundFrame = ServerFrame | RejectedActionFrame;

/** 端点发往主机的帧。 */
export type ClientFrame = AuthFrame | RequestFrame | DispatchFrame | PingFrame;

/** 订阅结果。 */
export interface SubscribeResult {
	/** 订阅完成时的通道序号 */
	seq: number;
	/** 为真表示 since 之后的部分动作已不在缓冲内,端点需要重新读取快照与历史 */
	resync: boolean;
	/** 订阅会话通道时返回会话快照;对话通道不返回,历史经 entries 分页取得 */
	session?: SessionSnapshot;
}

/** 一条参数 Schema 推导出来的静态类型。 */
type ParamsOf<Entry> = Entry extends { params: infer Schema extends TSchema } ? Static<Schema> : never;

/** 一条动作 Schema 推导出来的静态类型。 */
type ActionOf<Entry> = Entry extends { action: infer Schema extends TSchema } ? Static<Schema> : never;

/**
 * 每条请求的参数。
 *
 * 形状来自 `schema/contracts.ts` 里的参数 Schema：同一个定义既是运行时的校验（经
 * `generated/checks.ts`），也是这里的类型。手写一份平行声明会和校验漂开。
 */
export type RequestParams = {
	[K in keyof typeof REQUEST_SCHEMAS]: ParamsOf<(typeof REQUEST_SCHEMAS)[K]>;
};

/**
 * 客户端可派发动作按 `type` 映射的形状，直接由 `DISPATCH_SCHEMAS` 推导。
 *
 * 网关与动作处理器共享这份类型，避免在服务端再手写一份平行联合。
 */
export type DispatchActionMap = {
	[K in keyof typeof DISPATCH_SCHEMAS]: ActionOf<(typeof DISPATCH_SCHEMAS)[K]>;
};

/** 客户端可派发动作的联合类型。 */
export type DispatchAction = DispatchActionMap[keyof DispatchActionMap];

/** 每条请求的应答数据。 */
/** 会话大纲里的单轮轻量索引项（按用户消息分轮，不含完整正文与工具输出）。 */
export interface SessionOutlineTurn {
	/** 该轮用户消息的稳定条目 id */
	readonly entryId: string;
	/** 从 1 开始的轮次序号 */
	readonly index: number;
	/** 用户提问摘要（纯文本，截断） */
	readonly prompt: string;
	/** 该轮助手首条文本回复摘要（纯文本，截断） */
	readonly reply?: string;
	/** 该轮用户消息的时间戳（毫秒） */
	readonly timestamp?: number;
}

export interface RequestResults {
	respondUi: { accepted: boolean };
	/** 每条带上主机侧此刻的状态，重连后一次往返就能把本地的状态对齐 */
	listSessions: { sessions: SessionListItem[] };
	listCommands: { commands: SlashCommand[] };
	busySessions: { files: string[] };
	createSession: SessionSnapshot;
	openSession: SessionSnapshot;
	forkSession: SessionSnapshot;
	/** 为主会话幂等获取或派生一个不落盘的旁路内存会话（`forceNew` 为真时先回收旧旁路再新建） */
	createSideSession: SessionSnapshot;
	/** 只销毁会话、不动会话文件：内存会话靠它回收 */
	releaseSession: Record<string, never>;
	/** 重载会话扩展与 MCP 配置并返回最新快照 */
	reloadSession: SessionSnapshot;
	snapshot: SessionSnapshot;
	contextDetails: ContextBreakdown;
	entries: { entries: Entry[]; nextCursor: string | undefined };
	/** 按锚点拉取双向历史窗口（`olderCursor` / `newerCursor` 为空表示对应方向已到边界） */
	entriesWindow: { entries: Entry[]; olderCursor: string | undefined; newerCursor: string | undefined };
	/** 轻量会话大纲索引 */
	sessionOutline: { turns: SessionOutlineTurn[]; total: number };
	/** 末端为当前叶子,按从早到晚排列 */
	entriesAfter: { entries: Entry[]; leafId: string | null };
	subscribe: SubscribeResult;
	unsubscribe: Record<string, never>;
	models: { models: ModelInfo[] };
	availableModels: { models: ModelInfo[] };
	providers: { providers: ProviderInfo[] };
	listDirectory: { entries: FileEntry[] };
	readFile: FileContent;
	writeFile: FileWriteResult;
	gitStatus: GitStatus;
	gitDiff: GitDiff;
	gitCreateCommit: Record<string, never>;
	gitAmendCommit: Record<string, never>;
	gitPush: Record<string, never>;
	gitBranches: GitBranchesResult;
	gitCheckout: GitBranchesResult;
	gitCommits: GitCommits;
	gitCommit: GitCommitDetail;
	gitCommitDiff: GitDiff;
	/** 在主机侧文件管理器打开一个目录，没有返回值 */
	revealPath: Record<string, never>;
	pinSession: Record<string, never>;
	settleSession: Record<string, never>;
	unsettleSession: Record<string, never>;
	archiveSession: Record<string, never>;
	unarchiveSession: Record<string, never>;
	renameSession: Record<string, never>;
	autoRenameSession: { name: string };
	deleteSession: Record<string, never>;
	markSessionsSeen: Record<string, never>;
	listProjects: { projects: ProjectRecord[] };
	addProject: { project: ProjectRecord; projects: ProjectRecord[] };
	renameProject: { project: ProjectRecord; projects: ProjectRecord[] };
	removeProject: { projects: ProjectRecord[] };
	listWorktrees: { worktrees: WorktreeRecord[] };
	removeWorktree: { worktrees: WorktreeRecord[]; removedBranch?: string };
	getSettings: { settings: FacetSettings };
	updateSettings: { settings: FacetSettings };
	/** 用户级 AGENTS.md 所在路径；本机存在 ~/.pi 目录时 piInstalled 为真 */
	getAgentsPrompt: { content: string; path: string; defaultContent?: string; piInstalled?: boolean };
	/** 写入用户级 AGENTS.md，返回实际写入的内容与路径 */
	setAgentsPrompt: { content: string; path: string };
	/** 把全局指令同步到 pi 的用户级 AGENTS.md，返回目标路径 */
	syncAgentsPromptToPi: { path: string };
	/** 用户级 APPEND_SYSTEM.md 所在路径 */
	getAppendPrompt: { content: string; path: string; defaultContent?: string };
	/** 写入用户级 APPEND_SYSTEM.md，返回实际写入的内容与路径 */
	setAppendPrompt: { content: string; path: string };
	/** 获取本机远程 TCP 接入状态、本机网卡地址与已配对设备列表 */
	getRemoteAccess: RemoteAccessStatus;
	/** 热启停本机远程 TCP 监听或更新端口 */
	setRemoteAccess: RemoteAccessStatus;
	/** 生成一个 5 分钟有效、单次使用的一次性配对码 */
	createPairingCode: PairingCodeResult;
	/** 吊销一台已配对设备并立即断开其在线连接 */
	revokePairedDevice: RemoteAccessStatus;
	/** pi 自己的默认设置：新建会话时由它开局 */
	getAgentDefaults: AgentDefaults;
	setAgentDefaults: AgentDefaults;
	saveCredential: { providers: ProviderInfo[] };
	deleteCredential: { providers: ProviderInfo[] };
	/** 登录已经开始，后续进展走 `models:/<hostId>` 通道；同一提供方同时只允许一次 */
	providerLoginStart: { loginId: string };
	/** accepted 为假表示这一步已经不需要回答了（回调先回来或整条被取消） */
	providerLoginRespond: { accepted: boolean };
	providerLoginCancel: { cancelled: boolean };
	diagnostics: { text: string };
	testModel: { ok: boolean; latencyMs: number; message?: string };
	listCustomProviders: { providers: CustomProviderInfo[] };
	/** baseUrl 是实际可用的基址：裸站点根补上 /v1 之后与用户填的不同，界面据此回填 */
	fetchProviderModels: { models: UpstreamModel[]; baseUrl: string };
	saveCustomProvider: { providers: CustomProviderInfo[] };
	removeCustomProvider: { providers: CustomProviderInfo[] };
	listAgents: { agents: AgentAvailability[]; profiles: AcpAgentProfile[] };
	probeAgent: { agent: AgentAvailability };
	getAcpDraftConfig: { mode?: AcpModeState; configOptions: AcpConfigOption[] };
	acpLoginStart: { loginId: string; authUrl?: string };
	acpLoginSubmit: { agent: AgentAvailability };
	acpLoginCancel: Record<string, never>;
	getMcpConfig: McpConfigState;
	saveMcpServer: McpConfigState;
	setMcpProjectOverride: McpConfigState;
	removeMcpServer: McpConfigState;
	probeMcpServer: McpProbeResult;
	importMcpServers: McpImportResult;
	mcpOAuthStart: McpOAuthStatus;
	mcpOAuthStatus: McpOAuthStatus;
	mcpOAuthSubmitRedirect: McpOAuthStatus;
	mcpOAuthCancel: { cancelled: boolean };
	mcpOAuthLogout: McpConfigState;
	/** 本机全部自动化任务与各自最近一次运行 */
	listAutomations: { automations: AutomationSummary[] };
	getAutomationSettings: { settings: AutomationSettings };
	saveAutomationSettings: { settings: AutomationSettings };
	exportAutomations: { json: string };
	importAutomations: { automations: AutomationDefinition[] };
	/** 某个自动化任务的运行历史，从新到旧 */
	listAutomationRuns: { runs: AutomationRun[] };
	/** 保存后的任务定义 */
	saveAutomation: { automation: AutomationDefinition };
	removeAutomation: Record<string, never>;
	/** 手动运行刚创建的运行记录 */
	runAutomationNow: { run: AutomationRun };
	/** cancelled 为假表示那条运行已经结束 */
	cancelAutomationRun: { cancelled: boolean };
	listTerminals: { terminals: TerminalInfo[] };
	/** 主机上可用的终端，顺序即「更可能是用户想要的」顺序 */
	listTerminalProfiles: { profiles: TerminalProfileInfo[] };
	/** 主机上可见的内置与用户技能摘要 */
	listSkills: { skills: SkillInfo[] };
	/** 主机上已配置的扩展与技能包及诊断 */
	listPackages: PackageListResult;
	/** 安装扩展/技能包并返回最新包列表 */
	installPackage: PackageListResult;
	/** 卸载扩展/技能包并返回最新包列表 */
	removePackage: PackageListResult;
	/** 更新指定或全部扩展/技能包并返回最新包列表 */
	updatePackages: PackageListResult;
	/** 列出本机全部已安装宿主插件摘要 */
	listPlugins: { plugins: PluginSummary[] };
	/** 获取单个宿主插件详情、README 与权限声明 */
	getPluginDetail: PluginDetail;
	/** 安装宿主插件（本地路径或 Git 地址）并返回新增项与最新列表 */
	installPlugin: { plugin: PluginSummary; plugins: PluginSummary[] };
	/** 检测全部 Git 托管插件是否存在远端新提交并返回最新列表 */
	checkPluginUpdates: { plugins: PluginSummary[] };
	/** 更新指定或全部可更新插件，或热重载本地直挂插件 */
	updatePlugin: { plugin?: PluginSummary; plugins: PluginSummary[]; updatedIds: string[] };
	/** 卸载宿主插件并返回最新列表 */
	removePlugin: { plugins: PluginSummary[] };
	/** 启用或停用宿主插件并返回变更项与最新列表 */
	setPluginEnabled: { plugin: PluginSummary; plugins: PluginSummary[] };
	/** 固定或取消固定宿主插件到侧栏并返回变更项与最新列表 */
	setPluginPinned: { plugin: PluginSummary; plugins: PluginSummary[] };
	/** 获取安全内联后的插件页面 HTML 文档 */
	getPluginPageHtml: PluginPageDocument;
	/** 调用已启用插件注册的后端 RPC */
	invokePluginRpc: PluginRpcResult;
	createTerminal: { terminal: TerminalInfo };
	writeTerminal: Record<string, never>;
	resizeTerminal: Record<string, never>;
	killTerminal: Record<string, never>;
	ackTerminal: Record<string, never>;
	/** text 是回滚缓冲里的可见文本，seq 是当前通道序号，端从 seq 之后接着收增量 */
	serializeTerminal: { text: string; seq: number; cols: number; rows: number };
}

/** 请求方法名。 */
export type RequestMethod = keyof RequestParams;
