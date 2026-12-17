/**
 * MCP（Model Context Protocol）服务器配置、探测与项目信任的跨边界契约。
 *
 * 与 pi SDK 的 `mcp.json`（`<agentDir>/mcp.json` 与 `<project>/.pi/mcp.json`）保持同一数据结构，
 * 同时为设置页、项目覆写、连接探测、OAuth 授权与 ACP 后端透传提供类型定义。
 */

/** MCP 工具在模型侧的暴露策略，顺序与默认推荐层级对应。 */
export const MCP_EXPOSURES = ["codemode", "deferred", "direct", "hidden"] as const;

/** MCP 工具暴露策略。 */
export type McpExposure = (typeof MCP_EXPOSURES)[number];

/** MCP HTTP 服务的 OAuth 客户端注册模式。 */
export type McpOAuthClientRegistration = "auto" | "dcr" | "cimd";

/** MCP HTTP 服务的 OAuth 客户端配置，对齐 pi `mcp.json` 中的 `oauth` 字段。 */
export interface McpOAuthConfig {
	/** 预注册的客户端 ID */
	clientId?: string;
	/** 预注册的客户端密钥（支持 `${ENV_VAR}` 或 `!command`） */
	clientSecret?: string;
	/** 本地回环回调端口 */
	callbackPort?: number;
	/** 自定义回调 URL（须为 loopback HTTP） */
	callbackUrl?: string;
	/** 空格分隔的 OAuth scope 列表 */
	scope?: string;
	/** 动态注册时声明的客户端名称 */
	clientName?: string;
	/** 注册方式：`auto`、`dcr` 或 `cimd` */
	clientRegistration?: McpOAuthClientRegistration;
	/** 显式指定的授权服务器 metadata URL */
	authServerMetadataUrl?: string;
}

/** 单个 MCP 服务器的完整配置（stdio 或 streamable HTTP）。 */
export interface McpServerConfig {
	/** 传输类型；缺省时按 `command` / `url` 自动推断 */
	type?: "stdio" | "http" | "streamable-http";
	/** stdio 可执行命令 */
	command?: string;
	/** stdio 启动参数列表 */
	args?: string[];
	/** stdio 环境变量表（值支持 `${VAR}` / `!cmd`） */
	env?: Record<string, string>;
	/** stdio 工作目录（相对路径相对会话 cwd 解析） */
	cwd?: string;
	/** streamable HTTP 服务端点 URL */
	url?: string;
	/** HTTP 请求头（值支持 `${VAR}` / `!cmd`） */
	headers?: Record<string, string>;
	/** HTTP OAuth 配置 */
	oauth?: McpOAuthConfig;
	/** 复用已登录 pi 提供方凭证（仅全局 `mcp.json` 允许） */
	auth?: { provider: string };
	/** 是否启用，默认 true */
	enabled?: boolean;
	/** 单次请求超时秒数，默认 60 */
	timeout?: number;
	/** 服务器一句话功能说明（供系统提示、工具搜索与命名空间描述使用） */
	description?: string;
	/** 服务器默认工具暴露策略，默认 `codemode` */
	exposure?: McpExposure;
	/** 按工具名或 `*` 通配符覆写单个工具的暴露策略 */
	toolExposure?: Record<string, McpExposure>;
}

/** 配置来源作用域。 */
export type McpConfigScope = "global" | "project";

/** 项目级 `.pi/mcp.json` 对全局同名服务器的轻量化覆写字段。 */
export interface McpOverridePatch {
	/** 是否在本项目中启用 */
	enabled?: boolean;
	/** 在本项目中的默认暴露策略 */
	exposure?: McpExposure;
	/** 在本项目中的单工具暴露策略覆写 */
	toolExposure?: Record<string, McpExposure>;
}

/** 列表中的单个 MCP 服务器条目（含来源与项目覆写状态）。 */
export interface McpServerRecord {
	/** 服务器名称 */
	name: string;
	/** 原始定义所在的作用域 */
	scope: McpConfigScope;
	/** 若为全局条目在当前项目被轻量化覆写（仅含 enabled/exposure/toolExposure）则为 true */
	isOverride: boolean;
	/** 项目级轻量化覆写内容（存在覆写时返回） */
	override?: McpOverridePatch;
	/** 合并项目覆写后的生效配置 */
	config: McpServerConfig;
	/** 定义该条目的配置文件路径 */
	source: string;
	/** 若存在项目覆写，记录项目 `.pi/mcp.json` 路径 */
	overrideSource?: string;
	/** 对应 HTTP OAuth 服务是否已在 `mcp-auth.json` 存有 Token */
	hasOAuthTokens: boolean;
}

/** 项目资源信任决策状态。 */
export type McpProjectTrustDecision = "trusted" | "untrusted" | "unset";

