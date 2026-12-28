/**
 * 会话通道客户端的最小公共契约。
 *
 * 主会话客户端（`SessionClient`）与旁路临时会话客户端（`SideSessionClient`）生命周期不同，
 * 不强行合并成同一个容器类；但输入区、对话历史与通知桥只需面向同一组通道动作与视图读取，
 * 由这个契约统一对齐，避免界面层为旁路会话另写一套残缺交互。
 */
import type {
	ContextBreakdown,
	ModelRef,
	SessionOutlineTurn,
	SlashCommand,
	ThinkingLevel,
	UiResponse,
} from "@facet/protocol";
import type { OpenedSession, ReclaimedQueueItem, SendOptions } from "./client.ts";
import type { HistoryTrimCut } from "./history-trim.ts";
import type { ChatView, SessionView } from "./state.ts";

export interface ChatSessionHandle {
	/** 首屏装载的保留水位，用于对话行裁剪判定 */
	readonly historyWatermark: number;
	/** 是否还有更早的历史可向前翻页 */
	readonly hasMore: boolean;
	/** 是否处于历史跳段窗口（底部还有更新的历史未回到实时流） */
	readonly hasNewer?: boolean;
	sessionView(): SessionView | undefined;
	chatView(): ChatView | undefined;
	historyTrimCut(): HistoryTrimCut | undefined;
	trimOlderHistory(): { trimmed: number };
	loadOlder(): Promise<{ loaded: number; hasMore: boolean }>;
	loadNewer?(): Promise<{ loaded: number; hasMore: boolean }>;
	jumpToEntry?(entryId: string): Promise<boolean>;
	returnToLive?(): Promise<void>;
	loadOutline?(): Promise<readonly SessionOutlineTurn[]>;
	hasPendingSend(file?: string): boolean;
	send(text: string, options?: SendOptions): number;
	cancel(): number;
	compact(): number;
	setModel(model: ModelRef, persist?: boolean): number;
	setThinkingLevel(level: ThinkingLevel, persist?: boolean): number;
	setActiveTools?(names: string[]): number;
	reloadSession?(): Promise<void>;
	setAcpMode(modeId: string): number;
	setAcpConfigOption(configId: string, value: string): number;
	demoteSteering(): number;
	promoteFollowUp(index: number): number;
	removeFollowUp(index: number): number;
	revert(entryId: string): number;
	listCommands(): Promise<SlashCommand[]>;
	contextDetails(): Promise<ContextBreakdown>;
	respondUi(requestId: string, response: UiResponse, sessionId?: string): Promise<boolean>;
	onSent(listener: (text: string) => void): () => void;
	onQueueReclaimed(listener: (items: ReclaimedQueueItem[], sessionId: string) => void): () => void;
	/** 从指定条目分叉新会话（仅持久化会话支持；无文件内存会话不提供） */
	fork?(beforeEntryId?: string): Promise<OpenedSession>;
	/** 会话改名（仅持久化会话支持；无文件内存会话不提供） */
	renameSession?(sessionFile: string, name: string | undefined): Promise<void>;
}
