/**
 * 会话登记、通道与动作扇出。
 *
 * 一个会话对应一行登记、一个 PiAgent、一条会话通道与一条对话通道,这里是进程内唯一的
 * 会话登记处:建、开、复用、释放都由它决定。通道各自定序、各自订阅,因此只渲染侧栏的端
 * 可以只订阅会话通道;多个端可以同时订阅同一通道。
 *
 * 一行的寿命由持有者与运行状态共同决定:没人订阅且不在运行时进入待关闭,倒计时结束才回收;
 * 还在推进就等它停下。运行状态本身只由 PiAgent 维护,这里不复制。
 *
 * 三个相邻职责已经拆到 `session-hub/` 下：类型与纯判定（`types.ts`）、错误（`errors.ts`）、
 * 记录与归档护栏的接缝（`record-bridge.ts`）、活动状态推导与推送（`status-reporter.ts`）。
 * 本文件只留登记本身：建、开、复用、持有、释放、通道扇出与寿命倒计时。对外出口仍从这里
 * 转发，导入路径不变。
 */

import { existsSync } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import {
	type AcpAgentRuntime,
	type ManagedAgent,
	type PiAgentLaunchOptions,
	renamePersistedSession,
	type SystemContextScope,
} from "@facet/agent";
import type {
	Action,
	Channel,
	ContextBreakdown,
	ContextRef,
	ImageBlock,
	InheritedContext,
	SessionActivity,
	SessionOutlineTurn,
	SessionSnapshot,
	SessionStatus,
	SlashCommand,
	TextMention,
} from "@facet/protocol";
import { isAcpLocator, makeChannel, PI_AGENT_ID, parseAcpLocator, parseChannel } from "@facet/protocol";
import { ActionProjector } from "./action-projector.ts";
import { debugLog, errorLog, infoLog } from "./log.ts";
import {
	ensureChannel,
	lastSeqOf,
	publishAction,
	requireSessionChannel,
	subscribeChannel,
	unsubscribeChannel,
} from "./session-hub/channels.ts";
import { SessionContextSync } from "./session-hub/context-sync.ts";
import { SessionRecordBridge, userTextOf } from "./session-hub/record-bridge.ts";
import { SessionStatusReporter } from "./session-hub/status-reporter.ts";
import {
	type ActionSink,
	type AgentFactory,
	type HubAgent,
	IDLE_STATUS,
	normalizeFile,
	type SessionHubOptions,
	type SessionLease,
	type SessionState,
	type Subscription,
	type TurnTicket,
} from "./session-hub/types.ts";
import { automationOwnerOf, parseAutomationOwner, type SessionOwnership } from "./session-store.ts";

/** 解析会话归属：显式 `ownership` 优先，其次按 `automation + automationId` 推导隐藏归属。 */
function resolveOwnership(options: {
	ownership?: SessionOwnership;
	automation?: boolean;
	automationId?: string;
}): SessionOwnership | undefined {
	if (options.ownership !== undefined) {
		return options.ownership;
	}
	if (options.automation === true && options.automationId !== undefined) {
		return { owner: automationOwnerOf(options.automationId), hidden: true };
	}
	return undefined;
}

export {
	ChannelNotFoundError,
	SessionArchivedError,
	SessionBoundaryNotFoundError,
	SessionBusyError,
	SessionConflictError,
	SessionEntryNotFoundError,
	SessionFileMissingError,
	SessionNotFoundError,
} from "./session-hub/errors.ts";
// 对外出口保持不变：拆出去的类型与错误继续从本文件转发，调用方的导入路径不动
export type {
	ActionSink,
	AgentFactory,
	ChannelState,
	HubAgent,
	SessionHubOptions,
	SessionLease,
	SessionState,
	Subscription,
	TurnTicket,
} from "./session-hub/types.ts";

import {
	SessionBoundaryNotFoundError,
	SessionBusyError,
	SessionConflictError,
	SessionEntryNotFoundError,
	SessionFileMissingError,
	SessionNotFoundError,
} from "./session-hub/errors.ts";

/** 文件是否存在。 */
async function fileExists(file: string): Promise<boolean> {
	try {
		await stat(file);
		return true;
	} catch {
		return false;
	}
}

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 500;
const DEFAULT_IDLE_CLOSE_MS = 5 * 60 * 1000;

export class SessionHub<A extends HubAgent = ManagedAgent> {
	private readonly factory: AgentFactory<A>;
	private readonly acpRuntime: AcpAgentRuntime | undefined;
	private readonly scratchDir: string | undefined;
	private readonly replayLimit: number;
	private readonly pageSize: { default: number; max: number };
	private readonly idleCloseMs: number;
	/** 记录与归档护栏的接缝：水位、事件事实与冻结判定都从这里进 */
	private readonly recordBridge: SessionRecordBridge;
	/** 活动状态推导与推送 */
	private readonly status: SessionStatusReporter;
	/** 系统上下文变更的单调代次与自动重载协调器 */
	private readonly contextSync: SessionContextSync<A>;
	private readonly table = new Map<string, SessionState<A>>();
	/** 主会话 id -> 当前挂载的旁路内存会话 id */
	private readonly sideByParent = new Map<string, string>();
	/** 正在建连中的旁路请求：防止多端并发派生出孤儿旁路会话 */
	private readonly openingSide = new Map<string, { promise: Promise<SessionSnapshot>; cancelled: boolean }>();

	constructor(options: SessionHubOptions<A>) {
		this.factory = options.factory;
		this.acpRuntime = options.acpRuntime;
		this.scratchDir = options.scratchDir;
		this.replayLimit = options.replayLimit ?? 512;
		this.pageSize = {
			default: options.defaultPageSize ?? DEFAULT_PAGE_SIZE,
			max: options.maxPageSize ?? MAX_PAGE_SIZE,
		};
		this.idleCloseMs = options.idleCloseMs ?? DEFAULT_IDLE_CLOSE_MS;
		this.onSessionChanged = options.onSessionChanged;
		this.onStatusChanged = options.onStatusChanged;
		this.onUserMessage = options.onUserMessage;
		this.recordBridge = new SessionRecordBridge({
			...(options.seenWatermarks === undefined ? {} : { seenWatermarks: options.seenWatermarks }),
			...(options.records === undefined ? {} : { records: options.records }),
			...(options.archivedOf === undefined ? {} : { archivedOf: options.archivedOf }),
		});
		this.status = new SessionStatusReporter(options.onStatusChanged);
		this.contextSync = new SessionContextSync<A>({
			getRow: (sessionId) => this.table.get(sessionId),
			listRows: () => this.table.values(),
			isArchived: (file) => this.recordBridge.isArchived(file),
			reloadRow: async (sessionId) => await this.reloadRowForSync(sessionId),
		});
	}

	/** 通知清单变化的回调，没有接的时候什么都不做。 */
	private readonly onSessionChanged: ((file: string, change: "changed" | "removed") => void) | undefined;

	/** 通知活动状态迁移的回调，没有接的时候什么都不做。 */
	private readonly onStatusChanged: ((file: string, status: SessionStatus) => void) | undefined;

	/** 通知收到用户消息的回调，没有接的时候什么都不做。 */
	private readonly onUserMessage: ((file: string, text: string) => void) | undefined;

