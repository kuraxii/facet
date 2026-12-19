/**
 * 会话名生成的模型调用。
 *
 * 这里只做模型侧的一次最小补全：从候选模型里按顺序挑第一个有凭证的聊天模型，发一条
 * 首轮用户消息让模型起名，把原始文本交给调用方清理。配置读取、触发时机与改名护栏都在
 * 主机侧，模型运行时与凭证仍归 `PiAgentFactory` 管。
 */
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { ModelRef } from "@facet/protocol";

/** 生成会话名的输入。 */
export interface SessionNameCompletionInput {
	/** 会话的首条用户消息文本 */
	source: string;
	/** 系统提示词，来自 session-names.json 的 summaryPrompt */
	summaryPrompt: string;
	/** 候选模型，按优先级排列；第一个可用的聊天模型会被采用 */
	models: readonly ModelRef[];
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
		const reply = await runtime.complete(
			selected,
			{
				systemPrompt: input.summaryPrompt,
				messages: [
					{
						role: "user",
						content: [
							{
								type: "text",
								text: `First user message:\n\n${input.source.slice(0, 2000)}\n\nReturn only the session name, without JSON, quotes, punctuation, or explanation.`,
							},
						],
						timestamp: Date.now(),
					},
				],
			},
			{
				maxTokens: 100,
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
