/**
 * 会话记录的形状、列名映射与建表语句。
 *
 * 这里只有数据词汇，没有任何连接与事务：库的读写与生命周期在 `session-store.ts`，两侧共用
 * 这张表的定义。单独成文件是因为除了持久化，层级判定、超期扫描、归档与补行都要读这个形状，
 * 它们不该为了拿一个类型去依赖一个打开的数据库。
 *
 * 一个会话一行，同一行里装两组字段，产生者与写入规则都不同：
 *
 * - **事件组**（`path` `cwd` `created` `name` `first_message` `last_activity_at`
 *   `parent_session_path` `size` `mtime_ms`）随事件写，丢了能靠一次迁移扫重建；
 * - **用户组**（`pinned_at` `settled_override` `settled_at` `archived_at` `seen_at`）
 *   随命令写，丢一行就是数据丢失。
 *
 * 层级（活跃 / 已收起 / 已归档）不落成列，由意图现算：有归档时刻即归档、有收起标记即收起，
 * 否则活跃，见 `docs/session-lifecycle.md` §5。这条边界决定了这里只有「记下事实」与
 * 「记下意图」两种写，没有「改状态」这种写。
 */
import { resolve } from "node:path";
import type { ProjectRecord, SessionSummary, WorktreeRecord } from "@facet/protocol";

export const SCHEMA_VERSION = 5;

/** 等别的连接放锁的上限，毫秒。 */
export const BUSY_TIMEOUT_MS = 2000;

/** 自动化归属命名空间前缀。 */
export const AUTOMATION_OWNER_PREFIX = "automation:";
/** 宿主插件归属命名空间前缀。 */
export const PLUGIN_OWNER_PREFIX = "plugin:";

/** 会话归属与侧栏可见性策略（与运行期工具隔离 `automation` 解耦）。 */
export interface SessionOwnership {
	/** 归属命名空间标识，如 `automation:<id>` 或 `plugin:<pluginId>[:<scope>]` */
	owner: string;
	/** 是否对侧栏收件箱、清单推送与自动命名隐藏 */
	hidden: boolean;
}

/** 构造自动化任务的归属标识。 */
export function automationOwnerOf(automationId: string): string {
	return `${AUTOMATION_OWNER_PREFIX}${automationId}`;
}

/** 构造宿主插件（及可选子 scope，如单个机器人）的归属标识。 */
export function pluginOwnerOf(pluginId: string, scope?: string): string {
	return scope !== undefined && scope.length > 0
		? `${PLUGIN_OWNER_PREFIX}${pluginId}:${scope}`
		: `${PLUGIN_OWNER_PREFIX}${pluginId}`;
}

/** 判断会话归属是否属于指定宿主插件（含 `:<scope>` 子归属）。 */
export function isPluginOwnerOf(owner: string | undefined, pluginId: string): boolean {
	if (owner === undefined) {
		return false;
	}
	const base = `${PLUGIN_OWNER_PREFIX}${pluginId}`;
	return owner === base || owner.startsWith(`${base}:`);
}

/** 若归属标识属于自动化命名空间，解析出任务标识；否则返回 undefined。 */
export function parseAutomationOwner(owner: string | undefined): string | undefined {
	if (owner === undefined || !owner.startsWith(AUTOMATION_OWNER_PREFIX)) {
		return undefined;
	}
	const id = owner.slice(AUTOMATION_OWNER_PREFIX.length);
	return id.length > 0 ? id : undefined;
}

/** 建表语句。列名用 snake_case，协议与 RPC 上是 camelCase，映射只写在本文件。 */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS session (
  id                  TEXT PRIMARY KEY,
  path                TEXT NOT NULL DEFAULT '',
  cwd                 TEXT NOT NULL DEFAULT '',
  project_path        TEXT,
  created             INTEGER NOT NULL DEFAULT 0,
  name                TEXT,
  first_message       TEXT NOT NULL DEFAULT '',
  last_activity_at    INTEGER,
  parent_session_path TEXT,
  size                INTEGER,
  mtime_ms            INTEGER,
  pinned_at           INTEGER,
  settled_override    TEXT,
  settled_at          INTEGER,
  archived_at         INTEGER,
  seen_at             INTEGER NOT NULL DEFAULT 0,
  automation_id       TEXT,                     -- 旧列保留兼容：与 owner='automation:<id>' 同步写
  owner               TEXT,                     -- 通用归属命名空间（如 automation:<id> / plugin:<id>[:<scope>]）
  hidden              INTEGER NOT NULL DEFAULT 0 -- 是否对侧栏收件箱与清单推送隐藏（0=可见，1=隐藏）
);
CREATE INDEX IF NOT EXISTS session_activity ON session(last_activity_at DESC);
CREATE INDEX IF NOT EXISTS session_archived ON session(archived_at) WHERE archived_at IS NOT NULL;
-- 路径是外部写者的入口：装载、归档拦截、清单与补行都按它查，缺了索引就是每条写路径一次全表扫
CREATE INDEX IF NOT EXISTS session_path ON session(path);
CREATE INDEX IF NOT EXISTS session_owner ON session(owner) WHERE owner IS NOT NULL;