	/** 会话文件的清单有变化，通知外面。 */
	private noteSessions(file: string | undefined, change: "changed" | "removed"): void {
		if (file !== undefined) {
			this.onSessionChanged?.(file, change);
		}
	}

	/** 把会话行的通用归属与隐藏策略写进会话库；行还没有文件路径时等路径就位再调。 */
	private claimOwner(row: SessionState<A>, ownership: SessionOwnership | undefined): void {
		if (ownership === undefined) {
			return;
		}
		this.recordBridge.claimOwner(this.recordBridge.recordIdOf(row.file, row.sessionId), row.file, ownership);
	}

	/** 建一个新会话并登记。Pi 会话立即建文件；ACP 会话待初始化分配外部 id 后补全定位符。 */
	async createSession(
		options: PiAgentLaunchOptions & {
			agentId?: string;
			automationId?: string;
			ownership?: SessionOwnership;
		} = {},
	): Promise<SessionSnapshot> {
		const { automationId, ownership: explicitOwnership, ...launchOptions } = options;
		const ownership = resolveOwnership({
			ownership: explicitOwnership,
			automation: options.automation,
			automationId,
		});
		let cwd = options.cwd;
		if (cwd === undefined && this.scratchDir !== undefined) {
			cwd = this.scratchDir;
			await mkdir(cwd, { recursive: true });
		}
		const agentId = options.agentId;
		if (agentId !== undefined && agentId !== PI_AGENT_ID) {
			if (this.acpRuntime === undefined) {
				throw new Error(`ACP runtime is unavailable for agent: ${agentId}`);
			}
			const agent = this.acpRuntime.create({
				agentId,
				cwd,
				name: options.name,
				...(options.automation === true ? { automation: true } : {}),
			});
			try {
				await agent.initialize();
			} catch (error) {
				errorLog("sessions", "Failed to initialize ACP session", { agentId, cwd, error });
				agent.dispose();
				throw error;
			}
			this.attach(agent as unknown as A);
			const created = this.table.get(agent.id);
			if (created !== undefined) {
				if (options.automation === true) {
					created.automation = true;
				}
				if (ownership !== undefined) {
					created.ownership = ownership;
					created.automationId = parseAutomationOwner(ownership.owner);
					this.claimOwner(created, ownership);
				}
			}
			this.noteSessions(agent.file, "changed");
			infoLog("sessions", "Created session", { sessionId: agent.id, agentId, cwd });
			return this.snapshotRow(this.requireRow(agent.id));
		}
		const startEpoch = this.contextSync.currentEpoch();
		const agent = await this.factory.create({ ...launchOptions, cwd, deferInitialization: true });
		this.attach(agent, startEpoch);
		const created = this.table.get(agent.id);
		if (created !== undefined) {
			if (options.automation === true) {
				created.automation = true;
			}
			if (ownership !== undefined) {
				created.ownership = ownership;
				created.automationId = parseAutomationOwner(ownership.owner);
				this.claimOwner(created, ownership);
			}
		}
		this.noteSessions(agent.file === undefined ? undefined : normalizeFile(agent.file), "changed");
		infoLog("sessions", "Created session", { sessionId: agent.id, agentId: PI_AGENT_ID, cwd });
		return this.snapshotRow(this.requireRow(agent.id));
	}

	/**
	 * 按会话定位符取会话,已登记时复用。
	 *
	 * 支持本地 `.jsonl` 文件（Pi）与 `acp://<agentId>/<externalSessionId>`（ACP）。
	 * `options.automation` 为真时按自动化会话规则装载（无人值守复用上次会话）。
	 */
	async openSession(
		file: string,
		cwd?: string,
		options: { automation?: boolean; automationId?: string; ownership?: SessionOwnership } = {},
	): Promise<SessionSnapshot> {
		// 归档的会话不给装载：装载之后唯一的去处就是往里写，而它只该被读
		this.recordBridge.assertWritable(file);
		if (isAcpLocator(file)) {
			return await this.openAcpSession(file, cwd, options);
		}
		const automation = options.automation === true;
		const ownership = resolveOwnership(options);
		const key = normalizeFile(file);
		// 尚未写入首条消息的会话也有运行内文件路径，可以直接复用。
		const sessionId = this.sessionIdByFile(key) ?? (await this.factory.peekSessionId(key));
		const existing = this.table.get(sessionId);
		if (existing) {
			if (existing.file !== undefined && existing.file !== key) {
				throw new SessionConflictError(key, existing.file);
			}
			if (existing.opening !== undefined) {
				await existing.opening;
			}
			if (automation && !existing.automation) {
				throw new Error("Session is already open as an interactive session");
			}
			if (ownership !== undefined) {
				existing.ownership = ownership;
				existing.automationId = parseAutomationOwner(ownership.owner);
				this.claimOwner(existing, ownership);
			}
			this.noteSessions(key, "changed");
			return this.snapshotRow(this.requireRow(sessionId));
		}

		const row: SessionState<A> = {
			sessionId,
			file: key,
			inheritFrom: undefined,
			automation,
			ownership,
			automationId: parseAutomationOwner(ownership?.owner),
			agent: undefined,
			unsubscribe: undefined,
			holders: new Set(),
			holds: 0,
			pendingRelease: false,
			tail: Promise.resolve(),
			phase: "opening",
			opening: undefined,
			closeTimer: undefined,
			cancelEpoch: 0,
			wasCompacting: false,
			turnOutcome: undefined,
			seenAt: this.recordBridge.seenAtOf(this.recordBridge.recordIdOf(key, sessionId)),
			lastStatus: { activity: "idle", turnOutcome: undefined, pendingInput: 0, seenAt: 0 },
			lastUsedAt: Date.now(),
			channels: new Map(),
			projector: new ActionProjector(sessionId),
		};
		row.opening = this.buildOpen(row, cwd, automation);
		this.table.set(sessionId, row);
		try {
			await row.opening;
		} catch (error) {
			errorLog("sessions", "Failed to open session", { sessionId, file: key, error });
			this.contextSync.forget(sessionId);
			this.table.delete(sessionId);
			throw error;
		} finally {
			row.opening = undefined;
		}
		this.noteSessions(key, "changed");
		infoLog("sessions", "Opened session", { sessionId, file: key });
		return this.snapshotRow(row);
	}