/** 主机（及可选项目目录）下的 MCP 配置全量快照。 */
export interface McpConfigState {
	/** 主机全局 `<agentDir>/mcp.json` 路径 */
	globalPath: string;
	/** 当前查询的工作区目录（传 `cwd` 时返回） */
	cwd?: string;
	/** 项目级 `<cwd>/.pi/mcp.json` 路径（传 `cwd` 时返回） */
	projectPath?: string;
	/** 当前项目是否已授予信任 */
	projectTrusted: boolean;
	/** 信任决策的原始三态 */
	trustDecision: McpProjectTrustDecision;
	/** 当前工作区是否存在需要信任确认的项目级资源（`.pi/` / `.agents/skills` 等） */
	requiresTrust: boolean;
	/** 当前工作区磁盘上是否存在 `.pi/mcp.json` */
	hasProjectMcpFile: boolean;
	/** 是否允许由 `codemode` 曝光服务器自动激活 `codemode` 工具 */
	autoEnableCodemode: boolean;
	/** 解析后的服务器列表（含被禁用的条目） */
	servers: McpServerRecord[];
	/** 读取与校验期间发现的格式/冲突错误 */
	errors: string[];
}

/** 探测单个 MCP 服务器后拿到的单个工具摘要。 */
export interface McpToolSummary {
	/** 服务器声明的工具原名 */
	name: string;
	/** 工具说明 */
	description?: string;
	/** 结合服务器 `exposure` 与 `toolExposure` 规则算出的生效暴露策略 */
	effectiveExposure: McpExposure;
	/** 工具注解：是否只读 */
	readOnly?: boolean;
	/** 工具注解：是否破坏性操作 */
	destructive?: boolean;
}

/** 探测与资源清单里的单条 MCP 资源摘要。 */
export interface McpResourceSummary {
	/** 资源 URI 或资源模板的 URI 模板 */
	uri: string;
	/** 资源展示名 */
	name: string;
	/** MIME 类型（若服务器声明） */
	mimeType?: string;
	/** 说明（若服务器声明） */
	description?: string;
}

/** 单次 MCP 连接探测的结果状态。 */
export type McpProbeStatus = "connected" | "needs_auth" | "failed" | "disabled";

/** 单次 MCP 服务器连接探测结果。 */
export interface McpProbeResult {
	/** 被探测的服务器名称 */
	name: string;
	/** 探测状态 */
	status: McpProbeStatus;
	/** 失败或需要认证时的事实说明 */
	error?: string;
	/** 服务器 `initialize` 返回的使用说明 */
	instructions?: string;
	/** 是否声明了 MCP Resources 能力 */
	hasResources: boolean;
	/** 工具清单（仅连接成功时返回） */
	tools: McpToolSummary[];
	/** 资源清单（仅连接成功且服务器声明 Resources 能力时返回） */
	resources: McpResourceSummary[];
	/** 资源模板清单（仅连接成功且服务器声明 Resources 能力时返回） */
	resourceTemplates: McpResourceSummary[];
	/** 探测耗时（毫秒） */
	latencyMs: number;
}

/** 批量导入 `mcpServers` JSON 的结果。 */
export interface McpImportResult {
	/** 导入完成后的最新配置快照 */
	state: McpConfigState;
	/** 成功写入的服务器名称 */
	imported: string[];
	/** 因同名已存在且未勾选覆盖而跳过的服务器名称 */
	skipped: string[];
}

/** 查询与设置项目信任的返回状态。 */
export interface McpProjectTrustStatus {
	/** 规范化后的工作区路径 */
	cwd: string;
	/** 目录下是否存在需要信任确认的项目级资源 */
	requiresTrust: boolean;
	/** 目录下是否存在 `.pi/mcp.json` */
	hasProjectMcp: boolean;
	/** 已保存的决策：`true` 信任、`false` 拒绝、`null` 尚未询问 */
	decision: boolean | null;
}

/** 会话内单个 MCP 服务器的连接状态。 */
export type McpSessionServerState =
	| "connecting"
	| "connected"
	| "needs_auth"
	| "failed"
	| "disconnected"
	| "disabled";

/** 会话快照里单个 MCP 服务器的运行期状态。 */
export interface McpSessionServerStatus {
	/** 服务器名称 */
	name: string;
	/** 连接状态 */
	state: McpSessionServerState;
	/** 已注册工具数量 */
	toolCount: number;
	/** 服务器是否声明 Resources 能力 */
	hasResources: boolean;
	/** 连接失败时的错误事实 */
	error?: string;
	/** 生效的工具暴露策略 */
	exposure?: McpExposure;
}

/** 单个 MCP HTTP 服务器 OAuth 登录的运行状态。 */
export interface McpOAuthStatus {
	/** 本次登录会话标识 */
	loginId: string;
	/** 对应的 MCP 服务器名称 */
	serverName: string;
	/** 当前阶段 */
	phase: "waiting_browser" | "done" | "failed" | "cancelled";
	/** 浏览器授权 URL */
	authUrl?: string;
	/** 失败原因 */
	error?: string;
}