CREATE TABLE IF NOT EXISTS project (
  path         TEXT PRIMARY KEY,
  name         TEXT,
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS project_last_used ON project(last_used_at DESC);

CREATE TABLE IF NOT EXISTS worktree (
  id             TEXT PRIMARY KEY,
  project_path   TEXT NOT NULL,
  path           TEXT NOT NULL,
  branch         TEXT NOT NULL,
  created_branch TEXT,
  base_ref       TEXT NOT NULL,
  base_commit    TEXT NOT NULL,
  managed        INTEGER NOT NULL DEFAULT 1,
  created_at     INTEGER NOT NULL,
  last_used_at   INTEGER NOT NULL,
  removed_at     INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS worktree_active_path ON worktree(path) WHERE removed_at IS NULL;
CREATE INDEX IF NOT EXISTS worktree_project ON worktree(project_path, last_used_at DESC);
`;

/** 自动化任务对会话的归属记录。 */
export interface AutomationSessionOwner {
	/** 会话文件绝对路径或 ACP 定位符，与 `session.path` 同口径 */
	path: string;
	/** 拥有它的自动化任务标识 */
	automationId: string;
}

export interface SessionRecord {
	/** 会话标识；改名只改文件内容，id 与文件名不变 */
	id: string;
	/** 会话文件绝对路径；行还没有对应文件时为空串 */
	path: string;
	/** 工作目录 */
	cwd: string;
	/** 归属的主项目路径（worktree 会话指向其所属主项目，独立于 event 组保留） */
	projectPath: string | undefined;
	/** 创建时刻，Unix 毫秒 */
	created: number;
	/** 展示名；没有自定义名时为空 */
	name: string | undefined;
	/** 首条 user 消息的展示文本 */
	firstMessage: string;
	/** 最后一条内容的时间戳；取不到时为空 */
	lastActivityAt: number | undefined;
	/** 分叉来源，根会话为空 */
	parentSessionPath: string | undefined;
	/** 校正令牌：上次由本机确认过的文件字节数 */
	size: number | undefined;
	/** 校正令牌：同上，文件写入时间 */
	mtimeMs: number | undefined;
	/** 置顶时刻，Unix 毫秒 */
	pinnedAt: number | undefined;
	/** 手动收起的标记；空表示用户没表过态 */
	settledOverride: "settled" | undefined;
	/** 手动收起的时刻 */
	settledAt: number | undefined;
	/** 归档时刻 */
	archivedAt: number | undefined;
	/** 已读水位，Unix 毫秒；零表示从未标记 */
	seenAt: number;
	/** 拥有这个会话的自动化任务标识；非空时只在任务运行历史里出现，不进侧栏清单与推送 */
	automationId: string | undefined;
	/** 通用归属命名空间（如 `automation:<id>` / `plugin:<id>[:<scope>]`）；普通会话为空 */
	owner: string | undefined;
	/** 是否对侧栏收件箱、清单推送与自动命名隐藏 */
	hidden: boolean;
}

/**
 * 事件组的一次更新。
 *
 * 只有给出的字段会被写。`name: undefined` 表示「清空名字」而不是「不写名字」——用键是否
 * 存在区分两者，展开合并不丢显式的 undefined，所以所有判断一律走 `in`。
 */
export interface SessionEventPatch {
	id: string;
	path?: string;
	cwd?: string;
	created?: number;
	name?: string | undefined;
	/** 首条 user 消息：只在行里还空着时写入，之后不再覆盖 */
	firstMessage?: string;
	lastActivityAt?: number;
	parentSessionPath?: string | undefined;
	size?: number;
	mtimeMs?: number;
}

/**
 * 用户意图的一次更新。
 *
 * 与事件组分开写：这些字段只由命令产生，任何一次校正（外部 CLI 改过文件、补行、对账）都
 * 没有资格碰它们。字段给 `undefined` 表示清空。
 */
export interface SessionIntentPatch {
	id: string;
	pinnedAt?: number | undefined;
	settledOverride?: "settled" | undefined;
	settledAt?: number | undefined;
	archivedAt?: number | undefined;
}

/** 用户意图的列名映射。 */
export const INTENT_COLUMNS: ReadonlyArray<readonly [Exclude<keyof SessionIntentPatch, "id">, string]> = [
	["pinnedAt", "pinned_at"],
	["settledOverride", "settled_override"],
	["settledAt", "settled_at"],
	["archivedAt", "archived_at"],
];

/** 事件组的列名映射，写库与合并只从这里取。 */
export const EVENT_COLUMNS: ReadonlyArray<readonly [keyof SessionEventPatch, string]> = [
	["path", "path"],
	["cwd", "cwd"],
	["created", "created"],
	["name", "name"],
	["firstMessage", "first_message"],
	["lastActivityAt", "last_activity_at"],
	["parentSessionPath", "parent_session_path"],
	["size", "size"],
	["mtimeMs", "mtime_ms"],
];

/**
 * 写会话记录的口子。
 *
 * 会话登记（`session-hub`）只需要这一件事：事件发生了就记一笔，什么时候落盘、怎么合并由
 * 实现决定。分成一个窄接口是为了让登记表不必知道 SQL 长什么样。
 */
export interface SessionRecordSink {
	/** 记一次事件；同一会话的多次更新合并成一次写 */
	noteEvent(patch: SessionEventPatch): void;
	/** 会话被删掉时整行移除；列表读这张表，留着会一直出现在侧栏里 */
	remove(id: string): void;
	/** 把会话登记到通用归属命名空间并记录侧栏可见性 */
	claimSessionOwner(recordId: string, path: string, ownership: SessionOwnership): void;
	/** 把会话登记到自动化任务名下；`recordId` 是会话行主键，`path` 是会话文件或定位符 */
	claimAutomationSession(recordId: string, path: string, automationId: string): void;
	/**
	 * 新消息复活：用户往收起区的会话发消息，它该回到活跃区。
	 *
	 * 只清手动收起的覆盖项并记下解除时刻，不碰归档——归档是冻结，得显式解档。
	 */
	revive(id: string): void;
}

/** 合并写的时间片，毫秒。流式输出期间每帧一次事务没有意义。 */
export const COALESCE_MS = 200;

/** 事件组字段：只由事件产生、丢了能重建的那一半。 */
export interface SessionEventFields {
	id: string;
	path: string;
	cwd: string;
	created: number;
	name: string | undefined;
	firstMessage: string;
	lastActivityAt: number | undefined;
	parentSessionPath: string | undefined;
	size: number | undefined;
	mtimeMs: number | undefined;
}

/**
 * 已读水位的读写口。
 *
 * 会话登记（`session-hub`）只需要这两件事，不必知道库长什么样；标记已读时写穿到这里，
 * 新建行时按记录回填。
 */
export interface SeenWatermarkStore {
	/** 读一条已读水位；没有记录时为空 */
	read(recordId: string): number | undefined;
	/**
	 * 记下一条已读水位。
	 *
	 * 键是记录行的 `id`：Pi 会话是会话标识，ACP 会话是 `acp://…` 定位符。两种会话的行主键
	 * 不是一回事，调用方统一用 `SessionHub.recordIdOf` 取，别各算一套。
	 */
	write(recordId: string, seenAt: number): void;
}

/** 打开参数。 */
export interface SessionStoreOptions {
	/** 库文件路径，通常是 `{agentDir}/session.db` */
	file: string;
	/** 无项目会话的临时工作目录，v1 → v2 迁移项目表时据此排除 */
	scratchDir?: string;
}

/** 一行原始查询结果，SQL 列名原样。 */
export type Row = Record<string, unknown>;

/** SQL 的 NULL 与数字都转成 `number | undefined`。 */
export function numberOrUndefined(value: unknown): number | undefined {
	return typeof value === "number" ? value : undefined;
}

/** SQL 的 NULL 与字符串都转成 `string | undefined`。 */
export function stringOrUndefined(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

/** 三态覆盖项，只有这两个取值算数。 */
export function overrideOf(value: unknown): "settled" | undefined {
	return value === "settled" ? value : undefined;
}

/** 把一行查询结果还原成记录。 */
export function toRecord(row: Row): SessionRecord {
	const legacyAutomationId = stringOrUndefined(row.automation_id);
	const rawOwner = stringOrUndefined(row.owner);
	const owner =
		rawOwner ?? (legacyAutomationId === undefined ? undefined : automationOwnerOf(legacyAutomationId));
	const automationId = legacyAutomationId ?? parseAutomationOwner(owner);
	const hidden = numberOrUndefined(row.hidden) === 1 || legacyAutomationId !== undefined;
	return {
		id: String(row.id),
		path: String(row.path ?? ""),
		cwd: String(row.cwd ?? ""),
		projectPath: stringOrUndefined(row.project_path),
		created: numberOrUndefined(row.created) ?? 0,
		name: stringOrUndefined(row.name),
		firstMessage: String(row.first_message ?? ""),
		lastActivityAt: numberOrUndefined(row.last_activity_at),
		parentSessionPath: stringOrUndefined(row.parent_session_path),
		size: numberOrUndefined(row.size),
		mtimeMs: numberOrUndefined(row.mtime_ms),
		pinnedAt: numberOrUndefined(row.pinned_at),
		settledOverride: overrideOf(row.settled_override),
		settledAt: numberOrUndefined(row.settled_at),
		archivedAt: numberOrUndefined(row.archived_at),
		seenAt: numberOrUndefined(row.seen_at) ?? 0,
		automationId,
		owner,
		hidden,
	};
}

/**
 * 记录转成清单里的摘要。
 *
 * 摘要里的 `modified` 取最后活动时刻；还没跑过一轮的会话（刚建、只有头部）退回创建时间，
 * 否则排序会把它排到最后。
 */
export function toSessionSummary(record: SessionRecord): SessionSummary {
	return {
		id: record.id,
		path: record.path,
		cwd: record.cwd,
		...(record.projectPath === undefined ? {} : { projectPath: record.projectPath }),
		name: record.name,
		parentSessionPath: record.parentSessionPath,
		created: record.created,
		modified: record.lastActivityAt ?? record.created,
		firstMessage: record.firstMessage,
	};
}

/** 一条记录有没有用户意图。全空的行在对账时可以整行删掉。 */
export function hasUserIntent(record: SessionRecord): boolean {
	return (
		record.pinnedAt !== undefined ||
		record.settledOverride !== undefined ||
		record.settledAt !== undefined ||
		record.archivedAt !== undefined ||
		record.seenAt > 0
	);
}

/** 归一化项目展示名；空白串收成 `undefined`（界面退回目录末段）。 */
export function normalizeProjectName(name: string | undefined): string | undefined {
	if (name === undefined) {
		return undefined;
	}
	const trimmed = name.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

/** 把一行项目查询结果还原成协议类型。 */
export function toProjectRecord(row: Row): ProjectRecord {
	return {
		path: String(row.path ?? ""),
		name: normalizeProjectName(stringOrUndefined(row.name)),
		createdAt: numberOrUndefined(row.created_at) ?? 0,
		lastUsedAt: numberOrUndefined(row.last_used_at) ?? 0,
	};
}

/** 把一行 worktree 查询结果还原成协议类型。 */
export function toWorktreeRecord(row: Row): WorktreeRecord {
	const createdBranch = stringOrUndefined(row.created_branch);
	return {
		id: String(row.id ?? ""),
		projectPath: String(row.project_path ?? ""),
		path: String(row.path ?? ""),
		branch: String(row.branch ?? "(detached)"),
		...(createdBranch === undefined ? {} : { createdBranch }),
		baseRef: String(row.base_ref ?? ""),
		baseCommit: String(row.base_commit ?? ""),
		managed: Number(row.managed ?? 0) !== 0,
		createdAt: numberOrUndefined(row.created_at) ?? 0,
		lastUsedAt: numberOrUndefined(row.last_used_at) ?? 0,
	};
}

/** 判断路径是否属于无项目会话的 `scratch` 目录（含配置的 `scratchDir` 与默认目录模式）。 */
export function isScratchDirectoryPath(cwd: string, scratchDir?: string): boolean {
	if (cwd.length === 0) {
		return true;
	}
	if (scratchDir !== undefined && scratchDir.length > 0) {
		const target = resolve(cwd);
		const scratch = resolve(scratchDir);
		if (target === scratch || target.startsWith(`${scratch}/`) || target.startsWith(`${scratch}\\`)) {
			return true;
		}
	}
	return /[\\/]\.facet(?:-dev)?[\\/]scratch(?:[\\/]|$)/i.test(cwd);
}