	private async openAcpSession(
		locator: string,
		cwd?: string,
		options: { automation?: boolean; automationId?: string; ownership?: SessionOwnership } = {},
	): Promise<SessionSnapshot> {
		const automation = options.automation === true;
		const ownership = resolveOwnership(options);
		const acpRuntime = this.acpRuntime;
		if (acpRuntime === undefined) {
			throw new SessionFileMissingError(locator);
		}
		const parsed = parseAcpLocator(locator);
		if (parsed === undefined || acpRuntime.index.summaryOf(locator) === undefined) {
			throw new SessionFileMissingError(locator);
		}
		const existingId = this.sessionIdByFile(locator) ?? parsed.externalSessionId;
		const existing = this.table.get(existingId);
		if (existing !== undefined) {
			if (existing.opening !== undefined) {
				await existing.opening;
			}
			if (automation && !existing.automation) {
				throw new Error("Session is already open as an interactive session");
			}
			if (ownership !== undefined) {
				existing.ownership = ownership;
				existing.automationId = parseAutomationOwner(ownership.owner);
				this.claimOwner(existing, ownership);
			}
			this.noteSessions(locator, "changed");
			return this.snapshotRow(existing);
		}
		const row: SessionState<A> = {
			sessionId: existingId,
			file: locator,
			automation,
			ownership,
			automationId: parseAutomationOwner(ownership?.owner),
			agent: undefined,
			unsubscribe: undefined,
			holders: new Set(),
			holds: 0,
			pendingRelease: false,
			tail: Promise.resolve(),
			phase: "opening",
			opening: undefined,
			closeTimer: undefined,
			cancelEpoch: 0,
			wasCompacting: false,
			turnOutcome: undefined,
			seenAt: this.recordBridge.seenAtOf(this.recordBridge.recordIdOf(locator, existingId)),
			lastStatus: { activity: "idle", turnOutcome: undefined, pendingInput: 0, seenAt: 0 },
			lastUsedAt: Date.now(),
			channels: new Map(),
			projector: new ActionProjector(existingId),
			inheritFrom: undefined,
		};
		row.opening = (async () => {
			const agent = acpRuntime.open(locator, cwd, { automation }) as unknown as A;
			row.agent = agent;
			row.phase = "open";
			row.unsubscribe = agent.subscribe((event) => this.onAgentEvent(row, event));
			this.startInitialization(row);
			this.status.note(row);
			this.syncIdlePhase(row);
		})();
		this.table.set(existingId, row);
		if (ownership !== undefined) {
			this.claimOwner(row, ownership);
		}
		try {
			await row.opening;
		} catch (error) {
			errorLog("sessions", "Failed to open ACP session", { sessionId: existingId, file: locator, error });
			this.table.delete(existingId);
			throw error;
		} finally {
			row.opening = undefined;
		}
		this.noteSessions(locator, "changed");
		infoLog("sessions", "Opened ACP session", { sessionId: existingId, file: locator });
		return this.snapshotRow(row);
	}

	/**
	 * 分叉出新会话并登记，原会话不受影响。
	 *
	 * beforeEntryId 给出时复制到它之前的条目为止，界面用它按轮分叉：一轮结束后可能还会
	 * 追加 usage、session_info、compaction 等条目，所以分叉点取下一轮开始处的前一条。
	 * 缺省时复制整条活动分支。运行中的会话不允许分叉：这一轮还没写盘，分叉点对不上。
	 */
	async forkSession(options: {
		sessionFile: string;
		beforeEntryId?: string;
		cwd?: string;
	}): Promise<SessionSnapshot> {
		// 分叉要从源会话复制历史，等同一次写入准备：归档的先解档
		this.recordBridge.assertWritable(options.sessionFile);
		const opened = this.sessionIdByFile(options.sessionFile);
		const source = opened === undefined ? undefined : this.table.get(opened);
		if (source?.agent?.isBusy === true) {
			throw new SessionBusyError(source.sessionId);
		}
		// 源会话在整个复制期间持有,避免复制到一半被回收
		const lease = source === undefined ? undefined : this.holdRow(source);
		try {
			const entryId = this.forkPoint(source, options.beforeEntryId);
			const startEpoch = this.contextSync.currentEpoch();
			const agent = await this.factory.fork({
				deferInitialization: true,
				sessionFile: options.sessionFile,
				...(entryId === undefined ? {} : { entryId }),
				...(options.cwd === undefined ? {} : { cwd: options.cwd }),
			});
			this.attach(agent, startEpoch);
			this.noteSessions(agent.file === undefined ? undefined : normalizeFile(agent.file), "changed");
			return this.snapshotRow(this.requireRow(agent.id));
		} finally {
			lease?.release();
		}
	}

	/**
	 * 分叉点：给出 beforeEntryId 时取它在活动分支上的前一条，缺省留空由工厂取叶子。
	 *
	 * beforeEntryId 需要会话已在主机上打开才能定位；没打开或不在分支上时报错。
	 */
	private forkPoint(
		source: SessionState<A> | undefined,
		beforeEntryId: string | undefined,
	): string | undefined {
		if (beforeEntryId === undefined) {
			return undefined;
		}
		if (!source?.agent) {
			throw new SessionEntryNotFoundError(beforeEntryId);
		}
		const entryId = source.agent.entryBefore(beforeEntryId);
		if (entryId === null) {
			throw new SessionEntryNotFoundError(beforeEntryId);
		}
		return entryId;
	}

	/** 登记一个已建好的会话。同一会话已有另一份状态时保留先登记的,丢弃新的。 */
	attach(agent: A, startEpoch = this.contextSync.currentEpoch()): void {
		const sessionId = agent.id;
		const existing = this.table.get(sessionId);
		if (existing) {
			if (existing.agent !== agent) {
				agent.dispose();
			}
			return;
		}
		const row: SessionState<A> = {
			sessionId,
			file: agent.file === undefined ? undefined : normalizeFile(agent.file),
			inheritFrom: undefined,
			automation: false,
			ownership: undefined,
			automationId: undefined,
			agent,
			unsubscribe: undefined,
			holders: new Set(),
			holds: 0,
			pendingRelease: false,
			tail: Promise.resolve(),
			phase: "open",
			opening: undefined,
			closeTimer: undefined,
			cancelEpoch: 0,
			wasCompacting: false,
			turnOutcome: undefined,
			seenAt: this.recordBridge.seenAtOf(
				this.recordBridge.recordIdOf(
					agent.file === undefined ? undefined : normalizeFile(agent.file),
					sessionId,
				),
			),
			lastStatus: { activity: "idle", turnOutcome: undefined, pendingInput: 0, seenAt: 0 },
			lastUsedAt: Date.now(),
			channels: new Map(),
			projector: new ActionProjector(sessionId),
		};
		ensureChannel(row, makeChannel("session", sessionId), this.replayLimit);
		ensureChannel(row, makeChannel("chat", sessionId), this.replayLimit);
		row.unsubscribe = agent.subscribe((event) => this.onAgentEvent(row, event));
		this.table.set(sessionId, row);
		// 登记时就记下身份事实：文件路径、目录与最后活动时刻。名字与首条消息等事件到了再补
		this.recordBridge.noteIdentity(row, {
			...(row.file === undefined ? {} : { path: row.file }),
			cwd: agent.snapshot().cwd,
			lastActivityAt: Date.now(),
		});
		this.startInitialization(row);
		this.syncIdlePhase(row);
		this.contextSync.track(row, startEpoch);
	}

	/**
	 * 登记一个由调用方建好的会话并读回快照。
	 *
	 * 内存会话走这条路：条目、模型与是否继承上下文都由调用方决定，登记表只负责行、通道与寿命。
	 * `inheritFrom` 记在行上，重连后重取快照仍然带着它；同时建立父子索引并通知主会话频道。
	 */
	attachInherited(agent: A, inheritFrom: InheritedContext): SessionSnapshot {
		this.attach(agent);
		const row = this.requireRow(agent.id);
		row.inheritFrom = inheritFrom;
		this.sideByParent.set(inheritFrom.sessionId, agent.id);
		this.notifyParentSideChanged(inheritFrom.sessionId, agent.id);
		return this.snapshotRow(row);
	}

