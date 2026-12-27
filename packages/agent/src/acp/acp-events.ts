/**
 * ACP 协议事件与配置结构的纯函数转换器。
 *
 * 将 ACP v1 的 `SessionUpdate`、权限请求、模式/动态配置项与输入内容块转换为 Facet 协议的
 * 纯 JSON 数据结构，同时支持 `session/load` 历史重放与实时流式回合两种模式，不碰进程与定时器。
 */
import type {
	ContentBlock as AcpContentBlock,
	PermissionOption as AcpPermissionOption,
	RequestPermissionRequest as AcpRequestPermissionRequest,
	SessionConfigOption as AcpSessionConfigOption,
	SessionModeState as AcpSessionModeState,
	SessionUpdate as AcpSessionUpdate,
	ToolCallContent as AcpToolCallContent,
} from "@agentclientprotocol/sdk";
import type {
	AcpConfigOption,
	AcpConfigOptionChoice,
	AcpModeState,
	AssistantMessage,
	ContentBlock,
	ContextRef,
	ContextUsage,
	Entry,
	ImageBlock,
	InputBlock,
	Message,
	SessionEvent,
	SlashCommand,
	TextMention,
	ToolOutput,
	UiPrompt,
	Usage,
	UserMessage,
} from "@facet/protocol";
import { stripImageIdentity, stripTurnContextEnvelope } from "../turn-context.ts";

const EMPTY_USAGE = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	reasoning: 0,
	totalTokens: 0,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

/** 客户端叠加的全放行模式标识（仅当后端适配器声明 `fullAccess` 时附加）。 */
export const ACP_FULL_ACCESS_MODE_ID = "full-access";

/** 后端全放行模式配置（线协议保持默认模式，由客户端对权限请求自动回复放行）。 */
export interface AcpFullAccessConfig {
	/** 展示给用户的模式名（如 `"Full access"`） */
	readonly label: string;
	/** 模式说明（可选） */
	readonly description?: string;
	/** 发往后端线协议的 mode 值（如 `"default"`） */
	readonly wireModeId: string;
	/** 客户端收到非提问类的 `session/request_permission` 时是否自动回复 `allow_once` */
	readonly autoApproveRequests?: boolean;
}

/** 后端工具调用字段归一化结果（缺省字段表示沿用原始值）。 */
export interface AcpToolUpdateNormalization {
	/** 归一化后的工具名 */
	readonly toolName?: string;
	/** 归一化后的工具入参 */
	readonly rawInput?: unknown;
	/** 归一化后的工具原始输出 */
	readonly rawOutput?: unknown;
}

/** 具体 ACP 后端的认证配置（由适配器声明，通用层按需触发 `authenticate` 与链接捕获）。 */
export interface AcpAuthConfig {
	/** `authenticate` 请求使用的 `methodId`（如 `"oauth-personal"`） */
	readonly methodId: string;
	/** 发起交互式登录的子命令参数，缺省为 `[...profile.args, "--login"]` */
	readonly loginArgs?: readonly string[];
	/** 准备子进程环境变量（例如清理干扰变量、禁用后台自动更新） */
	readonly prepareEnv?: (baseEnv: NodeJS.ProcessEnv) => NodeJS.ProcessEnv;
	/** 从子进程输出行中提取 OAuth 授权链接 */
	readonly extractAuthUrl?: (line: string) => string | undefined;
}

/**
 * 具体 ACP 后端适配器契约。
 *
 * 原生模式原样透传、权限边界交还给后端；适配器只在必要处提供全放行策略、提问识别、
 * 高危安全提示提取、命令过滤、工具字段归一化、命令查找回退与认证配置。
 */
