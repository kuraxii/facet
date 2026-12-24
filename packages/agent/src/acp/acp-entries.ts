/**
 * ACP 会话内存历史条目的纯函数分页与统计计算。
 */
import type { AcpAgentProfile, ContextBreakdown, ContextUsage, Entry, SessionStats } from "@facet/protocol";

/** 从 stderr 与登录指引拼出清晰可读的初始化失败原因。 */
export function formatAcpInitFailure(
	error: unknown,
	stderrLines: readonly string[],
	profile: AcpAgentProfile,
): string {
	const base = error instanceof Error ? error.message : String(error);
	const detail = stderrLines.slice(-6).join("\n").trim();
	const parts = [detail.length > 0 ? `${base}\n${detail}` : base];
	if (profile.loginHint) {
		parts.push(`Hint: ${profile.loginHint}`);
	}
	return parts.join("\n");
}

/** 构造 ACP 会话的空上下文拆解占位对象。 */
export function emptyAcpContextBreakdown(): ContextBreakdown {
	return {
		contextWindow: 0,
		reportedTokens: null,
		reportedPercent: null,
		estimatedTokens: 0,
		categories: [],
		hiddenTools: [],
		compactions: 0,
	};
}

/** 统计内存历史条目的消息数与工具调用数。 */
export function computeAcpSessionStats(
	sessionId: string,
	entries: readonly Entry[],
	contextUsage: ContextUsage | undefined,
): SessionStats {
	let userMessages = 0;
	let assistantMessages = 0;
	let toolCalls = 0;
	let toolResults = 0;
	let input = 0;
	let output = 0;
	let cacheRead = 0;
	let cacheWrite = 0;
	let total = 0;
	let cost = 0;
	for (const entry of entries) {
		const msg = entry.message;
		if (!msg) continue;
		if (msg.role === "user") userMessages += 1;
		else if (msg.role === "assistant") {
			assistantMessages += 1;
			toolCalls += msg.content.filter((b) => b.type === "toolCall").length;
			input += msg.usage.input;
			output += msg.usage.output;
			cacheRead += msg.usage.cacheRead;
			cacheWrite += msg.usage.cacheWrite;
			total += msg.usage.totalTokens;
			cost += msg.usage.cost.total;
		} else if (msg.role === "toolResult") {
			toolResults += 1;
		}
	}
	return {
		sessionId,
		sessionFile: undefined,
		userMessages,
		assistantMessages,
		toolCalls,
		toolResults,
		totalMessages: entries.length,
		tokens: { input, output, cacheRead, cacheWrite, total },
		cost,
		contextUsage,
	};
}

/** 按游标向前分页截取历史条目。 */
export function sliceAcpEntryPage(
	entries: readonly Entry[],
	cursor: string | undefined,
	limit: number,
): { entries: Entry[]; nextCursor: string | undefined } {
	const size = Math.max(1, limit);
	if (cursor === undefined) {
		const start = Math.max(0, entries.length - size);
		return {
			entries: entries.slice(start),
			nextCursor: start > 0 ? entries[start]?.id : undefined,
		};
	}
	const index = entries.findIndex((entry) => entry.id === cursor);
	if (index < 0) {
		throw new Error(`unknown session entry: ${cursor}`);
	}
	const start = Math.max(0, index - size);
	return {
		entries: entries.slice(start, index),
		nextCursor: start > 0 ? entries[start]?.id : undefined,
	};
}

/** 返回指定条目之后的所有增量条目及最新叶节点 id。 */
export function sliceAcpEntriesAfter(
	entries: readonly Entry[],
	afterEntryId: string | null,
): { entries: Entry[]; leafId: string | null } {
	const leafId = entries[entries.length - 1]?.id ?? null;
	if (afterEntryId === null) {
		return { entries: [...entries], leafId };
	}
	const index = entries.findIndex((entry) => entry.id === afterEntryId);
	if (index < 0) {
		throw new Error(`unknown session entry: ${afterEntryId}`);
	}
	return { entries: entries.slice(index + 1), leafId };
}

/** 查找指定条目的前驱条目 id。 */
export function findAcpEntryBefore(entries: readonly Entry[], entryId: string): string | null {
	const index = entries.findIndex((entry) => entry.id === entryId);
	if (index <= 0) {
		return null;
	}
	return entries[index - 1]?.id ?? null;
}
