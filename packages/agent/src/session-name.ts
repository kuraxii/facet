/**
 * 会话名生成的模型调用。
 *
 * 这里只做模型侧的一次最小补全：从候选模型里按顺序挑第一个有凭证的聊天模型，发一条
 * 首轮用户消息让模型起名，把原始文本交给调用方清理。配置读取、触发时机与改名护栏都在
 * 主机侧，模型运行时与凭证仍归 `PiAgentFactory` 管。
 */
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { ModelRef, ThinkingLevel } from "@facet/protocol";

/** 生成会话名的输入。 */
export interface SessionNameCompletionInput {
	/** 会话的首条用户消息文本（自动命名新会话时使用） */
	source?: string;
	/** 会话最新的若干条用户消息（按时间正序；右键手动重命名时使用） */
	recentMessages?: readonly string[];
	/** 系统提示词，来自设置或内置默认值 */
	summaryPrompt: string;
	/** 候选模型，按优先级排列；第一个可用的聊天模型会被采用 */
	models: readonly ModelRef[];
	/** 思考档位；缺省或为 off 时不启用思考 */
	thinkingLevel?: ThinkingLevel;
	/** 取消信号 */
	signal?: AbortSignal;
}

/** 助手消息内容里的纯文本。 */
function textOfContent(content: unknown): string {
	if (typeof content === "string") {
		return content;
	}
	if (!Array.isArray(content)) {
		return "";
	}
	const parts: string[] = [];
	for (const part of content) {
		if (part !== null && typeof part === "object") {
			const block = part as { type?: unknown; text?: unknown };
			if (block.type === "text" && typeof block.text === "string") {
				parts.push(block.text);
			}
		}
	}
	return parts.join("\n").trim();
}

/** 让模型为首条用户消息起一个名字，返回未经清理的原始文本；失败或没有可用模型时为空。 */
export async function completeSessionName(
	runtime: ModelRuntime,
	input: SessionNameCompletionInput,
): Promise<string | undefined> {
	try {
		const available = await runtime.getAvailableOfType("chat", undefined, {
			...(input.signal === undefined ? {} : { signal: input.signal }),
		});
		let selected: (typeof available)[number] | undefined;
		for (const ref of input.models) {
			selected = available.find((item) => item.provider === ref.provider && item.id === ref.id);
			if (selected !== undefined) {
				break;
			}
		}
		if (selected === undefined) {
			return undefined;
		}
		const recent = (input.recentMessages ?? []).map((item) => item.trim()).filter((item) => item.length > 0);
		const userPrompt =
			recent.length > 0
				? [
						"Recent user messages (oldest to newest):",
						"",
						...recent.map((message, index) => `${index + 1}. ${message.slice(0, 600)}`),
						"",
						"Return only the session title, without JSON, quotes, or explanation.",
					].join("\n")
				: `First user message:\n\n${(input.source ?? "").slice(0, 2000)}\n\nReturn only the session title, without JSON, quotes, or explanation.`;
		const reasoning =
			input.thinkingLevel !== undefined && input.thinkingLevel !== "off" && selected.reasoning
				? input.thinkingLevel
				: undefined;
		const reply = await runtime.completeSimple(
			selected,
			{
				systemPrompt: input.summaryPrompt,
				messages: [
					{
						role: "user",
						content: [
							{
								type: "text",
								text: userPrompt,
							},
						],
						timestamp: Date.now(),
					},
				],
			},
			{
				// 启用思考时输出上限需留出推理 token 余量，避免正文被截空
				maxTokens: reasoning === undefined ? 100 : 1024,
				...(reasoning === undefined ? {} : { reasoning }),
				...(input.signal === undefined ? {} : { signal: input.signal }),
			},
		);
		if (reply.stopReason === "error") {
			return undefined;
		}
		const text = textOfContent(reply.content);
		return text.length > 0 ? text : undefined;
	} catch {
		return undefined;
	}
}