	/**
	 * 按主会话幂等获取或派生一条旁路内存会话。
	 *
	 * 若主会话下已有活跃旁路且 `forceNew` 不为真，直接复用既有实例返回快照；
	 * 多端同时触发时共用同一个在途 Promise，避免建出孤儿会话。
	 */
	async ensureSideSession(options: {
		fromSessionId: string;
		forceNew?: boolean;
		create: () => Promise<{ agent: A; leafId: string }>;
	}): Promise<SessionSnapshot> {
		const { fromSessionId, forceNew = false, create } = options;
		while (true) {
			const inFlight = this.openingSide.get(fromSessionId);
			if (inFlight !== undefined) {
				if (!forceNew) {
					return await inFlight.promise;
				}
				await inFlight.promise.catch(() => undefined);
				continue;
			}
			if (!forceNew) {
				const existingId = this.sideByParent.get(fromSessionId);
				if (existingId !== undefined && this.table.has(existingId)) {
					return await this.snapshot(existingId);
				}
			}
			const slot = {
				promise: undefined as unknown as Promise<SessionSnapshot>,
				cancelled: false,
			};
			slot.promise = (async () => {
				try {
					if (forceNew) {
						this.releaseSideForParent(fromSessionId, false);
					}
					const { agent, leafId } = await create();
					if (slot.cancelled) {
						agent.dispose();
						throw new SessionNotFoundError(fromSessionId);
					}
					return this.attachInherited(agent, { sessionId: fromSessionId, leafId });
				} finally {
					if (this.openingSide.get(fromSessionId) === slot) {
						this.openingSide.delete(fromSessionId);
					}
				}
			})();
			this.openingSide.set(fromSessionId, slot);
			return await slot.promise;
		}
	}

	/**
	 * 归档主会话时的内存驱逐：卸载主会话自身（如仍在内存）并连带释放其挂着的旁路会话。
	 */
	archiveEvict(file: string, recordId?: string): void {
		const sessionId = this.sessionIdByFile(file) ?? recordId;
		if (sessionId === undefined) {
			return;
		}
		this.release(sessionId);
		this.releaseSideForParent(sessionId, true);
	}

	has(sessionId: string): boolean {
		return this.table.has(sessionId);
	}

	sessionIds(): string[] {
		return [...this.table.keys()];
	}

	/** 会话文件对应的会话 id,未登记时为空。 */
	sessionIdByFile(file: string): string | undefined {
		const key = normalizeFile(file);
		for (const row of this.table.values()) {
			if (row.file === key) {
				return row.sessionId;
			}
		}
		return undefined;
	}

	/** 取会话的 agent,供端点执行发消息、中止与读取条目。 */
	/**
	 * 取运行态,供检查与测试。
	 *
	 * 执行会改变会话的动作要走 withSession:那里才登记持有并串行。
	 */
	agent(sessionId: string): A {
		const agent = this.requireRow(sessionId).agent;
		if (!agent) {
			throw new SessionNotFoundError(sessionId);
		}
		return agent;
	}

	/** 取会话的对外状态。会话正在建立时等它建好。 */
	/** 会话里能用的命令，界面在输入区列出它们。 */
	async commands(sessionId: string): Promise<SlashCommand[]> {
		const row = await this.requireReady(sessionId);
		this.touch(row);
		return row.agent?.commands() ?? [];
	}

	async snapshot(sessionId: string): Promise<SessionSnapshot> {
		const row = await this.requireReady(sessionId);
		this.touch(row);
		return this.snapshotRow(row);
	}

	/** 当前活动分支的上下文窗口分项拆解，按需查询。 */
	async contextDetails(sessionId: string): Promise<ContextBreakdown> {
		const row = await this.requireReady(sessionId);
		if (row.agent === undefined) {
			throw new SessionNotFoundError(sessionId);
		}
		this.touch(row);
		return row.agent.contextBreakdown();
	}

	/**
	 * 改名。
	 *
	 * 会话已经打开时直接改运行态,pi 会追加一条会话信息条目并把变化推给订阅者;没有打开的
	 * 会话按文件离线追加同样的条目,不必为此启动一个会话。
	 */
	async renameSession(file: string, name: string | undefined): Promise<void> {
		const trimmed = name?.trim() ?? "";
		if (isAcpLocator(file)) {
			if (this.acpRuntime === undefined || this.acpRuntime.index.summaryOf(file) === undefined) {
				throw new SessionFileMissingError(file);
			}
			const sessionId = this.sessionIdByFile(file);
			if (sessionId !== undefined && this.table.has(sessionId)) {
				await this.withSession(sessionId, async (agent) => {
					agent.setName(trimmed);
				});
			}
			await this.acpRuntime.index.rename(file, trimmed);
			this.noteSessions(file, "changed");
			return;
		}
		const key = normalizeFile(file);
		// 新建的 Pi 会话在首条助手回复落盘前可能还没有磁盘文件；已在内存打开的会话直接走运行态改名
		const liveSessionId = this.sessionIdByFile(key);
		const liveRow = liveSessionId === undefined ? undefined : this.table.get(liveSessionId);
		if (liveRow !== undefined) {
			if (liveRow.file !== undefined && liveRow.file !== key) {
				throw new SessionConflictError(key, liveRow.file);
			}
			await this.withSession(liveRow.sessionId, async (agent) => {
				agent.setName(trimmed);
			});
			this.noteSessions(key, "changed");
			return;
		}
		if (!(await fileExists(key))) {
			throw new SessionFileMissingError(key);
		}
		const sessionId = await this.factory.peekSessionId(key);
		const row = this.table.get(sessionId);
		if (row !== undefined) {
			if (row.file !== undefined && row.file !== key) {
				throw new SessionConflictError(key, row.file);
			}
			await this.withSession(sessionId, async (agent) => {
				agent.setName(trimmed);
			});
			this.noteSessions(key, "changed");
			return;
		}
		renamePersistedSession(key, trimmed);
		// 没打开的会话没有事件可等，改名这一刻就直接记下，侧栏不必等 Watcher 校正
		this.recordBridge.noteEventDirect({
			id: sessionId,
			path: key,
			name: trimmed.length > 0 ? trimmed : undefined,
		});
		this.noteSessions(key, "changed");
	}

	/**
	 * 删除会话。
	 *
	 * 已经打开的会话先释放再删文件,免得运行态继续往已删除的文件里写;还在跑的一轮会随
	 * agent 一并销毁。会话文件之外的产物不动。
	 */
	async deleteSession(file: string): Promise<void> {
		if (isAcpLocator(file)) {
			if (this.acpRuntime === undefined) {
				throw new SessionFileMissingError(file);
			}
			const sessionId = this.sessionIdByFile(file);
			const row = sessionId === undefined ? undefined : this.table.get(sessionId);
			if (row !== undefined) {
				row.pendingRelease = false;
				this.drop(row);
			}
			if (sessionId !== undefined) {
				this.releaseSideForParent(sessionId, true);
			}
			const removed = await this.acpRuntime.index.remove(file);
			if (!removed && row === undefined) {
				throw new SessionFileMissingError(file);
			}
			// 意图行按定位符存，删掉会话就得连它一起删：对账会跳过 ACP 行，留着就再也清不掉
			this.recordBridge.forget(file);
			this.noteSessions(file, "removed");
			return;
		}
		const key = normalizeFile(file);
		if (!(await fileExists(key))) {
			throw new SessionFileMissingError(key);
		}
		const sessionId = await this.factory.peekSessionId(key);
		const row = this.table.get(sessionId);
		if (row !== undefined) {
			row.pendingRelease = false;
			this.drop(row);
		}
		this.releaseSideForParent(sessionId, true);
		await rm(key, { force: true });
		// 列表读记录表，不删这一行它会一直留在侧栏里
		this.recordBridge.forget(sessionId);
		this.noteSessions(key, "removed");
	}

