/**
 * 对外出口。
 *
 * 状态由纯归约函数推进，store 只负责按通道保存与去重；渲染单元由 transcript 投影，
 * 界面层不直接解析动作，也不区分历史与实时两条来源。
 */
export type {
	HostHandshake,
	OpenedSession,
	ReclaimedQueueItem,
	SendOptions,
	SessionClientOptions,
	SessionTransport,
} from "./client.ts";
export { SessionClient } from "./client.ts";
export type { HistoryTrimCut } from "./history-trim.ts";
export { applyHistoryTrim, planHistoryTrim, RETAIN_MAX_PAGES } from "./history-trim.ts";
export type {
	ConnectionLinkOptions,
	LinkHooks,
	LinkSession,
	LinkSnapshot,
	LinkStatus,
	LinkTransport,
} from "./link.ts";
export { ConnectionLink } from "./link.ts";
export { historyMessageId, isHistoryMessageId } from "./message-id.ts";
export { reduceChat, reduceSession } from "./reduce.ts";
export type { ChatSessionHandle } from "./session-handle.ts";
export type { SideSessionClientOptions } from "./side-session.ts";
export { SideSessionClient } from "./side-session.ts";
export type {
	ChatActivity,
	ChatMutation,
	ChatMutationKind,
	ChatView,
	EntryView,
	NoticeView,
	SessionState,
	SessionView,
	StreamedPart,
	ToolCallView,
} from "./state.ts";
export { appendNotice, chatActivity, createChatView, createSessionView, nextChatMutation } from "./state.ts";
export type { ChannelGap, NotifyScheduler } from "./store.ts";
export { messageDisplayText, messageText, SessionStore } from "./store.ts";
export type { AttachedTerminal, TerminalListener } from "./terminal-client.ts";
export { TerminalClient } from "./terminal-client.ts";
export type {
	ImagePart,
	MessageImage,
	Part,
	TextPart,
	ThinkingPart,
	ToolCallPart,
	ToolImage,
	ToolPartStatus,
	TranscriptCache,
	TranscriptItem,
} from "./transcript.ts";
export { createTranscriptCache, toolOutputText, toTranscript } from "./transcript.ts";
