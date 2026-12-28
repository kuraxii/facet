/**
 * 客户端状态。
 *
 * 每个通道一份视图:会话通道只承载元信息与阻塞项,对话通道承载消息与轮次进度。
 * 视图是纯数据,由动作归约出新值,界面按需订阅。
 */

import {
	type AcpConfigOption,
	type AcpModeState,
	type AgentCapabilities,
	type Channel,
	type ContextUsage,
	type DeltaKind,
	type Entry,
	type ExtensionUiState,
	type Maintenance,
	type McpSessionServerStatus,
	type Message,
	type ModelInfo,
	type NoticeLevel,
	PI_AGENT_CAPABILITIES,
	PI_AGENT_ID,
	type QueuedInput,
	type SessionInitialization,
	type SessionSnapshot,
	type SessionStats,
	type ThinkingLevel,
	type ToolInfo,
	type ToolOutput,
	type TurnPhase,
} from "@facet/protocol";

/** 一条工具调用在客户端的呈现状态。 */
export interface ToolCallView {
	/** 调用 id,与消息里的工具调用块、工具结果消息对应 */
	callId: string;
	/** 工具名 */
	toolName: string;
	/** 调用参数 */
	input: unknown;
	/** 最近一次输出,执行中也可能有中间结果 */
	output: ToolOutput | undefined;
	/** 结果是否为失败 */
	isError: boolean;
	/** 是否仍在执行 */
	isRunning: boolean;
	/** 执行耗时,结束后才有 */
	durationMs: number | undefined;
}

/** 流式期累积出来的一段内容。 */
export interface StreamedPart {
	/** 增量的种类,决定渲染成正文、思考还是工具参数 */
	kind: DeltaKind;
	/** 已经累积到的文本 */
	text: string;
}

/**
 * 对话视图里的一项。
 *
 * 视图接收全部类型的会话条目，目前只有带 message 的条目参与渲染；其余条目保留在视图里，
 * 供以后扩展事件展示。实时消息在提升为历史消息之前没有 entry，只有 message。
 */
export interface EntryView {
	/** 视图标识;历史与提升后的消息用条目 id 加前缀,实时消息用主机分配的标识 */
	id: string;
	/** 会话条目;实时消息在本轮 settled 之后由主机补上 */
	entry: Entry | undefined;
	/** 消息内容;usage、session_info 这类条目没有 */
	message: Message | undefined;
	/** 按内容块下标累积的流式片段,收到完整消息后清空 */
	streaming: Readonly<Record<number, StreamedPart>>;
	/** 是否仍在流式写入 */
	isStreaming: boolean;
}

/** 一条提示。 */
export interface NoticeView {
	level: NoticeLevel;
	message: string;
}

/**
 * 会话状态。
 *
 * 订阅时由主机快照建立,之后由会话通道的动作就地更新;同一个字段只有这一个来源。
 */
export interface SessionState {
	/** 所属代理后端标识 */
	readonly agentId: string;
	/** 当前会话支持的功能能力集合 */
	readonly capabilities: AgentCapabilities;
	/** ACP 会话模式状态（仅 ACP 后端可能存在） */
	readonly acpMode: AcpModeState | undefined;
	/** ACP 动态配置项列表（仅 ACP 后端可能存在） */
	readonly acpConfigOptions: readonly AcpConfigOption[];
	/** 扩展初始化状态，独立于本轮生命周期。 */
	readonly initialization: SessionInitialization;
	/** 可重连恢复的扩展交互状态。 */
	readonly extensionUi: ExtensionUiState;
	/** 会话文件路径,内存会话为空 */
	readonly file: string | undefined;
	/** 会话的工作目录 */
	readonly cwd: string;
	/** 会话工作目录在主机磁盘上是否存在（缺失时进入只读降级） */
	readonly cwdExists: boolean;
	/** 当前挂在主会话名下的活跃旁路内存会话标识 */
	readonly sideSessionId: string | undefined;
	readonly title: string | undefined;
	readonly model: ModelInfo | undefined;
	readonly thinkingLevel: ThinkingLevel;
	/** 当前模型可选的思考档位，换模型时随 session/modelChanged 一起更新 */
	readonly availableThinkingLevels: ThinkingLevel[];
	/** 已声明给模型的工具名 */
	readonly activeToolNames: readonly string[];
	/** 全部已注册工具的清单（含是否激活） */
	readonly tools: readonly ToolInfo[];
	/** 扩展与 MCP 加载/重载诊断 */
	readonly extensionIssues: readonly string[];
	/** 会话内各 MCP 服务器的运行期状态 */
	readonly mcpServers: readonly McpSessionServerStatus[];
	/** 本轮的生命周期 */
	readonly phase: TurnPhase;
	/** 与本轮并行的维护动作 */
	readonly maintenance: Maintenance | undefined;
	/** 上下文用量，刚压缩完或估算不出来时为空 */
	readonly contextUsage: ContextUsage | undefined;
	/** 全会话累计统计（含已被压缩掉的历史） */
	readonly stats: SessionStats | undefined;
	readonly queued: QueuedInput;
	/**
	 * 本端有没有一条已经发出去、还没被主机确认的一轮消息。
	 *
	 * 不来自主机快照：《发送在途》是本端的事实，由 `SessionClient` 在派发与核销时写入。
	 * 界面靠它把发送入口锁住，慢回执期间连点不会重复发；排队那条不计入（它只进队列）。
	 */
	/** 会话重载次数（系统上下文变更自动重载或手动重载）；界面据此刷新斜杠命令等派生列表 */
	readonly reloadEpoch: number;
	readonly hasPendingSend: boolean;
}