	/**
	 * 释放指定代理后端当前在内存中打开的全部会话（不删除索引与历史记录）。
	 *
	 * 用于 ACP 插件停用、卸载或热重载时回收子进程与会话槽位，重新启用后仍可从索引恢复。
	 */
	disposeSessionsForAgent(agentId: string): number {
		let count = 0;
		for (const row of [...this.table.values()]) {
			const agentIdOfRow =
				row.agent !== undefined && "agentId" in row.agent && typeof row.agent.agentId === "string"
					? row.agent.agentId
					: undefined;
			const matchesAgent = agentIdOfRow === agentId;
			const matchesLocator =
				row.file !== undefined && isAcpLocator(row.file) && parseAcpLocator(row.file)?.agentId === agentId;
			if (!matchesAgent && !matchesLocator) {
				continue;
			}
			row.pendingRelease = false;
			this.drop(row);
			this.releaseSideForParent(row.sessionId, true);
			count += 1;
		}
		return count;
	}

	/**
	 * 回退到某条用户消息之前。
	 *
	 * 会话文件不动，只挪分支指针；挪完广播一条 chat/branchMoved，客户端据此重新装载历史。
	 * 运行中不允许回退：这一轮还没写盘，挪指针会把在途内容丢掉。
	 */
	async revertTo(sessionId: string, entryId: string): Promise<void> {
		this.recordBridge.assertWritable(this.table.get(sessionId)?.file);
		const row = this.requireRow(sessionId);
		if (row.agent?.isBusy === true) {
			throw new SessionBusyError(sessionId);
		}
		await this.withSession(sessionId, async (agent) => {
			await agent.revertTo(entryId);
		});
		const leafId = this.requireRow(sessionId).agent?.leafEntryId() ?? null;
		this.publish(row, row.projector.chatChannelFor(), { type: "chat/branchMoved", leafId });
	}

	/**
	 * 重载会话扩展、技能、提示词模板与 MCP 配置并返回最新快照。
	 *
	 * 运行中或压缩中拒绝重载，避免打断正在执行的回合；仅 Pi 会话支持。
	 */
	async reloadSession(sessionId: string): Promise<SessionSnapshot> {
		const row = await this.requireReady(sessionId);
		if (row.agent === undefined) {
			throw new SessionNotFoundError(sessionId);
		}
		if (row.agent.isBusy) {
			throw new SessionBusyError(sessionId);
		}
		const reload = row.agent.reload?.bind(row.agent);
		if (reload === undefined) {
			throw new Error("Current session does not support reloading");
		}
		const targetEpoch = this.contextSync.targetEpochOf(sessionId);
		await this.withSession(sessionId, async () => {
			await reload();
		});
		this.contextSync.markSynced(sessionId, targetEpoch);
		return this.snapshotRow(this.requireRow(sessionId));
	}

	/** 通知活跃会话系统上下文已变更；空闲会话立即调度重载，忙碌会话等回到空闲后补齐。 */
	invalidateSystemContext(scope: SystemContextScope): void {
		this.contextSync.invalidate(scope);
	}

	/** 等待所有在途的自动重载任务结束。 */
	async waitForContextSync(): Promise<void> {
		await this.contextSync.waitUntilSettled();
	}

	/** 在会话串行队列内执行自动重载；入队后若已忙碌或不支持重载则返回 false。 */
	private async reloadRowForSync(sessionId: string): Promise<boolean> {
		let reloaded = false;
		await this.withSession(sessionId, async (agent) => {
			if (agent.reload === undefined || agent.isBusy || agent.pendingPromptCount > 0) {
				return;
			}
			await agent.reload();
			reloaded = true;
		});
		return reloaded;
	}

	/** 中止时将未消费的排队消息广播给触发端，回填到输入框。 */
	reclaimQueue(
		sessionId: string,
		targetClientId: string | undefined,
		items: ReadonlyArray<{
			text: string;
			images?: ImageBlock[];
			refs?: readonly ContextRef[];
			mentions?: readonly TextMention[];
		}>,
	): void {
		if (items.length === 0) {
			return;
		}
		const row = this.table.get(sessionId);
		if (!row) {
			return;
		}
		this.publish(row, row.projector.chatChannelFor(), {
			type: "chat/queueReclaimed",
			targetClientId,
			items: items.map((item) => ({
				text: item.text,
				...(item.images === undefined ? {} : { images: item.images }),
				...(item.refs === undefined ? {} : { refs: [...item.refs] }),
				...(item.mentions === undefined ? {} : { mentions: [...item.mentions] }),
			})),
		});
	}

	/**
	 * 按数量上限回收闲置会话。
	 *
	 * 只回收没有订阅、没有在途动作、也没在跑的那些，从最久没被用过的开始；keep 里的会话
	 * 一律不动（界面正开着的那几个）。运行中的会话本身受保护，数量再多也不回收。
	 */
	enforceLimits(options: { maxSessions: number; keep?: readonly string[] }): string[] {
		const rows = [...this.table.values()];
		if (rows.length <= options.maxSessions) {
			return [];
		}
		const keep = new Set(options.keep ?? []);
		const idle = rows
			.filter((row) => {
				return (
					!keep.has(row.sessionId) &&
					row.phase !== "opening" &&
					row.holders.size === 0 &&
					row.holds === 0 &&
					row.agent?.isBusy !== true
				);
			})
			.sort((left, right) => left.lastUsedAt - right.lastUsedAt);
		const removed: string[] = [];
		let count = rows.length;
		for (const row of idle) {
			if (count <= options.maxSessions) {
				break;
			}
			this.release(row.sessionId);
			removed.push(row.sessionId);
			count -= 1;
		}
		return removed;
	}

	/** 已装载的会话数与其中正在跑的数量，诊断与日志用。 */
	stats(): { loaded: number; busy: number } {
		let busy = 0;
		for (const row of this.table.values()) {
			if (row.agent?.isBusy === true) {
				busy += 1;
			}
		}
		return { loaded: this.table.size, busy };
	}

	/**
	 * 会话文件此刻的活动状态，没有装载的会话是 idle。
	 *
	 * 清单与重连对齐都读它，因此不必让客户端另算一遍。
	 */
	activityOf(file: string): SessionActivity {
		const sessionId = this.sessionIdByFile(file);
		const row = sessionId === undefined ? undefined : this.table.get(sessionId);
		return row === undefined ? "idle" : this.status.activityOf(row);
	}