export interface AcpAgentAdapter {
	/** 可选的全放行模式配置（后端原生未提供 full-access mode 时使用） */
	readonly fullAccess?: AcpFullAccessConfig;
	/** 识别借用 `session/request_permission` 通道发出的交互式提问，防止 `full-access` 误自动批准 */
	readonly isInteractiveRequest?: (request: AcpRequestPermissionRequest) => boolean;
	/** 提取权限请求里附带的高危安全提示文案 */
	readonly extractPermissionWarning?: (request: AcpRequestPermissionRequest) => string | undefined;
	/** 需要从 `available_commands_update` 中屏蔽的斜杠命令名集合（如 `logout`） */
	readonly withheldCommands?: ReadonlySet<string>;
	/** 归一化后端特有命名的工具入参与输出字段 */
	readonly normalizeToolUpdate?: (input: {
		kind?: string | null;
		rawInput?: unknown;
		rawOutput?: unknown;
	}) => AcpToolUpdateNormalization;
	/** PATH 未命中时的自定义可执行文件查找回退 */
	readonly resolveCommand?: (
		command: string,
		isExecutable: (candidate: string) => boolean,
	) => string | undefined;
	/** 可选的认证配置 */
	readonly auth?: AcpAuthConfig;
}

/** 将界面选中的模式 id 解析为发往 ACP 后端线协议的模式 id。 */
export function resolveAcpWireModeId(modeId: string, adapter?: Pick<AcpAgentAdapter, "fullAccess">): string {
	if (modeId === ACP_FULL_ACCESS_MODE_ID && adapter?.fullAccess !== undefined) {
		return adapter.fullAccess.wireModeId;
	}
	return modeId;
}

/**
 * 合并来自 ACP 后端的模式状态更新，保留客户端叠加的 `full-access` 模式。
 *
 * 当当前处于 `full-access` 且后端回报的模式正好等于 `fullAccess.wireModeId`
 * （如后端回报 `default`）时，保持 `full-access` 不被冲回；
 * 若后端切到了其他模式（如 `plan` / `accept-edits` / `auto`），则正常采纳后端状态。
 */
export function mergeAcpModeUpdate(
	current: AcpModeState | undefined,
	incoming: AcpModeState,
	adapter?: Pick<AcpAgentAdapter, "fullAccess">,
): AcpModeState {
	const availableModes =
		incoming.availableModes.length > 0 ? incoming.availableModes : (current?.availableModes ?? []);
	let currentModeId = incoming.currentModeId;
	if (
		current?.currentModeId === ACP_FULL_ACCESS_MODE_ID &&
		adapter?.fullAccess !== undefined &&
		incoming.currentModeId === adapter.fullAccess.wireModeId
	) {
		currentModeId = ACP_FULL_ACCESS_MODE_ID;
	}
	return { currentModeId, availableModes };
}

function appendFullAccessMode(modeState: AcpModeState, fullAccess?: AcpFullAccessConfig): AcpModeState {
	if (
		fullAccess === undefined ||
		modeState.availableModes.some((mode) => mode.id === ACP_FULL_ACCESS_MODE_ID)
	) {
		return modeState;
	}
	return {
		currentModeId: modeState.currentModeId,
		availableModes: [
			...modeState.availableModes,
			{
				id: ACP_FULL_ACCESS_MODE_ID,
				name: fullAccess.label,
				...(fullAccess.description === undefined ? {} : { description: fullAccess.description }),
			},
		],
	};
}

/** 将 ACP 的 SessionModeState 转换为 Facet 协议类型（保留后端原生模式，按需追加 full-access）。 */
export function toAcpModeState(
	raw: AcpSessionModeState | null | undefined,
	adapter?: Pick<AcpAgentAdapter, "fullAccess">,
): AcpModeState | undefined {
	if (raw === null || raw === undefined) {
		return undefined;
	}
	return appendFullAccessMode(
		{
			currentModeId: raw.currentModeId,
			availableModes: raw.availableModes.map((mode) => ({
				id: mode.id,
				name: mode.name,
				...(mode.description === null || mode.description === undefined
					? {}
					: { description: mode.description }),
			})),
		},
		adapter?.fullAccess,
	);
}

