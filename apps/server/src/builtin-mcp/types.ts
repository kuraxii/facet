/**
 * 内置 MCP 工具定义与依赖契约。
 */
import type { AcpAgentRuntime, PiAgentFactory } from "@facet/agent";
import type { AutomationService } from "../automation-service.ts";
import type { PluginHost } from "../plugin-host.ts";
import type { SessionHub } from "../session-hub.ts";
import type { SessionStore } from "../session-store.ts";

/** MCP 工具注解（对齐 MCP 2025-03-26 规范）。 */
export interface BuiltinMcpToolAnnotations {
	/** 仅读取数据，不产生副作用 */
	readOnlyHint?: boolean;
	/** 可能删除或覆盖数据，或引入外部可执行命令 */
	destructiveHint?: boolean;
	/** 相同入参重复调用无额外副作用 */
	idempotentHint?: boolean;
	/** 是否访问外部网络/未知外部系统 */
	openWorldHint?: boolean;
}

/** 单个工具调用返回值。 */
export interface BuiltinMcpToolResult {
	/** 文本内容块 */
	content: Array<{ type: "text"; text: string }>;
	/** 是否为业务/参数错误 */
	isError?: boolean;
}

/** 单条内置 MCP 工具定义。 */
export interface BuiltinMcpTool {
	/** 工具原名（不含 `mcp__facet__` 前缀） */
	readonly name: string;
	/** 给模型看的用途与参数说明 */
	readonly description: string;
	/** JSON Schema 对象，描述入参结构 */
	readonly inputSchema: Record<string, unknown>;
	/** MCP 工具注解 */
	readonly annotations: BuiltinMcpToolAnnotations;
	/** 是否允许在自动化只读端点（`/mcp/readonly`）暴露并调用（缺省按 `annotations.readOnlyHint` 判定） */
	readonly allowInAutomation?: boolean;
	/** 执行工具调用 */
	execute(args: Record<string, unknown>, deps: BuiltinMcpToolDeps): Promise<BuiltinMcpToolResult>;
}

/** 内置 MCP 工具访问主机服务所需的依赖。 */
export interface BuiltinMcpToolDeps {
	/** 本机自动化调度服务；未启用自动化时缺省 */
	readonly automations?: AutomationService;
	/** 会话与项目登记存储；未启用时缺省 */
	readonly sessionStore?: SessionStore;
	/** 会话调度与通道中心；未启用时缺省 */
	readonly hub?: SessionHub;
	/** 宿主插件管理器；未启用时缺省 */
	readonly plugins?: PluginHost;
	/** ACP 代理后端运行时；未配置 ACP 时缺省（仅返回内置 Pi） */
	readonly acpRuntime?: AcpAgentRuntime;
	/** 会话工厂，用于读写与探测 MCP 服务器配置，以及查询模型与技能 */
	readonly factory: PiAgentFactory;
	/** 托管 Git worktree 的根目录；未配置时禁止新建 worktree */
	readonly worktreeDir?: string;
	/** 临时草稿目录；禁止登记为项目或基于它新建 worktree */
	readonly scratchDir?: string;
	/** 会话记录变更后通知索引与订阅端刷新的回调 */
	readonly touchSession?: (file: string) => void;
	/** 项目列表变更后广播给客户端的回调 */
	readonly publishProjects?: () => void;
	/** Worktree 列表变更后广播给客户端的回调 */
	readonly publishWorktrees?: () => void;
	/** 内置服务器自身名称，用于拦截自我覆盖与删除 */
	readonly builtinName: string;
}

/** 将结构化对象包装成 JSON 文本响应。 */
export function okJson(data: unknown): BuiltinMcpToolResult {
	return {
		content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
	};
}

/** 将错误信息包装成 MCP 工具错误响应。 */
export function errText(message: string): BuiltinMcpToolResult {
	return {
		content: [{ type: "text", text: message }],
		isError: true,
	};
}

/** 提取非空字符串字段；不存在或为空时返回 undefined。 */
export function optionalNonEmptyString(args: Record<string, unknown>, key: string): string | undefined {
	const value = args[key];
	if (typeof value !== "string") {
		return undefined;
	}
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

/** 提取布尔字段；不存在或类型不符时返回 undefined。 */
export function optionalBoolean(args: Record<string, unknown>, key: string): boolean | undefined {
	const value = args[key];
	return typeof value === "boolean" ? value : undefined;
}

/** 提取有限数字字段；不存在或类型不符时返回 undefined。 */
export function optionalNumber(args: Record<string, unknown>, key: string): number | undefined {
	const value = args[key];
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** 提取字符串键值对映射；不存在或结构不符时返回 undefined。 */
export function optionalStringRecord(
	args: Record<string, unknown>,
	key: string,
): Record<string, string> | undefined {
	const value = args[key];
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return undefined;
	}
	const result: Record<string, string> = {};
	for (const [k, v] of Object.entries(value)) {
		if (typeof v !== "string") {
			return undefined;
		}
		result[k] = v;
	}
	return result;
}