	/**
	 * 会话文件此刻的完整状态，没装载的会话给一份空闲态。
	 *
	 * 清单与重连对齐都读它：没装载的会话没有收尾、没有人等输入，也就没有未读可言。
	 */
	statusOf(file: string): SessionStatus {
		const sessionId = this.sessionIdByFile(file);
		const row = sessionId === undefined ? undefined : this.table.get(sessionId);
		return row === undefined ? IDLE_STATUS : this.status.statusOf(row);
	}

	/**
	 * 记下某个会话的已读水位。
	 *
	 * 没装载的会话没有状态可推，直接忽略：端只会在打开会话之后上报，那时行一定在。
	 */
	markSeen(file: string): void {
		const sessionId = this.sessionIdByFile(file);
		const row = sessionId === undefined ? undefined : this.table.get(sessionId);
		if (row === undefined) {
			return;
		}
		row.seenAt = Math.max(Date.now(), row.turnOutcome?.at ?? 0);
		// 写穿到会话记录：重启之后不该把已经看过的收尾重新算成未读
		this.recordBridge.markSeen(row);
		this.status.note(row);
	}

	/**
	 * 这条会话此刻是不是还在跑。
	 *
	 * 只回答「能不能现在收起或归档」：运行中、有排队输入与等扩展交互都算。未读水位与端侧焦点
	 * 不在这里——它们不阻止任何命令。
	 */
	holdsOf(file: string): boolean {
		const sessionId = this.sessionIdByFile(file);
		const row = sessionId === undefined ? undefined : this.table.get(sessionId);
		if (row === undefined) {
			return false;
		}
		if (this.status.activityOf(row) !== "idle") {
			return true;
		}
		return (row.agent?.pendingPromptCount ?? 0) > 0;
	}

	/** 还在跑的会话文件。退出应用前用来判断会话会不会被连带终止。 */
	busyFiles(): string[] {
		const files: string[] = [];
		for (const row of this.table.values()) {
			if (row.agent?.isBusy === true && row.file !== undefined) {
				files.push(row.file);
			}
		}
		return files;
	}

	/** 通道当前序号,通道不存在时为 0。 */
	lastSeq(channel: Channel): number {
		const parsed = parseChannel(channel);
		if (!parsed) {
			return 0;
		}
		const row = this.table.get(parsed.id);
		return row === undefined ? 0 : lastSeqOf(row, channel);
	}

	/**
	 * 分页读取历史,从 cursor 指向的条目往更早取。
	 *
	 * 点对点返回,不广播,也不改变主机侧保留的状态。读的时候顺带续期:只翻历史不订阅的端
	 * 不该在翻页途中被回收。
	 */
	async entries(
		sessionId: string,
		cursor: string | undefined,
		limit: number | undefined,
		direction: "older" | "newer" = "older",
	): Promise<{ entries: ReturnType<A["entryPage"]>["entries"]; nextCursor: string | undefined }> {
		const row = await this.requireReady(sessionId);
		this.touch(row);
		const agent = row.agent;
		if (!agent) {
			throw new SessionNotFoundError(sessionId);
		}
		const size = Math.min(Math.max(limit ?? this.pageSize.default, 1), this.pageSize.max);
		try {
			return agent.entryPage(cursor, size, direction);
		} catch {
			throw new SessionEntryNotFoundError(cursor ?? "");
		}
	}

	/** 按锚点拉取双向历史窗口，供大纲跨段跳转使用。 */
	async entriesWindow(
		sessionId: string,
		anchorEntryId: string,
		before: number | undefined,
		after: number | undefined,
	): Promise<{
		entries: ReturnType<A["entryPage"]>["entries"];
		olderCursor: string | undefined;
		newerCursor: string | undefined;
	}> {
		const row = await this.requireReady(sessionId);
		this.touch(row);
		const agent = row.agent;
		if (!agent) {
			throw new SessionNotFoundError(sessionId);
		}
		const beforeCount = Math.min(Math.max(before ?? this.pageSize.default, 0), this.pageSize.max);
		const afterCount = Math.min(Math.max(after ?? this.pageSize.default, 0), this.pageSize.max);
		try {
			return agent.entryWindow(anchorEntryId, beforeCount, afterCount);
		} catch {
			throw new SessionEntryNotFoundError(anchorEntryId);
		}
	}

	/** 返回当前会话活动分支的轻量大纲索引。 */
	async sessionOutline(sessionId: string): Promise<{ turns: SessionOutlineTurn[]; total: number }> {
		const row = await this.requireReady(sessionId);
		this.touch(row);
		const agent = row.agent;
		if (!agent) {
			throw new SessionNotFoundError(sessionId);
		}
		const turns = agent.sessionOutline();
		return { turns, total: turns.length };
	}

	/**
	 * 取 afterEntryId 之后到叶子的条目，端点在本轮结束后用它把实时消息提升为历史消息。
	 *
	 * 与 entries 一样顺带续期：刚收尾过的会话仍算在用。
	 */
	async entriesAfter(
		sessionId: string,
		afterEntryId: string | null,
	): Promise<{ entries: ReturnType<A["entriesAfter"]>["entries"]; leafId: string | null }> {
		const row = await this.requireReady(sessionId);
		this.touch(row);
		const agent = row.agent;
		if (!agent) {
			throw new SessionNotFoundError(sessionId);
		}
		// 边界不在活动分支上时 agent 抛普通错误，这里换成端点认识的分类
		try {
			const result = agent.entriesAfter(afterEntryId);
			debugLog("commit", "Returning entries after the boundary", {
				sessionId,
				afterEntryId,
				leafId: result.leafId,
				count: result.entries.length,
				kinds: result.entries.map((entry) => `${entry.kind}:${entry.id}`),
			});
			return result;
		} catch (error) {
			errorLog("commit", "entriesAfter failed", {
				sessionId,
				afterEntryId,
				error: String(error),
			});
			throw new SessionBoundaryNotFoundError(afterEntryId ?? "");
		}
	}

	/**
	 * 订阅通道。
	 *
	 * since 缺省时只订阅后续动作,历史由端点自己读快照与条目;给出 since 时先补发
	 * 缓冲内的动作,缺口用 resync 标记。补发在返回前同步完成,不会与实时动作交错。
	 */
	async subscribe(channel: Channel, since: number | undefined, sink: ActionSink): Promise<Subscription> {
		const parsed = requireSessionChannel(channel);
		const row = await this.requireReady(parsed.id);
		const { seq, resync } = subscribeChannel(row, channel, since, sink, this.replayLimit);
		row.holders.add(sink.id);
		row.lastUsedAt = Date.now();
		this.syncIdlePhase(row);
		return {
			seq,
			resync,
			session: parsed.kind === "session" && row.agent !== undefined ? this.snapshotRow(row) : undefined,
		};
	}

	/** 取消订阅。sink 不存在时无副作用。 */
	unsubscribe(channel: Channel, sink: ActionSink): void {
		const parsed = parseChannel(channel);
		if (!parsed) {
			return;
		}
		const row = this.table.get(parsed.id);
		if (row === undefined || row.channels.get(channel) === undefined) {
			return;
		}
		unsubscribeChannel(row, channel, sink);
		if (!this.isWatching(row, sink.id)) {
			row.holders.delete(sink.id);
		}
		this.syncIdlePhase(row);
	}