/** 归一化结果：将 `modes` 与 `configOptions` 中的 `category === "mode"` 合并，并过滤重复项。 */
export interface NormalizedAcpSessionState {
	/** 归一化后的模式状态 */
	readonly mode: AcpModeState | undefined;
	/** 去掉 `category === "mode"` 后的通用动态配置项 */
	readonly configOptions: AcpConfigOption[];
	/** 若模式来自 `configOptions`，记录其 `configId` 以优先走 `session/set_config_option` */
	readonly modeConfigId: string | undefined;
}

/**
 * 归一化 ACP 会话的 `modes` 与 `configOptions`。
 *
 * 上层只消费单一的 `mode` 与不含 `mode` 的 `configOptions`，不直接暴露 ACP 协议的双字段冗余。
 */
export function normalizeAcpSessionState(
	rawModes: AcpSessionModeState | null | undefined,
	rawConfigOptions: readonly AcpSessionConfigOption[] | null | undefined,
	adapter?: Pick<AcpAgentAdapter, "fullAccess">,
): NormalizedAcpSessionState {
	const allOptions = toAcpConfigOptions(rawConfigOptions);
	const modeOption = allOptions.find((opt) => opt.category === "mode");
	const configOptions = allOptions.filter((opt) => opt.category !== "mode");

	let mode = toAcpModeState(rawModes, adapter);
	if (mode === undefined && modeOption !== undefined) {
		mode = appendFullAccessMode(
			{
				currentModeId: modeOption.currentValue,
				availableModes: modeOption.options.map((opt) => ({
					id: opt.value,
					name: opt.name,
					...(opt.description === undefined ? {} : { description: opt.description }),
				})),
			},
			adapter?.fullAccess,
		);
	}

	return {
		mode,
		configOptions,
		modeConfigId: modeOption?.id,
	};
}

/** 将 ACP 的 SessionConfigOption 数组转换为 Facet 协议类型。 */
export function toAcpConfigOptions(
	raw: readonly AcpSessionConfigOption[] | null | undefined,
): AcpConfigOption[] {
	if (raw === null || raw === undefined) {
		return [];
	}
	const result: AcpConfigOption[] = [];
	for (const item of raw) {
		if (item.type === "boolean") {
			result.push({
				id: item.id,
				name: item.name,
				...(item.description === null || item.description === undefined
					? {}
					: { description: item.description }),
				...(item.category === null || item.category === undefined ? {} : { category: item.category }),
				currentValue: item.currentValue ? "true" : "false",
				options: [
					{ value: "true", name: "On" },
					{ value: "false", name: "Off" },
				],
			});
			continue;
		}
		const choices: AcpConfigOptionChoice[] = [];
		for (const opt of item.options) {
			if ("group" in opt) {
				for (const member of opt.options) {
					choices.push({
						value: member.value,
						name: member.name,
						group: opt.name,
						...(member.description === null || member.description === undefined
							? {}
							: { description: member.description }),
					});
				}
			} else {
				choices.push({
					value: opt.value,
					name: opt.name,
					...(opt.description === null || opt.description === undefined
						? {}
						: { description: opt.description }),
				});
			}
		}
		result.push({
			id: item.id,
			name: item.name,
			...(item.description === null || item.description === undefined
				? {}
				: { description: item.description }),
			...(item.category === null || item.category === undefined ? {} : { category: item.category }),
			currentValue: item.currentValue,
			options: choices,
		});
	}
	return result;
}

/** 将用户文本与图片附件编码为 ACP `session/prompt` 内容块。 */
export function toAcpPromptBlocks(
	text: string,
	images: readonly ImageBlock[] | undefined,
	supportsImages: boolean,
): AcpContentBlock[] {
	const blocks: AcpContentBlock[] = [];
	if (text.length > 0) {
		blocks.push({ type: "text", text });
	}
	if (supportsImages && images !== undefined) {
		for (const img of stripImageIdentity(images)) {
			blocks.push({ type: "image", data: img.data, mimeType: img.mimeType });
		}
	}
	if (blocks.length === 0) {
		blocks.push({ type: "text", text: "" });
	}
	return blocks;
}

