/**
 * 跨主机 Task Inbox 的纯数据模型。
 *
 * 把多台主机各自的会话摘要、实时运行态与层级，加桌面端保留的离线快照，摊平成两份侧栏
 * 数据：活跃任务卡（`active`）与收起区单行（`settled`）。归档的会话不进侧栏。
 *
 * 层级由主机算好随清单推下来（`SessionTierInfo`），这里只做一件端侧的事：把「当前窗口
 * 打开着的那一条」留在活跃区（主机看不到焦点）。不再按时间或按未读推导档位。
 */
import type { SupportedLanguage } from "@facet/i18n";
import type { SessionStatus, SessionSummary, SessionTierInfo } from "@facet/protocol";
import { projectMonogram } from "./inbox-badges.ts";
import { deriveBucket, type SessionStatusBucket } from "./session-status.ts";
import { baseName, sessionTitle, shortTime } from "./sidebar-model.ts";

/** 联合会话键：`<endpoint>::<file>`。 */
export type SessionKey = `${string}::${string}`;

/** 构造联合会话键。 */
export function sessionKeyOf(endpoint: string, file: string): SessionKey {
	return `${endpoint}::${file}`;
}

/** 任务的关注状态（仅靠样式点与动效表达）。 */
export type TaskAttentionState = "needs_approval" | "running" | "unread" | "idle";

/** 单台主机贡献给 Inbox 的实时数据源。 */
export interface HostSessionFeed {
	/** 主机端点 */
	endpoint: string;
	/** 展示名（本机为 `This computer`） */
	hostLabel: string;
	/** 是否为本机 */
	isLocal: boolean;
	/** 当前主机是否在线就绪 */
	isOnline: boolean;
	/** 该主机的会话清单 */
	sessions: readonly SessionSummary[];
	/** 该主机各会话的实时状态 */
	statuses: ReadonlyMap<string, SessionStatus>;
	/** 该主机各会话的层级，键是会话文件路径 */
	tiers: ReadonlyMap<string, SessionTierInfo>;
	/** 置顶的会话文件，活跃区里排在其余之前 */
	pinned?: ReadonlySet<string>;
	/** 已登记项目的自定义展示名映射（按归一化目录路径检索） */
	projectNames?: ReadonlyMap<string, string>;
	/** 活跃 worktree 到主项目路径的映射（worktree 路径 -> 主项目路径） */
	worktreeProjects?: ReadonlyMap<string, string>;
}

/** 远端主机意外断线时保留在本地的未解决任务快照。 */
export interface CachedOfflineTask {
	key: SessionKey;
	endpoint: string;
	file: string;
	hostLabel: string;
	projectName: string;
	cwd: string;
	title: string;
	agentId: string;
	updatedAt: number;
}

/** Task Inbox 里的 3 行活跃任务卡片。 */
export interface SidebarTaskCard {
	key: SessionKey;
	endpoint: string;
	file: string;
	hostLabel: string;
	isLocal: boolean;
	hostOnline: boolean;
	/** 仅目录末段名（如 `facet`），无项目时为空串 */
	projectName: string;
	/** 2 字符项目缩写徽标，如 `FA` */
	projectMonogram: string;
	cwd: string;
	title: string;
	agentId: string;
	attention: TaskAttentionState;
	/** 原版会话行状态分档（用于渲染 SessionStatusMark） */
	bucket: SessionStatusBucket;
	/** 置顶标记：卡片上显示钉图标，并排在活跃区最前 */
	isPinned: boolean;
	updatedAt: number;
	timeText: string;
}

/** 收起区里的单行会话。 */
export interface SidebarSettledItem {
	key: SessionKey;
	endpoint: string;
	file: string;
	hostLabel: string;
	isLocal: boolean;
	hostOnline: boolean;
	projectName: string;
	projectMonogram: string;
	cwd: string;
	title: string;
	agentId: string;
	/** 进入收起区的时刻：手动收起取操作时刻，自动收起取保留期边界 */
	settledAt: number;
	timeText: string;
}

/** `buildInbox` 的入参。 */
export interface InboxBuildInput {
	feeds: readonly HostSessionFeed[];
	/** 离线主机保留的活跃任务快照 */
	offlineCache?: readonly CachedOfflineTask[];
	/** 占位标题 */
	untitled?: string;
	/** 语言 */
	locale?: SupportedLanguage;
	/** 当前时间，Unix 毫秒 */
	now?: number;
	/** 用于判定无项目归类：属于 scratch 目录的 cwd 视为无项目 */
	isScratchCwd?: (cwd: string) => boolean;
}

/** `buildInbox` 产出的侧栏数据。 */
export interface InboxData {
	active: readonly SidebarTaskCard[];
	settled: readonly SidebarSettledItem[];
}

/** 将底层会话状态归并成 Inbox 关注等级。 */
export function deriveAttention(status: SessionStatus | undefined): TaskAttentionState {
	if (status === undefined) {
		return "idle";
	}
	const bucket = deriveBucket(status);
	if (bucket === "needs_input" || bucket === "failed") {
		return "needs_approval";
	}
	if (bucket === "running") {
		return "running";
	}
	if (bucket === "attention") {
		return "unread";
	}
	return "idle";
}