	/**
	 * 释放会话:停止记录、销毁 agent。
	 *
	 * 还有动作在途时先挂起,最后一个持有归还后再释放,避免把正在启动的一轮连带销毁。
	 */
	release(sessionId: string): void {
		const row = this.table.get(sessionId);
		if (!row) {
			return;
		}
		if (row.holds > 0) {
			row.pendingRelease = true;
			row.agent?.cancelUi();
			return;
		}
		this.drop(row);
	}

	/**
	 * 只释放无文件的内存会话，避免 `releaseSession` RPC 误卸载持久化主会话。
	 * 会话已不在登记表时按幂等成功返回 `true`；存在且带文件路径时返回 `false`。
	 */
	releaseInMemory(sessionId: string): boolean {
		const row = this.table.get(sessionId);
		if (!row) {
			return true;
		}
		if (row.file !== undefined) {
			return false;
		}
		this.release(sessionId);
		return true;
	}

	/** 释放全部会话,可重复调用。持有不阻止清空,进程退出时要能立刻走完。 */
	dispose(): void {
		this.contextSync.dispose();
		for (const slot of this.openingSide.values()) {
			slot.cancelled = true;
		}
		this.openingSide.clear();
		this.sideByParent.clear();
		for (const row of [...this.table.values()]) {
			row.pendingRelease = false;
			this.drop(row);
		}
	}

	private drop(row: SessionState<A>): void {
		// 释放之后这一行就没了，别的端不会再有事件告诉它这个会话已经停下
		if (row.lastStatus.activity !== "idle" && row.file !== undefined) {
			row.lastStatus = IDLE_STATUS;
			this.onStatusChanged?.(row.file, IDLE_STATUS);
		}
		this.contextSync.forget(row.sessionId);
		this.table.delete(row.sessionId);
		if (row.inheritFrom !== undefined) {
			const parentId = row.inheritFrom.sessionId;
			if (this.sideByParent.get(parentId) === row.sessionId) {
				this.sideByParent.delete(parentId);
				this.notifyParentSideChanged(parentId, undefined);
			}
		}
		this.clearCloseTimer(row);
		row.unsubscribe?.();
		row.unsubscribe = undefined;
		row.holders.clear();
		for (const channel of row.channels.values()) {
			channel.sinks.clear();
		}
		row.agent?.dispose();
	}

	private releaseSideForParent(parentSessionId: string, cancelInFlight: boolean): void {
		if (cancelInFlight) {
			const inFlight = this.openingSide.get(parentSessionId);
			if (inFlight !== undefined) {
				inFlight.cancelled = true;
				this.openingSide.delete(parentSessionId);
			}
		}
		const sideId = this.sideByParent.get(parentSessionId);
		if (sideId !== undefined) {
			this.releaseInMemory(sideId);
		}
	}

	private notifyParentSideChanged(parentSessionId: string, sideSessionId: string | undefined): void {
		const parentRow = this.table.get(parentSessionId);
		if (parentRow === undefined) {
			return;
		}
		this.publish(parentRow, makeChannel("session", parentSessionId), {
			type: "session/sideSessionChanged",
			sideSessionId,
		});
	}

	/** 登记持有,期间这个会话不会被空闲回收。 */
	hold(sessionId: string): SessionLease {
		return this.holdRow(this.requireRow(sessionId));
	}

	private holdRow(row: SessionState<A>): SessionLease {
		row.holds += 1;
		this.clearCloseTimer(row);
		let released = false;
		return {
			release: () => {
				if (released) {
					return;
				}
				released = true;
				row.holds -= 1;
				if (row.holds > 0) {
					return;
				}
				if (row.pendingRelease) {
					this.release(row.sessionId);
					return;
				}
				this.syncIdlePhase(row);
			},
		};
	}

	/**
	 * 持有会话并按会话串行执行一段动作。
	 *
	 * 持有在调用时同步登记,从登记到归还之间这个会话不会被回收;串行队列保证同一会话的
	 * 动作依次执行,后到的动作看到前一个动作完成后的状态。
	 *
	 * 会话还没就绪时等它建好,期间持有有效;会话不存在或已被释放时报错,由调用方转成回执。
	 */
	async withSession(sessionId: string, work: (agent: A) => Promise<void>): Promise<void> {
		const row = this.requireRow(sessionId);
		this.recordBridge.assertWritable(row.file);
		const lease = this.holdRow(row);
		const previous = row.tail;
		let finish!: () => void;
		row.tail = new Promise<void>((resolve) => {
			finish = resolve;
		});
		try {
			await previous;
			await work(await this.readyAgent(row));
		} finally {
			finish();
			lease.release();
		}
	}

	/**
	 * 领一张排队回合的票。
	 *
	 * 票在入队之前领：出队时用 `cancelled()` 判断这期间有没有来过取消。会话行不存在时
	 * 直接抛出，调用方按未知会话处理。
	 */
	turnTicket(sessionId: string): TurnTicket {
		const row = this.requireRow(sessionId);
		const epoch = row.cancelEpoch;
		return { cancelled: () => row.cancelEpoch !== epoch };
	}

	/** 记一次取消：排队中的回合出队时会看到水位变了，放弃启动。 */
	cancelPendingTurns(sessionId: string): void {
		this.requireRow(sessionId).cancelEpoch += 1;
	}

	/** 等会话建好并取运行态。 */
	private async readyAgent(row: SessionState<A>): Promise<A> {
		if (row.opening !== undefined) {
			await row.opening;
		}
		if (!row.agent) {
			throw new SessionNotFoundError(row.sessionId);
		}
		await row.agent.initialize();
		return row.agent;
	}

	/** 建立会话并填进行里。字段先就位再让 promise 兑现,等待者醒来即可用。 */
	private async buildOpen(row: SessionState<A>, cwd: string | undefined, automation: boolean): Promise<void> {
		const startEpoch = this.contextSync.currentEpoch();
		const agent = await this.factory.open({
			deferInitialization: true,
			sessionFile: row.file as string,
			...(cwd === undefined ? {} : { cwd }),
			...(automation ? { automation: true } : {}),
		});
		row.agent = agent;
		row.phase = "open";
		row.unsubscribe = agent.subscribe((event) => this.onAgentEvent(row, event));
		// 打开已有会话只补路径与目录，不推进最后活动时刻，避免查看旧会话影响侧栏排序
		this.recordBridge.noteIdentity(row, {
			...(row.file === undefined ? {} : { path: row.file }),
			cwd: agent.snapshot().cwd,
		});
		this.claimOwner(row, row.ownership);
		this.startInitialization(row);
		this.status.note(row);
		this.syncIdlePhase(row);
		this.contextSync.track(row, startEpoch);
	}

	/** 会话先登记再初始化，session_start 等待交互期间订阅与应答均可访问。 */
	private startInitialization(row: SessionState<A>): void {
		row.initializing = true;
		void row.agent
			?.initialize()
			.catch((error: unknown) => {
				errorLog("sessions", "Session initialization failed", {
					sessionId: row.sessionId,
					file: row.file,
					error,
				});
				if (this.table.get(row.sessionId) !== row) return;
				this.publish(row, row.projector.chatChannelFor(), {
					type: "chat/notice",
					level: "error",
					message: error instanceof Error ? error.message : String(error),
				});
				this.syncIdlePhase(row);
			})
			.finally(() => {
				row.initializing = false;
				if (this.table.get(row.sessionId) === row) {
					this.status.note(row);
				}
			});
	}