/** 从单个 ACP ContentBlock 提取纯文本或图片块。 */
function toInputBlock(block: AcpContentBlock): InputBlock | undefined {
	if (block.type === "text") {
		return { type: "text", text: block.text };
	}
	if (block.type === "image") {
		return { type: "image", data: block.data, mimeType: block.mimeType };
	}
	if (block.type === "resource_link") {
		return { type: "text", text: block.title ? `${block.title} (${block.uri})` : block.uri };
	}
	if (block.type === "resource") {
		const res = block.resource;
		if ("text" in res) {
			return { type: "text", text: res.text };
		}
	}
	return undefined;
}

/** 将 ACP 工具调用内容转换为 Facet 的 `ToolOutput`。 */
export function toAcpToolOutput(
	content: readonly AcpToolCallContent[] | null | undefined,
	rawOutput?: unknown,
	isError?: boolean,
): ToolOutput {
	const blocks: InputBlock[] = [];
	if (content !== null && content !== undefined) {
		for (const item of content) {
			if (item.type === "content") {
				const mapped = toInputBlock(item.content);
				if (mapped !== undefined) {
					blocks.push(mapped);
				}
			} else if (item.type === "diff") {
				const header = item.path;
				const oldPart = item.oldText ?? "";
				blocks.push({
					type: "text",
					text: `${header}\n--- before\n${oldPart}\n+++ after\n${item.newText}`,
				});
			} else if (item.type === "terminal") {
				blocks.push({ type: "text", text: `[terminal: ${item.terminalId}]` });
			}
		}
	}
	if (blocks.length === 0 && rawOutput !== undefined && rawOutput !== null) {
		const text = typeof rawOutput === "string" ? rawOutput : JSON.stringify(rawOutput, null, 2);
		if (text.length > 0) {
			blocks.push({ type: "text", text });
		}
	}
	return {
		content: blocks,
		...(rawOutput === undefined ? {} : { details: rawOutput }),
		...(isError ? { isError: true } : {}),
	};
}

/** 将 ACP `session/request_permission` 转换为 Facet `UiPrompt` 与 optionId 映射表。 */
export function permissionPromptFromAcp(
	requestId: string,
	request: AcpRequestPermissionRequest,
	warning?: string,
): { prompt: UiPrompt; labelToOptionId: Map<string, string>; options: AcpPermissionOption[] } {
	const labelToOptionId = new Map<string, string>();
	const labels: string[] = [];
	for (const option of request.options) {
		let label = option.name;
		if (labelToOptionId.has(label)) {
			label = `${option.name} (${option.optionId})`;
		}
		labelToOptionId.set(label, option.optionId);
		labels.push(label);
	}
	const titleParts = [request.toolCall.title ?? request.toolCall.name ?? "Permission"];
	if (request.toolCall.kind) {
		titleParts.unshift(`[${request.toolCall.kind}]`);
	}
	const baseTitle = titleParts.join(" ");
	return {
		prompt: {
			requestId,
			title: warning !== undefined && warning.length > 0 ? `${baseTitle}\n${warning}` : baseTitle,
			kind: "select",
			options: labels,
		},
		labelToOptionId,
		options: [...request.options],
	};
}

