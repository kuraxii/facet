/**
 * 会话记录与归档护栏的接缝。
 *
 * 登记表只关心「这一行现在是什么状态」，而有三件事不属于状态机、只属于持久化与策略：
 *
 * - **已读水位**：标记已读写穿到 `session.db`，新建行按记录回填；
 * - **事件事实**：名字、首条消息与最后活动时刻在事件发生时就记下来，侧栏不再扫会话文件；
 * - **归档护栏**：归档是冻结，任何追加都要先解档。
 *
 * 这三件事的键空间容易错位：记录行的主键在 Pi 会话上是会话标识、在 ACP 会话上是定位符，
 * 而登记行里两个值都各有出处。所以取键只有 `recordIdOf` 一处，三个入口都必须经过它。
 */
import { isAcpLocator, type Message, type SessionEvent } from "@facet/protocol";
import type {
	SeenWatermarkStore,
	SessionEventPatch,
	SessionOwnership,
	SessionRecordSink,
} from "../session-store.ts";
import { SessionArchivedError } from "./errors.ts";
import { type HubAgent, normalizeFile, type SessionState } from "./types.ts";

/** 接缝的依赖：三个可选的口子，没接时对应能力整体关闭。 */
export interface SessionRecordBridgeOptions {
	/** 已读水位的读写口 */
	seenWatermarks?: SeenWatermarkStore;
	/** 会话记录的写入口 */
	records?: SessionRecordSink;
	/** 这条会话是否已归档 */
	archivedOf?: (file: string) => boolean;
}

export class SessionRecordBridge {
	private readonly seenWatermarks: SeenWatermarkStore | undefined;
	private readonly records: SessionRecordSink | undefined;
	private readonly archivedOf: ((file: string) => boolean) | undefined;

	constructor(options: SessionRecordBridgeOptions) {
		this.seenWatermarks = options.seenWatermarks;
		this.records = options.records;
		this.archivedOf = options.archivedOf;
	}

	/**
	 * 记录库里的行标识。
	 *
	 * Pi 会话的行主键是会话标识，ACP 会话按定位符建行——两种会话的行主键不是一回事，凡读写
	 * `session.db` 的行都得先过这一层，否则水位会写到一个永远没人读的键上。
	 */
	recordIdOf(file: string | undefined, sessionId: string): string {
		return file !== undefined && isAcpLocator(file) ? file : sessionId;
	}

	/** 新建行时的已读水位：按会话记录回填，没有记录时为零。 */
	seenAtOf(recordId: string): number {
		return this.seenWatermarks?.read(recordId) ?? 0;
	}

	/** 记下这一行此刻的已读水位。 */
	markSeen<A extends HubAgent>(row: SessionState<A>): void {
		this.seenWatermarks?.write(this.recordIdOf(row.file, row.sessionId), row.seenAt);
	}

	/** 会话行被删掉时清掉它记录库里的那一行。 */
	forget(recordId: string): void {
		this.records?.remove(recordId);
	}

	/** 记下通用归属命名空间与侧栏隐藏策略；还没有文件路径的内存会话等路径就位再记。 */
	claimOwner(recordId: string, file: string | undefined, ownership: SessionOwnership): void {
		if (file === undefined || file.length === 0) {
			return;
		}
		this.records?.claimSessionOwner(recordId, normalizeFile(file), ownership);
	}

	/** 记下自动化任务对会话的归属；还没有文件路径的内存会话等路径就位再记。 */
	claimAutomation(recordId: string, file: string | undefined, automationId: string): void {
		if (file === undefined || file.length === 0) {
			return;
		}
		this.records?.claimAutomationSession(recordId, normalizeFile(file), automationId);
	}

	/**
	 * 直接记一条事件组字段，不经过行。
	 *
	 * 没装载的会话没有登记行，改名这类操作只能按文件直接写：侧栏不该等 Watcher 校正才看到新名字。
	 */
	noteEventDirect(patch: SessionEventPatch): void {
		this.records?.noteEvent(patch);
	}

	/** 记下事件里的身份事实：文件路径、目录与最后活动时刻。 */
	noteIdentity<A extends HubAgent>(row: SessionState<A>, patch: Omit<SessionEventPatch, "id">): void {
		this.noteEvent(row, patch);
	}

	/**
	 * 把事件里属于会话记录的事实记下来。
	 *
	 * 只记两类：名字（改名事件）与用户消息；只有用户发消息开启一轮对话时推进最后活动时刻，
	 * 中间条目提交、工具调用与回合收尾不再改写，保证多个并发运行中的会话在侧栏保持稳定顺序。
	 */
	noteEventOf<A extends HubAgent>(row: SessionState<A>, event: SessionEvent): void {
		switch (event.type) {
			case "name":
				// 改名只更新名字，不推进最后活动时刻，避免侧栏会话因重命名跳位
				this.noteEvent(row, { name: event.name ?? undefined });
				return;
			case "message_end": {
				if (event.message.role !== "user") {
					return;
				}
				// 首条 user 消息只会出现一次；写库那边也只在列为空时填，重复上报不会覆盖
				this.noteEvent(row, { firstMessage: userTextOf(event.message), lastActivityAt: Date.now() });
				// 用户往收起区的会话发消息，不需要先调命令：它自己回到活跃区
				this.records?.revive(this.recordIdOf(row.file, row.sessionId));
				return;
			}
			default:
				return;
		}
	}

	/**
	 * 归档的会话不接受写入。
	 *
	 * 所有追加最终都经过这里：装载（`openSession`）、分叉、串行写入（`withSession`）与分支回退。
	 * 读历史不受影响——归档页与只读预览都不装载会话。
	 *
	 * 路径在这里归一化，而不是交给每个调用方：拦截一旦依赖调用方先归一化，漏一处就是一条
	 * 绕过护栏的写入路径。
	 */
	/** 判断会话文件是否已归档（路径在内部统一归一化）。 */
	isArchived(file: string | undefined): boolean {
		if (file === undefined || file.length === 0) {
			return false;
		}
		return this.archivedOf?.(normalizeFile(file)) === true;
	}

	assertWritable(file: string | undefined): void {
		if (file === undefined || file.length === 0) {
			return;
		}
		if (this.isArchived(file)) {
			throw new SessionArchivedError(normalizeFile(file));
		}
	}

	/**
	 * 把一个事件的事实记进会话记录。
	 *
	 * ACP 会话没有 JSONL 文件，元数据留在 `acp-sessions.json`，不进这张表；内存会话还没有文件
	 * 路径，等 `initialized` 拿到真实路径之后再记。
	 */
	private noteEvent<A extends HubAgent>(row: SessionState<A>, patch: Omit<SessionEventPatch, "id">): void {
		if (this.records === undefined || row.file === undefined || isAcpLocator(row.file)) {
			return;
		}
		this.records.noteEvent({ id: row.sessionId, ...patch });
	}
}

/**
 * 一条用户消息的展示文本。
 *
 * 只取文本块：图片与工具块对侧栏标题没有意义，拼进标题反而会把名字挤没。
 */
export function userTextOf(message: Message): string {
	if (message.role !== "user") {
		return "";
	}
	return message.content
		.filter((block) => block.type === "text")
		.map((block) => ("text" in block ? block.text : ""))
		.join(" ")
		.trim();
}