	/** 把 pi 事件转成动作推给订阅者,并按事件重新判断寿命。 */
	private onAgentEvent(row: SessionState<A>, event: Parameters<Parameters<A["subscribe"]>[0]>[0]): void {
		if (event.type === "initialized" && row.agent?.file !== undefined) {
			const normalized = normalizeFile(row.agent.file);
			if (row.file !== normalized) {
				row.file = normalized;
				this.claimOwner(row, row.ownership);
				this.noteSessions(row.file, "changed");
				// 新建的会话在 attach 时还没有文件路径，拿到真路径的那一刻才补进记录
				this.recordBridge.noteIdentity(row, {
					path: normalized,
					cwd: row.agent.snapshot().cwd,
					lastActivityAt: Date.now(),
				});
			}
		}
		for (const projected of row.projector.project(event)) {
			this.publish(row, projected.channel, projected.action);
			// 改名与一轮结束都会改会话摘要里的字段，推一份新的给所有端
			if (projected.action.type === "session/titleChanged" || projected.action.type === "chat/turnFinished") {
				this.noteSessions(row.file, "changed");
			}
		}
		this.recordBridge.noteEventOf(row, event);
		if (event.type === "message_end" && event.message.role === "user" && row.file !== undefined) {
			const text = userTextOf(event.message);
			if (text.length > 0) {
				this.onUserMessage?.(row.file, text);
			}
		}
		// 单步结束、实时用量更新、初始化就绪、换模型、整轮结束与压缩/重载结束都会改动上下文占用
		if (event.type === "turnFinished") {
			// 中止的一轮不留收尾：用户自己按的停止不该变成一条未读提示
			row.turnOutcome =
				event.aborted === true
					? undefined
					: {
							at: Date.now(),
							outcome: event.failure === undefined ? "completed" : "failed",
							message: event.failure,
						};
			this.publishUsage(row);
		}
		if (
			event.type === "turn_end" ||
			event.type === "usage" ||
			event.type === "model" ||
			(event.type === "initialized" && event.initialization.kind === "ready")
		) {
			this.publishUsage(row);
		}
		if (event.type === "phase") {
			const wasCompacting = row.wasCompacting;
			row.wasCompacting = event.maintenance?.kind === "compaction";
			if (wasCompacting && !row.wasCompacting) {
				this.publishUsage(row);
			}
		}
		if (event.type === "reloaded") {
			this.publishUsage(row);
		}
		this.status.note(row);
		this.syncIdlePhase(row);
		this.contextSync.maybeReload(row);
	}

	private publishUsage(row: SessionState<A>): void {
		this.publish(row, row.projector.sessionChannelFor(), {
			type: "session/usageChanged",
			usage: row.agent?.contextUsage(),
			stats: row.agent?.stats(),
		});
	}

	private syncIdlePhase(row: SessionState<A>): void {
		if (row.phase === "opening") {
			return;
		}
		const isBusy = row.agent?.isBusy ?? true;
		if (row.holders.size === 0 && row.holds === 0 && !isBusy) {
			// 持有归还后定时器可能已被清掉,这里重新排上
			row.phase = "draining";
			this.scheduleClose(row);
			return;
		}
		if (row.phase === "draining") {
			row.phase = "open";
			this.clearCloseTimer(row);
		}
	}

	/** 读一次会话内容即续期,避免只翻历史不订阅的端在途中被回收。 */
	private touch(row: SessionState<A>): void {
		row.lastUsedAt = Date.now();
		if (row.phase === "draining") {
			this.clearCloseTimer(row);
			this.scheduleClose(row);
		}
	}

	private scheduleClose(row: SessionState<A>): void {
		if (row.closeTimer !== undefined) {
			return;
		}
		row.closeTimer = setTimeout(() => {
			row.closeTimer = undefined;
			if (row.holders.size === 0 && row.holds === 0 && row.agent?.isBusy !== true) {
				this.release(row.sessionId);
				return;
			}
			this.syncIdlePhase(row);
		}, this.idleCloseMs);
		row.closeTimer.unref?.();
	}

	private clearCloseTimer(row: SessionState<A>): void {
		if (row.closeTimer === undefined) {
			return;
		}
		clearTimeout(row.closeTimer);
		row.closeTimer = undefined;
	}

	/** 该持有者是否还订着这一行的其它通道。 */
	private isWatching(row: SessionState<A>, holderId: string): boolean {
		for (const channel of row.channels.values()) {
			for (const sink of channel.sinks) {
				if (sink.id === holderId) {
					return true;
				}
			}
		}
		return false;
	}

	/** 向通道推一条动作。通道层的事交给 `channels.ts`，这里只决定推到哪条通道。 */
	private publish(row: SessionState<A>, channel: Channel, action: Action): void {
		publishAction(row, channel, action, this.replayLimit);
	}

	private requireRow(sessionId: string): SessionState<A> {
		const row = this.table.get(sessionId);
		if (!row) {
			throw new SessionNotFoundError(sessionId);
		}
		return row;
	}

	/** 取已就绪的行。正在建立的等它建好。 */
	private async requireReady(sessionId: string): Promise<SessionState<A>> {
		const row = this.requireRow(sessionId);
		if (row.opening !== undefined) {
			await row.opening;
		}
		if (!row.agent) {
			throw new SessionNotFoundError(sessionId);
		}
		return row;
	}

	/** 列出此刻已就绪的在线会话 Agent，供模型目录热更新后同步已打开会话。 */
	openAgents(): readonly A[] {
		const agents: A[] = [];
		for (const row of this.table.values()) {
			if (row.phase === "open" && row.agent !== undefined) {
				agents.push(row.agent);
			}
		}
		return agents;
	}

	/** 列出此刻正在占用或运行且工作目录等于目标路径的会话文件，用于删除 worktree 前硬拦截。 */
	holdsInCwd(cwd: string): string[] {
		const files: string[] = [];
		for (const row of this.table.values()) {
			const snap = row.agent?.snapshot();
			if (snap?.cwd !== cwd || row.file === undefined) {
				continue;
			}
			if (this.status.activityOf(row) !== "idle" || (row.agent?.pendingPromptCount ?? 0) > 0) {
				files.push(row.file);
			}
		}
		return files;
	}

	private snapshotRow(row: SessionState<A>): SessionSnapshot {
		if (!row.agent) {
			throw new SessionNotFoundError(row.sessionId);
		}
		const snap = row.agent.snapshot();
		// 继承段不来自 agent 本身：它由派生方写在行上（见 attachInherited）
		const withInherit = row.inheritFrom === undefined ? snap : { ...snap, inheritFrom: row.inheritFrom };
		const rawSideId = this.sideByParent.get(row.sessionId);
		const sideSessionId = rawSideId !== undefined && this.table.has(rawSideId) ? rawSideId : undefined;
		const withSide = sideSessionId === undefined ? withInherit : { ...withInherit, sideSessionId };
		if (snap.cwd.length > 0 && !existsSync(snap.cwd)) {
			return { ...withSide, cwdExists: false };
		}
		return withSide;
	}
}