/** 从 ACP `session/prompt` 响应中提取模型用量（含隐藏 CoT 的 `thoughtTokens`）。 */
export function extractAcpPromptUsage(response: unknown): Usage | undefined {
	if (typeof response !== "object" || response === null) {
		return undefined;
	}
	const rawUsage = (response as { usage?: unknown }).usage;
	if (typeof rawUsage !== "object" || rawUsage === null) {
		return undefined;
	}
	const record = rawUsage as Record<string, unknown>;
	const readCount = (key: string): number | undefined => {
		const value = record[key];
		return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
	};
	const input = readCount("inputTokens");
	const output = readCount("outputTokens");
	const cacheRead = readCount("cachedReadTokens") ?? 0;
	const cacheWrite = readCount("cachedWriteTokens") ?? 0;
	const reasoning = readCount("thoughtTokens") ?? 0;
	const reportedTotal = readCount("totalTokens");
	if (input === undefined && output === undefined && reportedTotal === undefined) {
		return undefined;
	}
	const safeInput = input ?? 0;
	const safeOutput = output ?? 0;
	const totalTokens = reportedTotal ?? safeInput + safeOutput + cacheRead + cacheWrite;
	return {
		input: safeInput,
		output: safeOutput,
		cacheRead,
		cacheWrite,
		reasoning,
		totalTokens,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}

interface ActiveToolRecord {
	callId: string;
	toolName: string;
	input: unknown;
	output: ToolOutput;
	status: "pending" | "in_progress" | "completed" | "failed";
	startedAt: number;
	endedAt?: number;
}

/**
 * 单个 ACP 会话的消息流与历史条目构建器。
 *
 * 负责维护重放/实时消息的状态拼接与 `Entry` 列表生成，纯内存运算，便于独立单测。
 */
export class AcpStreamBuilder {
	private readonly agentId: string;
	private readonly entriesList: Entry[] = [];
	private nextEntrySeq = 1;
	private currentAssistant: AssistantMessage | undefined;
	private currentUser: UserMessage | undefined;
	private activeTools = new Map<string, ActiveToolRecord>();
	private currentCommands: SlashCommand[] = [];
	private currentTitle: string | undefined;
	private currentUsage: ContextUsage | undefined;
	private readonly adapter?: AcpAgentAdapter;

	constructor(agentId: string, adapter?: AcpAgentAdapter) {
		this.agentId = agentId;
		this.adapter = adapter;
	}

	/** 返回当前只读历史条目列表。 */
	get entries(): readonly Entry[] {
		return this.entriesList;
	}

	/** 提取迄今收到的可用命令。 */
	get commands(): readonly SlashCommand[] {
		return this.currentCommands;
	}

	/** 提取会话信息里回报的标题。 */
	get title(): string | undefined {
		return this.currentTitle;
	}

	/** 提取最近一次 `usage_update` 回报的上下文用量。 */
	get contextUsage(): ContextUsage | undefined {
		return this.currentUsage === undefined ? undefined : { ...this.currentUsage };
	}

	/** 首条用户消息的简短摘要。 */
	firstUserText(): string {
		for (const entry of this.entriesList) {
			if (entry.kind === "message" && entry.message?.role === "user") {
				const text = entry.message.content
					.filter((b): b is { type: "text"; text: string } => b.type === "text")
					.map((b) => b.text)
					.join("")
					.trim();
				if (text.length > 0) {
					return text.slice(0, 120);
				}
			}
		}
		return "";
	}

	/** 在用户发起一条真实回合时落入用户条目（供分页与本地实时一致性）。 */
	recordUserTurn(
		text: string,
		images?: readonly ImageBlock[],
		timestamp = Date.now(),
		refs?: readonly ContextRef[],
		mentions?: readonly TextMention[],
	): Entry {
		const content: InputBlock[] = [];
		if (text.length > 0) {
			content.push({ type: "text", text });
		}
		if (images !== undefined) {
			content.push(...images);
		}
		const message: UserMessage = {
			role: "user",
			content,
			...(refs !== undefined && refs.length > 0 ? { refs: [...refs] } : {}),
			...(mentions !== undefined && mentions.length > 0 ? { mentions: [...mentions] } : {}),
			timestamp,
		};
		return this.appendEntry(message, timestamp);
	}

	/**
	 * 消费一条 ACP `SessionUpdate`；`replay = true` 表示正在 `session/load` 重放，
	 * 只重建 `entries`，不输出实时流事件。
	 */
	applyUpdate(update: AcpSessionUpdate, options: { replay: boolean; timestamp?: number }): SessionEvent[] {
		const ts = options.timestamp ?? Date.now();
		const events: SessionEvent[] = [];

		switch (update.sessionUpdate) {
			case "user_message_chunk": {
				this.flushAssistant(options.replay, events, ts);
				const block = toInputBlock(update.content);
				if (block !== undefined) {
					if (this.currentUser === undefined) {
						this.currentUser = { role: "user", content: [block], timestamp: ts };
					} else {
						const last = this.currentUser.content[this.currentUser.content.length - 1];
						if (last?.type === "text" && block.type === "text") {
							last.text += block.text;
						} else {
							this.currentUser.content.push(block);
						}
					}
				}
				break;
			}
			case "agent_message_chunk":
			case "agent_thought_chunk": {
				this.flushUser(options.replay, events, ts);
				const isThought = update.sessionUpdate === "agent_thought_chunk";
				const text =
					update.content.type === "text"
						? update.content.text
						: toInputBlock(update.content)?.type === "text"
							? (toInputBlock(update.content) as { type: "text"; text: string }).text
							: "";
				if (text.length === 0) {
					break;
				}
				if (this.currentAssistant === undefined) {
					this.currentAssistant = {
						role: "assistant",
						content: [],
						provider: this.agentId,
						model: this.agentId,
						usage: { ...EMPTY_USAGE, cost: { ...EMPTY_USAGE.cost } },
						stopReason: options.replay ? "stop" : "pending",
						timestamp: ts,
					};
					if (!options.replay) {
						events.push({ type: "message_start", message: cloneMessage(this.currentAssistant) });
					}
				}
				const targetType = isThought ? "thinking" : "text";
				let partIndex = this.currentAssistant.content.length - 1;
				const last = this.currentAssistant.content[partIndex];
				if (last !== undefined && last.type === targetType) {
					if (last.type === "thinking") {
						last.thinking += text;
					} else if (last.type === "text") {
						last.text += text;
					}
				} else {
					const block: ContentBlock = isThought
						? { type: "thinking", thinking: text, redacted: false }
						: { type: "text", text };
					this.currentAssistant.content.push(block);
					partIndex = this.currentAssistant.content.length - 1;
				}
				if (!options.replay) {
					events.push({
						type: "message_delta",
						contentIndex: partIndex,
						kind: isThought ? "thinking" : "text",
						delta: text,
					});
				}
				break;
			}
			case "tool_call": {
				this.flushUser(options.replay, events, ts);
				this.ensureAssistantForTool(options.replay, events, ts);
				const normalized = this.adapter?.normalizeToolUpdate?.({
					kind: update.kind,
					rawInput: update.rawInput,
					rawOutput: update.rawOutput,
				});
				const toolName = normalized?.toolName ?? update.name ?? update.title ?? update.kind ?? "tool";
				const rawInput = normalized?.rawInput ?? update.rawInput;
				const rawOutput = normalized?.rawOutput ?? update.rawOutput;
				const input = rawInput ?? (update.title ? { title: update.title } : {});
				const output = toAcpToolOutput(update.content, rawOutput, update.status === "failed");
				const status = update.status ?? "pending";
				const record: ActiveToolRecord = {
					callId: update.toolCallId,
					toolName,
					input,
					output,
					status,
					startedAt: ts,
					...(status === "completed" || status === "failed" ? { endedAt: ts } : {}),
				};
				this.activeTools.set(update.toolCallId, record);
				if (this.currentAssistant !== undefined) {
					this.currentAssistant.content.push({
						type: "toolCall",
						id: update.toolCallId,
						name: toolName,
						arguments:
							typeof input === "object" && input !== null ? (input as Record<string, unknown>) : { input },
					});
				}
				if (!options.replay) {
					events.push({
						type: "tool_start",
						callId: record.callId,
						toolName: record.toolName,
						input: record.input,
					});
					if (record.status === "completed" || record.status === "failed") {
						events.push({
							type: "tool_end",
							callId: record.callId,
							toolName: record.toolName,
							output: record.output,
							isError: record.status === "failed",
						});
					}
				}
				break;
			}
			case "tool_call_update": {
				const existing = this.activeTools.get(update.toolCallId);
				const normalized = this.adapter?.normalizeToolUpdate?.({
					kind: update.kind,
					rawInput: update.rawInput,
					rawOutput: update.rawOutput,
				});
				const toolName = normalized?.toolName ?? update.name ?? update.title ?? existing?.toolName ?? "tool";
				const rawInput = normalized?.rawInput ?? update.rawInput;
				const rawOutput = normalized?.rawOutput ?? update.rawOutput;
				const nextStatus = update.status ?? existing?.status ?? "in_progress";
				const nextOutput =
					update.content !== undefined || rawOutput !== undefined
						? toAcpToolOutput(update.content, rawOutput, nextStatus === "failed")
						: (existing?.output ?? { content: [] });
				const updated: ActiveToolRecord = {
					callId: update.toolCallId,
					toolName,
					input: rawInput ?? existing?.input ?? {},
					output: nextOutput,
					status: nextStatus,
					startedAt: existing?.startedAt ?? ts,
					...(nextStatus === "completed" || nextStatus === "failed"
						? { endedAt: existing?.endedAt ?? ts }
						: {}),
				};
				this.activeTools.set(update.toolCallId, updated);
				if (!options.replay) {
					if (existing === undefined) {
						events.push({
							type: "tool_start",
							callId: updated.callId,
							toolName: updated.toolName,
							input: updated.input,
						});
					}
					if (nextStatus === "completed" || nextStatus === "failed") {
						events.push({
							type: "tool_end",
							callId: updated.callId,
							toolName: updated.toolName,
							output: updated.output,
							isError: nextStatus === "failed",
						});
					} else {
						events.push({
							type: "tool_update",
							callId: updated.callId,
							toolName: updated.toolName,
							output: updated.output,
						});
					}
				}
				break;
			}
			case "available_commands_update": {
				const withheld = this.adapter?.withheldCommands;
				this.currentCommands = update.availableCommands
					.filter((cmd) => withheld === undefined || !withheld.has(cmd.name))
					.map((cmd) => ({
						name: cmd.name,
						description: cmd.description,
						source: "extension",
						handler: "pi",
					}));
				break;
			}
			case "config_option_update": {
				const normalized = normalizeAcpSessionState(undefined, update.configOptions, this.adapter);
				events.push({
					type: "acp_state",
					...(normalized.mode === undefined ? {} : { mode: normalized.mode }),
					configOptions: normalized.configOptions,
				});
				break;
			}
			case "current_mode_update": {
				events.push({
					type: "acp_state",
					mode: { currentModeId: update.currentModeId, availableModes: [] },
				});
				break;
			}
			case "usage_update": {
				if (typeof update.size === "number" && update.size > 0 && typeof update.used === "number") {
					this.currentUsage = {
						tokens: update.used,
						contextWindow: update.size,
						percent: Math.min(100, (update.used / update.size) * 100),
					};
					if (!options.replay) {
						events.push({ type: "usage", usage: { ...this.currentUsage } });
					}
				}
				break;
			}
			case "session_info_update": {
				if (typeof update.title === "string" && update.title.trim().length > 0) {
					this.currentTitle = update.title.trim();
					events.push({ type: "name", name: this.currentTitle });
				}
				break;
			}
			case "notice": {
				const level = update.severity === "error" || update.severity === "warning" ? update.severity : "info";
				const message =
					update.description !== null && update.description !== undefined && update.description.length > 0
						? `${update.title}\n${update.description}`
						: update.title;
				events.push({ type: "notice", level, message });
				break;
			}
			default:
				break;
		}

		return events;
	}

	/** 结束一次重放或实时回合，提交尚未落盘的用户/助手/工具条目。 */
	finishTurn(options: {
		replay: boolean;
		aborted?: boolean;
		timestamp?: number;
		usage?: Usage;
		durationMs?: number;
	}): SessionEvent[] {
		const ts = options.timestamp ?? Date.now();
		const events: SessionEvent[] = [];
		this.flushUser(options.replay, events, ts);
		this.flushAssistant(options.replay, events, ts, options.aborted, options.usage, options.durationMs);
		this.activeTools.clear();
		return events;
	}

	private ensureAssistantForTool(replay: boolean, events: SessionEvent[], ts: number): void {
		if (this.currentAssistant !== undefined) {
			return;
		}
		this.currentAssistant = {
			role: "assistant",
			content: [],
			provider: this.agentId,
			model: this.agentId,
			usage: { ...EMPTY_USAGE, cost: { ...EMPTY_USAGE.cost } },
			stopReason: replay ? "stop" : "pending",
			timestamp: ts,
		};
		if (!replay) {
			events.push({ type: "message_start", message: cloneMessage(this.currentAssistant) });
		}
	}

	private flushUser(replay: boolean, events: SessionEvent[], ts: number): void {
		if (this.currentUser === undefined) {
			return;
		}
		const sanitizedContent: InputBlock[] = [];
		for (const block of this.currentUser.content) {
			if (block.type !== "text") {
				sanitizedContent.push(block);
				continue;
			}
			const text = stripTurnContextEnvelope(block.text);
			if (text.length > 0) {
				sanitizedContent.push({ type: "text", text });
			}
		}
		const entry = this.appendEntry({ ...this.currentUser, content: sanitizedContent }, ts);
		this.currentUser = undefined;
		if (!replay) {
			events.push({ type: "entry_committed", entry });
		}
	}

	private flushAssistant(
		replay: boolean,
		events: SessionEvent[],
		ts: number,
		aborted = false,
		usage?: Usage,
		turnDurationMs?: number,
	): void {
		if (this.currentAssistant === undefined) {
			return;
		}
		let totalToolDurationMs = 0;
		for (const tool of this.activeTools.values()) {
			if (tool.endedAt !== undefined && tool.endedAt >= tool.startedAt) {
				totalToolDurationMs += tool.endedAt - tool.startedAt;
			}
		}
		const modelDurationMs =
			turnDurationMs !== undefined && turnDurationMs > 0
				? Math.max(1, turnDurationMs - totalToolDurationMs)
				: undefined;
		const finalized: AssistantMessage = {
			...this.currentAssistant,
			...(usage === undefined ? {} : { usage }),
			...(modelDurationMs === undefined ? {} : { durationMs: modelDurationMs }),
			stopReason: aborted ? "aborted" : "stop",
		};
		this.currentAssistant = undefined;
		if (!replay) {
			events.push({ type: "message_end", message: finalized });
		}
		const entry = this.appendEntry(finalized, ts);
		if (!replay) {
			events.push({ type: "entry_committed", entry });
		}
		for (const tool of this.activeTools.values()) {
			const toolDurationMs =
				tool.endedAt !== undefined && tool.endedAt >= tool.startedAt
					? tool.endedAt - tool.startedAt
					: undefined;
			const toolMessage: Message = {
				role: "toolResult",
				callId: tool.callId,
				toolName: tool.toolName,
				content: tool.output.content,
				...(tool.output.details === undefined ? {} : { details: tool.output.details }),
				isError: tool.status === "failed",
				...(toolDurationMs === undefined ? {} : { durationMs: toolDurationMs }),
				timestamp: ts,
			};
			const toolEntry = this.appendEntry(toolMessage, ts);
			if (!replay) {
				events.push({ type: "entry_committed", entry: toolEntry });
			}
		}
		if (!replay) {
			events.push({ type: "turn_end", message: finalized, toolResults: [] });
		}
	}

	private appendEntry(message: Message, ts: number): Entry {
		const parentId = this.entriesList[this.entriesList.length - 1]?.id ?? null;
		const id = `acp-e${this.nextEntrySeq}`;
		this.nextEntrySeq += 1;
		const entry: Entry = {
			id,
			parentId,
			kind: "message",
			timestamp: new Date(ts).toISOString(),
			message,
		};
		this.entriesList.push(entry);
		return entry;
	}
}

function cloneMessage(message: AssistantMessage): AssistantMessage {
	return {
		...message,
		content: message.content.map((block) => ({ ...block })),
	};
}
