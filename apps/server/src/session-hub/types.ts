/**
 * 会话登记表用到的类型与纯判定。
 *
 * 只有形状与常量，没有状态与副作用：登记表的状态机留在 `session-hub.ts`，这里放它读写的
 * 行结构、依赖接口与几个纯函数（状态相同判定、定位符归一化）。
 */

import { resolve } from "node:path";
import type {
	AcpAgentRuntime,
	ForkPiAgentOptions,
	OpenPiAgentOptions,
	PiAgent,
	PiAgentLaunchOptions,
} from "@facet/agent";
import type {
	Action,
	ActionFrame,
	Channel,
	InheritedContext,
	SessionSnapshot,
	SessionStatus,
	TurnResult,
} from "@facet/protocol";
import { isAcpLocator } from "@facet/protocol";
import type { ActionProjector } from "../action-projector.ts";
import type { EventLog } from "../event-log.ts";
import type { SeenWatermarkStore, SessionOwnership, SessionRecordSink } from "../session-store.ts";

/** 会话登记表用到的 agent 能力,收窄成结构类型以便测试注入假实现。 */
export type HubAgent = Pick<
	PiAgent,
	| "id"
	| "file"
	| "isBusy"
	| "pendingPromptCount"
	| "currentMaintenance"
	| "initialize"
	| "respondUi"
	| "cancelUi"
	| "subscribe"
	| "entryPage"
	| "entryWindow"
	| "sessionOutline"
	| "entriesAfter"
	| "entryBefore"
	| "snapshot"
	| "setName"
	| "compact"
	| "contextUsage"
	| "contextBreakdown"
	| "stats"
	| "commands"
	| "revertTo"
	| "leafEntryId"
	| "dispose"
> & {
	reload?(): Promise<void>;
	setAcpMode?(modeId: string): Promise<void>;
	setAcpConfigOption?(configId: string, value: string): Promise<void>;
};

/** 建会话用的工厂,收窄成登记表需要的三个入口,便于测试注入假实现。 */
export interface AgentFactory<A extends HubAgent> {
	create(options?: PiAgentLaunchOptions): Promise<A>;
	open(options: OpenPiAgentOptions): Promise<A>;
	fork(options: ForkPiAgentOptions): Promise<A>;
	/** 只读会话文件头部,取出会话 id */
	peekSessionId(file: string): Promise<string>;
}

/** 动作接收方。id 标识持有者,同一个连接的订阅共用一个 id。 */
export interface ActionSink {
	readonly id: string;
	send(frame: ActionFrame): void;
}

/** 订阅结果。resync 为真时端点需要重新读取快照与历史。 */
export interface Subscription {
	/** 订阅完成时的通道序号 */
	seq: number;
	/** 缺口标记,为真表示部分历史动作已不在缓冲内 */
	resync: boolean;
	/** 订阅会话通道时返回会话快照 */
	session?: SessionSnapshot;
}

export interface ChannelState {
	log: EventLog<Action>;
	sinks: Set<ActionSink>;
}

/** 会话的寿命阶段。opening 表示正在建立,此时还没有 agent。 */
export type SessionPhase = "opening" | "open" | "draining";

/** 排队回合的票：出队时据此判断这期间有没有被取消。 */
export interface TurnTicket {
	/** 入队之后来过取消即为真 */
	cancelled(): boolean;
}

/** 动作执行期间的持有。取得与登记同步完成,不需要 await。 */
export interface SessionLease {
	/** 归还,可重复调用 */
	release(): void;
}

export interface SessionState<A extends HubAgent> {
	/** 主键,来自会话文件头部 */
	readonly sessionId: string;
	/** 归一化后的会话定位符（本地文件或 acp://），新建 ACP 会话初始化完成前可能暂空 */
	file: string | undefined;
	/**
	 * 内存会话从别的会话继承的上下文段。
	 *
	 * 记在行上而不是只随一次快照发出：重连后再取快照仍然带着它，界面的显示水位才不会丢。
	 */
	inheritFrom: InheritedContext | undefined;
	/**
	 * 本行是不是按自动化会话规则装载的（不注入 tool-confirm、剔除交互与破坏性工具）。
	 *
	 * 只存内存：自动化复用已有会话时，若这行是交互方式打开的就不能沿用，否则无人值守会挂在
	 * 确认询问上，调用方据此回退到新建会话。
	 */
	automation: boolean;
	/**
	 * 通用会话归属与侧栏可见性策略。
	 *
	 * 会话文件路径就位（新建 Pi 会话等到 initialized）时写进会话库，与 `automation`
	 * 运行期工具隔离解耦；普通用户会话为 undefined。
	 */
	ownership: SessionOwnership | undefined;
	/**
	 * 拥有这一行的自动化任务标识（与 `ownership` 同步，兼容旧读写路径）。
	 */
	automationId: string | undefined;
	agent: A | undefined;
	unsubscribe: (() => void) | undefined;
	/** 正在看这个会话的端 */
	readonly holders: Set<string>;
	/** 在途的动作与请求数。大于零时不会被空闲回收 */
	holds: number;
	/** 持有归零之后再执行释放 */
	pendingRelease: boolean;
	/** 同一会话的动作串行执行 */
	tail: Promise<void>;
	phase: SessionPhase;
	/** 建立中的单飞句柄,建立结束即清空 */
	opening: Promise<void> | undefined;
	/** 是否正处于首次装载的后台初始化阶段 */
	initializing?: boolean;
	/** 待关闭的倒计时 */
	closeTimer: ReturnType<typeof setTimeout> | undefined;
	/**
	 * 取消水位。
	 *
	 * 排队中的回合在入队时记下它，出队时比对：期间来过 `chat/turnCancelled` 就不再启动运行。
	 * 没有这一层，取消会先跑完，随后出队的 prompt 又拉起一个没人停的运行。
	 */
	cancelEpoch: number;
	/** 上一次事件是不是压缩中，压缩结束的那一下要重算用量 */
	wasCompacting: boolean;
	/** 最近一轮的收尾，新一轮开始时清空 */
	turnOutcome: TurnResult | undefined;
	/** 已读水位，Unix 毫秒；零表示从未标记 */
	seenAt: number;
	/** 上一次广播给清单的状态，比对它才知道要不要再推 */
	lastStatus: SessionStatus;
	/** 最近一次被用到的时间，按内存水位回收时从最旧的开始 */
	lastUsedAt: number;
	readonly channels: Map<Channel, ChannelState>;
	readonly projector: ActionProjector;
}