/** 会话通道的客户端状态。 */
export interface SessionView {
	readonly channel: Channel;
	readonly state: SessionState;
}

/** 对话列表的结构性变更类型（不含流式原地增量更新）。 */
export type ChatMutationKind = "reset" | "prepend" | "append" | "trim";

/** 对话列表最近一次结构性变更；流式原地更新消息内容时对象引用与 `seq` 保持不变。 */
export interface ChatMutation {
	/** 单调递增的结构变更序号 */
	readonly seq: number;
	/** 本次结构变更的语义类型 */
	readonly kind: ChatMutationKind;
}

/** 对话通道的客户端状态:只有内容,回合进度在会话通道上。 */
export interface ChatView {
	readonly channel: Channel;
	readonly items: readonly EntryView[];
	readonly toolCalls: Readonly<Record<string, ToolCallView>>;
	readonly notices: readonly NoticeView[];
	/** 分支指针移动导致历史被整体替换的次数；界面据此把对话滚动位置重新贴到底部 */
	readonly branchEpoch: number;
	/** 最近一次结构性变更；流式原地更新时引用与 seq 均不变 */
	readonly mutation: ChatMutation;
}

/** 生成下一次单调递增的结构性变更标记。 */
export function nextChatMutation(view: ChatView, kind: ChatMutationKind): ChatMutation {
	return { seq: view.mutation.seq + 1, kind };
}

/** 提示条保留的条数 */
const MAX_NOTICES = 50;

/**
 * 对话此刻的状态。
 *
 * 取值穷尽,界面据此决定发送按钮与输入是否可用,不再各自拼布尔量。
 */
export type ChatActivity = "idle" | "running" | "compacting" | "stopping";

/**
 * 由会话状态得出对话此刻的状态。
 *
 * 优先看中止请求,其次看维护动作,最后看本轮阶段。等重试期间也算 running:这一轮还没结束,
 * 发送会打断等待。
 */
export function chatActivity(session: SessionView | undefined): ChatActivity {
	const state = session?.state;
	if (state === undefined) {
		return "idle";
	}
	if (state.phase === "stopping") {
		return "stopping";
	}
	if (state.maintenance?.kind === "compaction") {
		return "compacting";
	}
	if (state.initialization.kind === "starting" || state.extensionUi.prompts.length > 0) {
		return "running";
	}
	if (state.maintenance?.kind === "retry") {
		return "running";
	}
	return state.phase === "idle" ? "idle" : "running";
}

/** 由会话快照建出会话视图。快照缺省时使用空状态。 */
export function createSessionView(channel: Channel, snapshot?: SessionSnapshot): SessionView {
	return {
		channel,
		state: {
			agentId: snapshot?.agentId ?? PI_AGENT_ID,
			capabilities: snapshot?.capabilities ?? PI_AGENT_CAPABILITIES,
			acpMode: snapshot?.acpMode,
			acpConfigOptions: snapshot?.acpConfigOptions ?? [],
			initialization: snapshot?.initialization ?? { kind: "ready" },
			extensionUi: snapshot?.extensionUi ?? { prompts: [] },
			file: snapshot?.file,
			cwd: snapshot?.cwd ?? "",
			cwdExists: snapshot?.cwdExists !== false,
			sideSessionId: snapshot?.sideSessionId,
			title: snapshot?.name,
			model: snapshot?.model,
			thinkingLevel: snapshot?.thinkingLevel ?? "off",
			availableThinkingLevels: snapshot?.availableThinkingLevels ?? [],
			activeToolNames: snapshot?.activeToolNames ?? [],
			tools: snapshot?.tools ?? [],
			extensionIssues: snapshot?.extensionIssues ?? [],
			mcpServers: snapshot?.mcpServers ?? [],
			phase: snapshot?.phase ?? "idle",
			maintenance: snapshot?.maintenance,
			contextUsage: snapshot?.contextUsage,
			stats: snapshot?.stats,
			queued: snapshot?.queued ?? { steering: [], followUp: [] },
			// 快照只描述主机那边的状态；在途发送与重载代次是本端记账，建视图时从零起
			reloadEpoch: 0,
			hasPendingSend: false,
		},
	};
}

/** 建出空的对话视图。 */
export function createChatView(channel: Channel): ChatView {
	return {
		channel,
		items: [],
		toolCalls: {},
		notices: [],
		branchEpoch: 0,
		mutation: { seq: 0, kind: "reset" },
	};
}

/** 追加一条提示并保留最近若干条。 */
export function appendNotice(notices: readonly NoticeView[], notice: NoticeView): readonly NoticeView[] {
	const next = [...notices, notice];
	return next.length > MAX_NOTICES ? next.slice(next.length - MAX_NOTICES) : next;
}
