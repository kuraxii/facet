/**
 * 会话事件流。
 *
 * 事件都是可序列化的纯数据，主机侧产生、端点原样转发、界面按 type 分派。
 * run_end 之后仍可能有重试与排队工作，需要等待 settled 才能判定会话不再自动继续。
 */
import type { AcpConfigOption, AcpModeState } from "./agent.ts";
import type { ToolOutput } from "./content.ts";
import type { ExtensionUiState, SessionInitialization } from "./extension-ui.ts";
import type { McpSessionServerStatus } from "./mcp.ts";
import type { Message } from "./message.ts";
import type { ModelInfo, ThinkingLevel } from "./model.ts";
import type { ContextUsage, Entry, EntryKind, Maintenance, ToolInfo, TurnPhase } from "./session.ts";

/** 提示级别，用于扩展或主机侧发出的通知。 */
export type NoticeLevel = "info" | "warning" | "error";

/** 流式增量的种类，与消息内容块一一对应。 */
export type DeltaKind = "text" | "thinking" | "toolCall";

/** 会话事件。 */
export type SessionEvent =
	| { type: "initialized"; initialization: SessionInitialization }
	| { type: "ui"; ui: ExtensionUiState }
	/** 阶段或维护动作发生变化 */
	| { type: "phase"; phase: TurnPhase; maintenance: Maintenance | undefined }
	/** 一次底层运行开始 */
	| { type: "run_start" }
	/** 一次底层运行结束，willRetry 为真时后续还有重试 */
	| { type: "run_end"; willRetry: boolean }
	/** 会话不会再自动继续，唯一的终局信号；failure 非空表示这一轮以错误收尾 */
	| { type: "turnFinished"; aborted: boolean; failure: string | undefined }
	| { type: "turn_start" }
	/** 一轮结束，带该轮的工具结果 */
	| { type: "turn_end"; message: Message; toolResults: Message[] }
	/** 消息开始生成 */
	| { type: "message_start"; message: Message }
	/** 流式增量，contentIndex 对应消息内容块的下标 */
	| { type: "message_delta"; contentIndex: number; kind: DeltaKind; delta: string }
	/** 消息完成，这里是权威内容，写盘发生在这一步 */
	| { type: "message_end"; message: Message }
	/** 工具开始执行 */
	| { type: "tool_start"; callId: string; toolName: string; input: unknown }
	/** 工具的流式中间输出 */
	| { type: "tool_update"; callId: string; toolName: string; output: ToolOutput }
	/** 工具执行结束，durationMs 为单调时钟测得的耗时 */
	| {
			type: "tool_end";
			callId: string;
			toolName: string;
			output: ToolOutput;
			isError: boolean;
			durationMs?: number;
	  }
	/** 队列内容变化，用于界面展示排队条 */
	| { type: "queue"; steering: string[]; followUp: string[] }
	/** 追加了一个持久化条目,entryId 可作为读取游标 */
	| { type: "entry"; entryId: string; parentId: string | null; kind: EntryKind }
	/** 会话条目已写盘：若对应先前的某条流式消息，messageSeq 指向该消息的生成序号 */
	| { type: "entry_committed"; entry: Entry; messageSeq?: number }
	| { type: "name"; name: string | undefined }
	| {
			type: "model";
			model: ModelInfo | undefined;
			/** 换模型之后可选的思考档位，界面据此禁用不可选的档 */
			availableThinkingLevels: ThinkingLevel[];
	  }
	| { type: "thinking_level"; level: ThinkingLevel }
	/** 直接执行的命令的流式输出 */
	| { type: "bash_output"; id: string | undefined; delta: string }
	/** ACP 会话模式或动态配置项发生变更 */
	| { type: "acp_state"; mode?: AcpModeState; configOptions?: AcpConfigOption[] }
	/** 工具清单、激活集合或扩展诊断发生变化 */
	| {
			type: "tools";
			tools: ToolInfo[];
			activeToolNames: string[];
			extensionIssues?: string[];
	  }
	/** 会话内 MCP 服务器连接状态发生变化 */
	| { type: "mcp"; servers: McpSessionServerStatus[] }
	/** 会话已完成重载（扩展、技能、系统提示词或 MCP 配置已重新加载） */
	| { type: "reloaded" }
	/** 上下文用量发生变更（如 ACP `usage_update` 实时推送） */
	| { type: "usage"; usage: ContextUsage | undefined }
	/** 扩展或主机侧发出的通知 */
	| { type: "notice"; level: NoticeLevel; message: string };

/** 事件监听器。抛出的错误由分发方隔离，不影响其他监听器。 */
export type SessionEventListener = (event: SessionEvent) => void;