/** 空闲状态。没装载的会话与释放后的行都用它，不另记一份。 */
export const IDLE_STATUS: SessionStatus = {
	activity: "idle",
	turnOutcome: undefined,
	pendingInput: 0,
	seenAt: 0,
};

/**
 * 两份状态是否一模一样。
 *
 * turnOutcome 是对象，引用比不出版本差别，得逐字段比；不比就会每次都判不等，清单跟着每帧重推。
 */
export function sameStatus(left: SessionStatus, right: SessionStatus): boolean {
	if (
		left.activity !== right.activity ||
		left.pendingInput !== right.pendingInput ||
		left.seenAt !== right.seenAt
	) {
		return false;
	}
	if (left.turnOutcome === undefined || right.turnOutcome === undefined) {
		return left.turnOutcome === right.turnOutcome;
	}
	return (
		left.turnOutcome.at === right.turnOutcome.at &&
		left.turnOutcome.outcome === right.turnOutcome.outcome &&
		left.turnOutcome.message === right.turnOutcome.message
	);
}

export interface SessionHubOptions<A extends HubAgent> {
	/** 建会话用的工厂 */
	readonly factory: AgentFactory<A>;
	/** 外部 ACP 会话运行时，缺省时仅支持 Pi 会话 */
	readonly acpRuntime?: AcpAgentRuntime;
	/** 无项目会话的隔离临时工作区根目录 */
	readonly scratchDir?: string;
	/** 每个通道保留的动作条数 */
	readonly replayLimit?: number;
	/** entries 未指定条数时的默认页大小 */
	readonly defaultPageSize?: number;
	/** entries 允许的最大页大小 */
	readonly maxPageSize?: number;
	/** 没人订阅且不在运行后,等多久回收,毫秒 */
	readonly idleCloseMs?: number;
	/**
	 * 会话清单有变化。
	 *
	 * 新建、打开、分叉、改名、删除与一轮结束都会通知，端点据此把新的摘要推给所有端；
	 * 会话文件为空的内存会话不通知。
	 */
	readonly onSessionChanged?: (file: string, change: "changed" | "removed") => void;
	/**
	 * 会话的活动状态迁移了。
	 *
	 * 与 onSessionChanged 分开：状态一轮里要变好几次，每次都不该去读会话文件。
	 */
	readonly onStatusChanged?: (file: string, status: SessionStatus) => void;
	/**
	 * 会话收到了一条用户消息。
	 *
	 * 首条用户消息提交后即可并行触发自动命名，不必等到首轮回复全部结束。
	 */
	readonly onUserMessage?: (file: string, text: string) => void;
	/**
	 * 已读水位的读写口。
	 *
	 * 给出时标记已读会写穿到会话记录（重启之后未读提示不该重新冒出来），新建行按记录回填；
	 * 不给时水位只活在进程内存里，测试与没有持久化需求的内嵌方用它。
	 */
	readonly seenWatermarks?: SeenWatermarkStore;
	/**
	 * 会话记录的写入口。
	 *
	 * 给出时名字、首条消息与最后活动时刻在事件发生时就记下来，侧栏的列表不再靠扫会话文件。
	 * ACP 会话不进这张表：它自己没有 JSONL 文件，元数据在 `acp-sessions.json` 里。
	 */
	readonly records?: SessionRecordSink;
	/**
	 * 这条会话是否已归档。
	 *
	 * 归档是冻结：读得到历史，但任何追加都要先解档。缺省一律算未归档，让没有记录表的嵌入方
	 * （测试、mock）照常工作。
	 */
	readonly archivedOf?: (file: string) => boolean;
}

/** 会话定位符归一化：ACP URI 原样保留，本地文件解析成绝对路径。 */
export function normalizeFile(file: string): string {
	return isAcpLocator(file) ? file : resolve(file);
}