function isEmptyIdle(summary: SessionSummary, attention: TaskAttentionState): boolean {
	if (summary.firstMessage.trim().length > 0 || (summary.name?.trim().length ?? 0) > 0) {
		return false;
	}
	return attention === "idle";
}

/** 从目录路径（或所属主项目路径）抽出项目显示名（优先自定义别名，其次末段目录名），scratch 目录返回空串。 */
function resolveProjectName(
	summary: Pick<SessionSummary, "cwd" | "projectPath">,
	isScratchCwd?: (cwd: string) => boolean,
	projectNames?: ReadonlyMap<string, string>,
	worktreeProjects?: ReadonlyMap<string, string>,
): string {
	if (summary.cwd.length === 0 || isScratchCwd?.(summary.cwd) === true) {
		return "";
	}
	const ownerPath = summary.projectPath ?? worktreeProjects?.get(summary.cwd) ?? summary.cwd;
	const custom = projectNames?.get(ownerPath) ?? projectNames?.get(summary.cwd);
	if (custom !== undefined && custom.length > 0) {
		return custom;
	}
	return baseName(ownerPath) || ownerPath;
}

/** 聚合多台主机的实时流与离线缓存，生成活跃卡片与收起区单行。 */
export function buildInbox(input: InboxBuildInput): InboxData {
	const now = input.now ?? Date.now();
	const locale = input.locale ?? "en";
	const active: SidebarTaskCard[] = [];
	const settled: SidebarSettledItem[] = [];
	const seenKeys = new Set<SessionKey>();

	for (const feed of input.feeds) {
		for (const summary of feed.sessions) {
			const status = feed.statuses.get(summary.path);
			const bucket: SessionStatusBucket =
				feed.isOnline && status !== undefined ? deriveBucket(status) : "done";
			const attention = deriveAttention(status);
			if (isEmptyIdle(summary, attention)) {
				continue;
			}
			const key = sessionKeyOf(feed.endpoint, summary.path);
			seenKeys.add(key);
			const projectName = resolveProjectName(
				summary,
				input.isScratchCwd,
				feed.projectNames,
				feed.worktreeProjects,
			);
			const monogram = projectMonogram(projectName);
			const title = sessionTitle(summary.name, summary.firstMessage, input.untitled);
			const agentId = summary.agentId ?? "pi";
			const tierInfo = feed.tiers.get(summary.path);
			const tier = tierInfo?.tier ?? "active";
			if (tier === "archived") {
				continue;
			}
			if (tier === "settled") {
				// 没有进入时刻时退回最后活动时刻：排序与相对时间都得有个时间点
				const settledAt = tierInfo?.since ?? summary.modified;
				settled.push({
					key,
					endpoint: feed.endpoint,
					file: summary.path,
					hostLabel: feed.hostLabel,
					isLocal: feed.isLocal,
					hostOnline: feed.isOnline,
					projectName,
					projectMonogram: monogram,
					cwd: summary.cwd,
					title,
					agentId,
					settledAt,
					timeText: shortTime(settledAt, now, settledAt >= now - 86_400_000 ? "today" : "earlier", locale),
				});
				continue;
			}
			active.push({
				key,
				endpoint: feed.endpoint,
				file: summary.path,
				hostLabel: feed.hostLabel,
				isLocal: feed.isLocal,
				hostOnline: feed.isOnline,
				projectName,
				projectMonogram: monogram,
				cwd: summary.cwd,
				title,
				agentId,
				attention,
				bucket,
				isPinned: feed.pinned?.has(summary.path) === true,
				updatedAt: summary.modified,
				timeText: shortTime(summary.modified, now, "today", locale),
			});
		}
	}

	// 在线列表里没出现的（例如远端短暂掉线）从离线缓存补全：缓存里只留未解决的任务
	const liveOnlineEndpoints = new Set(input.feeds.filter((f) => f.isOnline).map((f) => f.endpoint));
	for (const cached of input.offlineCache ?? []) {
		if (seenKeys.has(cached.key) || liveOnlineEndpoints.has(cached.endpoint)) {
			continue;
		}
		active.push({
			key: cached.key,
			endpoint: cached.endpoint,
			file: cached.file,
			hostLabel: cached.hostLabel,
			isLocal: false,
			hostOnline: false,
			projectName: cached.projectName,
			projectMonogram: projectMonogram(cached.projectName),
			cwd: cached.cwd,
			title: cached.title,
			agentId: cached.agentId,
			attention: "idle",
			bucket: "done",
			// 离线快照保留的是未解决的任务，不参与置顶
			isPinned: false,
			updatedAt: cached.updatedAt,
			timeText: shortTime(cached.updatedAt, now, "earlier", locale),
		});
	}

	// 置顶优先，其次运行中（含等待输入/审批）优先，最后按最近活动倒序
	active.sort((left, right) => {
		if (left.isPinned !== right.isPinned) {
			return left.isPinned ? -1 : 1;
		}
		const leftInFlight = left.bucket === "running" || left.bucket === "needs_input";
		const rightInFlight = right.bucket === "running" || right.bucket === "needs_input";
		if (leftInFlight !== rightInFlight) {
			return leftInFlight ? -1 : 1;
		}
		return right.updatedAt - left.updatedAt;
	});
	settled.sort((left, right) => right.settledAt - left.settledAt);

	return { active, settled };
}
