/**
 * 会话记录的持久化。
 *
 * 一个会话一行，落在 `{agentDir}/session.db`（SQLite，`node:sqlite` 内置，零依赖）。
 * 同一行里装两组字段，产生者与写入规则都不同：
 *
 * - **事件组**（`path` `cwd` `created` `name` `first_message` `last_activity_at`
 *   `parent_session_path` `size` `mtime_ms`）随事件写，丢了能靠一次迁移扫重建；
 * - **用户组**（`pinned_at` `settled_override` `settled_at` `archived_at` `seen_at`）
 *   随命令写，丢一行就是数据丢失。
 *
 * 层级（活跃 / 已收起 / 已归档）不落成列，由意图现算：有归档时刻即归档、有收起标记即收起，
 * 否则活跃，见 `docs/session-lifecycle.md` §5。这条边界决定了这里只有「记下事实」与
 * 「记下意图」两种写，没有「改状态」这种写。
 *
 * 多实例会写同一份库（桌面端没有单实例锁，两个窗口可以共用一个 `FACET_AGENT_DIR`），
 * 所以开 WAL 与 `busy_timeout`，整份重写的做法在这里不成立。
 */
import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { rename } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { isAcpLocator, type ProjectRecord, type WorktreeRecord } from "@facet/protocol";
import { warnLog } from "./log.ts";
import {
	AUTOMATION_OWNER_PREFIX,
	type AutomationSessionOwner,
	automationOwnerOf,
	BUSY_TIMEOUT_MS,
	COALESCE_MS,
	EVENT_COLUMNS,
	hasUserIntent,
	INTENT_COLUMNS,
	isScratchDirectoryPath,
	normalizeProjectName,
	numberOrUndefined,
	parseAutomationOwner,
	type Row,
	SCHEMA,
	SCHEMA_VERSION,
	type SeenWatermarkStore,
	type SessionEventFields,
	type SessionEventPatch,
	type SessionIntentPatch,
	type SessionOwnership,
	type SessionRecord,
	type SessionRecordSink,
	type SessionStoreOptions,
	stringOrUndefined,
	toProjectRecord,
	toRecord,
	toWorktreeRecord,
} from "./session-record.ts";

// 记录的形状、列名映射与建表语句在 `session-record.ts`：调用方拿类型与 `hasUserIntent` 时
// 不该被拖来打开一个数据库。这里继续转发这些符号，导入路径与对外签名保持不变。
export type {
	AutomationSessionOwner,
	SeenWatermarkStore,
	SessionEventFields,
	SessionEventPatch,
	SessionIntentPatch,
	SessionOwnership,
	SessionRecord,
	SessionRecordSink,
	SessionStoreOptions,
} from "./session-record.ts";
export {
	AUTOMATION_OWNER_PREFIX,
	automationOwnerOf,
	hasUserIntent,
	isPluginOwnerOf,
	isScratchDirectoryPath,
	normalizeProjectName,
	PLUGIN_OWNER_PREFIX,
	parseAutomationOwner,
	pluginOwnerOf,
	toProjectRecord,
	toSessionSummary,
} from "./session-record.ts";

export class SessionStore implements SeenWatermarkStore, SessionRecordSink {
	private readonly file: string;
	private readonly db: DatabaseSync;
	/** 攒着还没落盘的事件组更新，键是会话标识 */
	private readonly pending = new Map<string, SessionEventPatch>();
	private flushTimer: ReturnType<typeof setTimeout> | undefined;
	/** 库已关：之后不再接受任何写 */
	private closed = false;

	private constructor(file: string, db: DatabaseSync) {
		this.file = file;
		this.db = db;
	}

	/**
	 * 打开库，建表并按 `user_version` 迁移。
	 *
	 * 读不动的旧库改名留档（`session.db.broken-<ts>`）后按空表开局：事件组能靠迁移扫重建，
	 * 用户组如实丢失，这里记一条日志，不拿半个库继续跑。
	 */
	static async open(options: SessionStoreOptions): Promise<SessionStore> {
		try {
			return new SessionStore(options.file, SessionStore.connect(options.file, options.scratchDir));
		} catch (error) {
			warnLog("sessions", "Session database is unreadable, starting over", {
				file: options.file,
				error,
			});
			await rename(options.file, `${options.file}.broken-${Date.now()}`).catch(() => undefined);
			return new SessionStore(options.file, SessionStore.connect(options.file, options.scratchDir));
		}
	}

	private static connect(file: string, scratchDir?: string): DatabaseSync {
		const db = new DatabaseSync(file);
		try {
			// 两个窗口共用一个数据目录时，写要按序排队而不是直接报 SQLITE_BUSY
			db.exec(`PRAGMA journal_mode = WAL; PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`);
			const rawVersion = (db.prepare("PRAGMA user_version").get() as Row | undefined)?.user_version;
			const current = typeof rawVersion === "number" ? rawVersion : 0;
			if (current > SCHEMA_VERSION) {
				throw new Error(`Session database schema ${current} is newer than ${SCHEMA_VERSION}`);
			}
			db.exec("BEGIN");
			try {
				if (current >= 1 && current < 3) {
					SessionStore.ensureSessionProjectColumn(db);
				}
				if (current >= 1) {
					SessionStore.ensureSessionAutomationColumn(db);
					SessionStore.ensureSessionOwnerColumns(db);
				}
				db.exec(SCHEMA);
				// v1 升级到 v2：一次性把既有非归档会话的目录回填进 `project` 表，之后不再由扫描写回
				if (current === 1) {
					SessionStore.migrateV1Projects(db, scratchDir);
				}
				if (current >= 1 && current < 3) {
					SessionStore.migrateV2SessionProjects(db);
				}
				SessionStore.migrateLegacyAutomationOwners(db);
				SessionStore.migrateV4AutomationToOwner(db);
				if (current !== SCHEMA_VERSION) {
					db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
				}
				db.exec("COMMIT");
			} catch (error) {
				db.exec("ROLLBACK");
				throw error;
			}
			return db;
		} catch (error) {
			// 句柄先关掉再往上抛：留档要改名库文件，Windows 上还开着就改不动
			db.close();
			throw error;
		}
	}

	/** 从 v1 的 `session` 表一次性回填已有工作目录到 `project` 表（排除归档与 scratch）。 */
	private static migrateV1Projects(db: DatabaseSync, scratchDir?: string): void {
		const rows = db
			.prepare(
				`SELECT cwd,
				        MIN(created) AS created_at,
				        MAX(COALESCE(last_activity_at, created)) AS last_used_at
				 FROM session
				 WHERE cwd != '' AND archived_at IS NULL
				 GROUP BY cwd`,
			)
			.all() as Row[];
		const insert = db.prepare(
			"INSERT OR IGNORE INTO project (path, name, created_at, last_used_at) VALUES (?, NULL, ?, ?)",
		);
		for (const row of rows) {
			const cwd = stringOrUndefined(row.cwd);
			if (cwd === undefined || isScratchDirectoryPath(cwd, scratchDir)) {
				continue;
			}
			const createdAt = numberOrUndefined(row.created_at) ?? 0;
			const lastUsedAt = numberOrUndefined(row.last_used_at) ?? createdAt;
			insert.run(cwd, createdAt, lastUsedAt);
		}
	}

	/** 升级到 v3：确保老库 `session` 表具备可空的 `project_path` 列。 */
	private static ensureSessionProjectColumn(db: DatabaseSync): void {
		const columns = db.prepare("PRAGMA table_info(session)").all() as Row[];
		const hasColumn = columns.some((column) => stringOrUndefined(column.name) === "project_path");
		if (!hasColumn) {
			db.exec("ALTER TABLE session ADD COLUMN project_path TEXT");
		}
	}

	/** 升级到 v4：补齐会话行的 `automation_id` 归属列。 */
	private static ensureSessionAutomationColumn(db: DatabaseSync): void {
		const columns = db.prepare("PRAGMA table_info(session)").all() as Row[];
		const hasColumn = columns.some((column) => stringOrUndefined(column.name) === "automation_id");
		if (!hasColumn) {
			db.exec("ALTER TABLE session ADD COLUMN automation_id TEXT");
		}
	}

	/** 升级到 v5：补齐通用 `owner` 与 `hidden` 列。 */
	private static ensureSessionOwnerColumns(db: DatabaseSync): void {
		const columns = db.prepare("PRAGMA table_info(session)").all() as Row[];
		const names = new Set(columns.map((column) => stringOrUndefined(column.name)));
		if (!names.has("owner")) {
			db.exec("ALTER TABLE session ADD COLUMN owner TEXT");
		}
		if (!names.has("hidden")) {
			db.exec("ALTER TABLE session ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0");
		}
	}

	/** 升级到 v5：将既有 `automation_id` 行一次性回填为 `owner = 'automation:<id>', hidden = 1`。 */
	private static migrateV4AutomationToOwner(db: DatabaseSync): void {
		db.prepare(
			`UPDATE session
			 SET owner = ? || automation_id, hidden = 1
			 WHERE automation_id IS NOT NULL AND (owner IS NULL OR owner = '')`,
		).run(AUTOMATION_OWNER_PREFIX);
	}

	/** 早期独立归属表 `automation_session` 若还在，搬进会话行的 `automation_id` 列后删表。 */
	private static migrateLegacyAutomationOwners(db: DatabaseSync): void {
		const table = db
			.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'automation_session'")
			.get() as Row | undefined;
		if (table === undefined) {
			return;
		}
		db.exec(`
			UPDATE session SET automation_id = (
				SELECT automation_session.automation_id FROM automation_session
				WHERE automation_session.path = session.path
			)
			WHERE automation_id IS NULL AND EXISTS (
				SELECT 1 FROM automation_session WHERE automation_session.path = session.path
			);
		`);
		const rows = db.prepare("SELECT path, automation_id FROM automation_session").all() as Row[];
		const insertLocator = db.prepare(
			"INSERT OR IGNORE INTO session (id, path, automation_id) VALUES (?, ?, ?)",
		);
		for (const row of rows) {
			const path = stringOrUndefined(row.path);
			const automationId = stringOrUndefined(row.automation_id);
			if (path !== undefined && automationId !== undefined && isAcpLocator(path)) {
				insertLocator.run(path, path, automationId);
			}
		}
		db.exec("DROP TABLE automation_session");
	}

	/** 升级到 v3：为落在已登记项目根目录下的既有会话回填 `project_path`。 */
	private static migrateV2SessionProjects(db: DatabaseSync): void {
		db.exec(
			`UPDATE session
			 SET project_path = cwd
			 WHERE project_path IS NULL AND cwd IN (SELECT path FROM project)`,
		);
	}

	/** 库文件路径。 */
	get path(): string {
		return this.file;
	}

	/**
	 * 按作用域列出。
	 *
	 * workspace 是侧栏与默认搜索看到的那些（不含归档），archived 只给「设置 / 归档管理」看，
	 * 按归档时刻倒序。冷启动读一次就是侧栏的全部 I/O，几百行量级。
	 */
	list(scope: "workspace" | "archived" = "workspace"): SessionRecord[] {
		const rows =
			scope === "archived"
				? (this.db
						.prepare("SELECT * FROM session WHERE archived_at IS NOT NULL ORDER BY archived_at DESC")
						.all() as Row[])
				: (this.db
						.prepare(
							"SELECT * FROM session WHERE archived_at IS NULL ORDER BY COALESCE(last_activity_at, created) DESC",
						)
						.all() as Row[]);
		return rows.map(toRecord);
	}

	/** 按标识取一条。 */
	get(id: string): SessionRecord | undefined {
		const row = this.db.prepare("SELECT * FROM session WHERE id = ?").get(id) as Row | undefined;
		return row === undefined ? undefined : toRecord(row);
	}

	/** 按会话文件路径取一条。路径是外部写者的入口（监听变化、打开会话），记录里也有它。 */
	findByPath(path: string): SessionRecord | undefined {
		const row = this.db.prepare("SELECT * FROM session WHERE path = ? LIMIT 1").get(path) as Row | undefined;
		return row === undefined ? undefined : toRecord(row);
	}

	/**
	 * 记一次事件，先攒着。
	 *
	 * 同一会话的多次更新在时间片内合并成一次写；写入失败只记日志，不让一次措败的事件
	 * 把调用方带下水——下次事件或补行会把它补回来。
	 */
	noteEvent(patch: SessionEventPatch): void {
		if (this.closed) {
			return;
		}
		const merged = { ...(this.pending.get(patch.id) ?? { id: patch.id }), ...patch };
		this.pending.set(patch.id, merged);
		if (this.flushTimer !== undefined) {
			return;
		}
		this.flushTimer = setTimeout(() => {
			this.flushTimer = undefined;
			void this.flush().catch((error: unknown) => {
				warnLog("sessions", "Failed to write session record", error);
			});
		}, COALESCE_MS);
		// 后台冲刷不该把进程抵住，也不该阻止退出
		(this.flushTimer as { unref?: () => void }).unref?.();
	}

	/**
	 * 把攒着的更新落盘。关闭前与测试里可直接调。
	 *
	 * 整段没有 `await`：攒着的更新先快照、清空，再补一次 `statSync` 取校正令牌，最后一批写进
	 * 同一个事务。中间没有让出事件循环的点，删除与关库都不可能插进半批写入里——这类时序问题
	 * 靠「不留窗口」解决，而不是靠锁与撤回集合去处理窗口。取令牌用的是同步 `stat`：会话目录
	 * 在本机，一次 `stat` 是微秒级，而库本身（`node:sqlite`）也已经是同步 API。
	 */
	async flush(): Promise<void> {
		if (this.closed) {
			return;
		}
		if (this.flushTimer !== undefined) {
			clearTimeout(this.flushTimer);
			this.flushTimer = undefined;
		}
		if (this.pending.size === 0) {
			return;
		}
		const batch = [...this.pending.values()];
		this.pending.clear();
		for (const patch of batch) {
			if (patch.path === undefined || patch.lastActivityAt === undefined) {
				continue;
			}
			try {
				const info = statSync(patch.path);
				patch.size = info.size;
				patch.mtimeMs = Math.round(info.mtimeMs);
			} catch {
				// 文件这一刻读不到（被删、被挪）：令牌留空，下次事件或补行会重算
			}
		}
		this.db.exec("BEGIN");
		try {
			for (const patch of batch) {
				this.writePatch(patch);
			}
			this.db.exec("COMMIT");
		} catch (error) {
			this.db.exec("ROLLBACK");
			throw error;
		}
	}

	/** 写一次部分更新：只动 patch 里出现过的列。 */
	private writePatch(patch: SessionEventPatch): void {
		const columns: string[] = ["id"];
		const values: (string | number | null)[] = [patch.id];
		const assignments: string[] = [];
		for (const [key, column] of EVENT_COLUMNS) {
			if (!(key in patch)) {
				continue;
			}
			const value = patch[key];
			columns.push(column);
			values.push(value ?? null);
			// 首条消息只在空着时填：它属于「第一次出现」的事实，后续事件没有资格改写
			assignments.push(
				key === "firstMessage"
					? "first_message = CASE WHEN session.first_message = '' THEN excluded.first_message ELSE session.first_message END"
					: `${column} = excluded.${column}`,
			);
		}
		if (assignments.length === 0) {
			return;
		}
		const placeholders = columns.map(() => "?").join(", ");
		this.db
			.prepare(
				`INSERT INTO session (${columns.join(", ")}) VALUES (${placeholders})
				 ON CONFLICT(id) DO UPDATE SET ${assignments.join(", ")}`,
			)
			.run(...values);
	}

	/**
	 * 写事件组。行不存在时插入，存在时只覆盖事件组字段。
	 *
	 * 用户组一律不动：外部 CLI 打开过同一目录、`rsync` 或脚本改过文件时也会走到这里，
	 * 那一次校正不该把置顶、收起与已读水位抹掉。
	 */
	upsertEvent(fields: SessionEventFields): void {
		this.db
			.prepare(
				`INSERT INTO session (id, path, cwd, created, name, first_message, last_activity_at,
					parent_session_path, size, mtime_ms)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				 ON CONFLICT(id) DO UPDATE SET
					path = excluded.path,
					cwd = excluded.cwd,
					created = excluded.created,
					name = excluded.name,
					first_message = excluded.first_message,
					last_activity_at = excluded.last_activity_at,
					parent_session_path = excluded.parent_session_path,
					size = excluded.size,
					mtime_ms = excluded.mtime_ms`,
			)
			.run(
				fields.id,
				fields.path,
				fields.cwd,
				fields.created,
				fields.name ?? null,
				fields.firstMessage,
				fields.lastActivityAt ?? null,
				fields.parentSessionPath ?? null,
				fields.size ?? null,
				fields.mtimeMs ?? null,
			);
	}

	/** 一批事件组一次事务写进去：迁移与批量校正用它，避免逐行提交。 */
	upsertEvents(records: readonly SessionEventFields[]): void {
		if (records.length === 0) {
			return;
		}
		this.db.exec("BEGIN");
		try {
			for (const record of records) {
				this.upsertEvent(record);
			}
			this.db.exec("COMMIT");
		} catch (error) {
			this.db.exec("ROLLBACK");
			throw error;
		}
	}

	/**
	 * 写用户意图。行不存在时插入一行只有 id 与意图的记录（事件组随后补）。
	 *
	 * 立刻落盘、不参与合并写：这些是用户的决定，丢一行就是数据丢失，不值得为省几次事务
	 * 去冒这个险。
	 */
	noteIntent(patch: SessionIntentPatch): void {
		const columns: string[] = ["id"];
		const values: (string | number | null)[] = [patch.id];
		const assignments: string[] = [];
		for (const [key, column] of INTENT_COLUMNS) {
			if (!(key in patch)) {
				continue;
			}
			columns.push(column);
			values.push(patch[key] ?? null);
			assignments.push(`${column} = excluded.${column}`);
		}
		if (assignments.length === 0) {
			return;
		}
		const placeholders = columns.map(() => "?").join(", ");
		this.db
			.prepare(
				`INSERT INTO session (${columns.join(", ")}) VALUES (${placeholders})
				 ON CONFLICT(id) DO UPDATE SET ${assignments.join(", ")}`,
			)
			.run(...values);
	}

	/** 读已读水位。没有行或行里是零时为空。 */
	read(sessionId: string): number | undefined {
		const row = this.db.prepare("SELECT seen_at FROM session WHERE id = ?").get(sessionId) as Row | undefined;
		const value = numberOrUndefined(row?.seen_at);
		return value === undefined || value === 0 ? undefined : value;
	}

	/**
	 * 记下已读水位。
	 *
	 * 行可能还不存在（端先打开了会话、迁移扫还没补到它），这里补一行只有 `id` + `seen_at`
	 * 的记录；事件组随后由迁移扫或事件补上，用户意图不会因为顺序不同而丢。
	 */
	write(sessionId: string, seenAt: number): void {
		this.db
			.prepare(
				`INSERT INTO session (id, seen_at) VALUES (?, ?)
				 ON CONFLICT(id) DO UPDATE SET seen_at = MAX(session.seen_at, excluded.seen_at)`,
			)
			.run(sessionId, seenAt);
	}

	/**
	 * 对账：会话目录里已经不存在的文件分为两种处理。
	 *
	 * 未归档的行带用户意图（置顶、已读水位）时保留，只清掉指向文件的字段——文件可能只是暂时
	 * 不在（共享数据目录、备份恢复），意图留着才能接回去。归档的行直接删掉：文件已经不在，
	 * 既没有可解档的对象也没有可删的字节，留着只会在归档页留一条点了就失败的行。
	 */
	reconcile(existingFiles: ReadonlySet<string>): { removed: number; orphaned: number } {
		// 两个作用域都要对账：归档的行同样指磁盘文件，漏掉它就会在归档页留下死行
		const rows = [...this.list("workspace"), ...this.list("archived")];
		let removed = 0;
		let orphaned = 0;
		this.db.exec("BEGIN");
		try {
			for (const record of rows) {
				// ACP 会话的 path 是定位符，不对应磁盘文件：对账只看文件，别把它的意图行清成孤儿
				if (record.path.length === 0 || isAcpLocator(record.path) || existingFiles.has(record.path)) {
					continue;
				}
				if (record.archivedAt === undefined && hasUserIntent(record)) {
					this.db
						.prepare(
							"UPDATE session SET path = '', size = NULL, mtime_ms = NULL, automation_id = NULL, owner = NULL, hidden = 0 WHERE id = ?",
						)
						.run(record.id);
					orphaned += 1;
				} else {
					this.db.prepare("DELETE FROM session WHERE id = ?").run(record.id);
					removed += 1;
				}
			}
			this.db.exec("COMMIT");
		} catch (error) {
			this.db.exec("ROLLBACK");
			throw error;
		}
		return { removed, orphaned };
	}

	/**
	 * 新消息复活：清掉手动收起，会话回到活跃区。
	 *
	 * 直接改已存在的行，不建行：没表过态的会话本来就在活跃区，凭空插一行只会留下垃圾。
	 */
	revive(id: string): void {
		this.db.prepare("UPDATE session SET settled_override = NULL, settled_at = NULL WHERE id = ?").run(id);
	}

	/**
	 * 建一行只有定位符的意图行（ACP 会话用）。
	 *
	 * ACP 会话的事件组在它自己的索引里，这张表只为它存用户意图；所以行是懒建的，等用户第一次
	 * 收起或归档时才出现，`path` 直接写定位符——对账会跳过它（不指向磁盘文件）。
	 */
	ensureLocator(locator: string): SessionRecord {
		this.db
			.prepare(
				"INSERT INTO session (id, path) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET path = excluded.path",
			)
			.run(locator, locator);
		const row = this.db.prepare("SELECT * FROM session WHERE id = ?").get(locator) as Row | undefined;
		if (row === undefined) {
			throw new Error(`Failed to create the session record: ${locator}`);
		}
		return toRecord(row);
	}

	/** 删一行。会话文件被删掉时用。 */
	remove(id: string): void {
		this.pending.delete(id);
		this.db.prepare("DELETE FROM session WHERE id = ?").run(id);
	}

	/**
	 * 把会话登记到通用归属命名空间并记录侧栏可见性。
	 *
	 * 行还不存在时（ACP 会话无事件行、新建 Pi 会话尚未落事件）先建一行只带 id/path/归属/hidden
	 * 的记录，事件组随后补齐；若归属属于自动化命名空间则同步写 `automation_id` 兼容旧查询。
	 */
	claimSessionOwner(recordId: string, path: string, ownership: SessionOwnership): void {
		if (recordId.length === 0 || path.length === 0 || ownership.owner.length === 0) {
			return;
		}
		const automationId = parseAutomationOwner(ownership.owner) ?? null;
		const hiddenInt = ownership.hidden ? 1 : 0;
		this.db
			.prepare(
				`INSERT INTO session (id, path, owner, hidden, automation_id) VALUES (?, ?, ?, ?, ?)
				 ON CONFLICT(id) DO UPDATE SET
					path = CASE WHEN session.path = '' THEN excluded.path ELSE session.path END,
					owner = excluded.owner,
					hidden = excluded.hidden,
					automation_id = excluded.automation_id`,
			)
			.run(recordId, path, ownership.owner, hiddenInt, automationId);
	}

	/** 某个归属命名空间（可选含 `:<scope>` 子归属）名下的全部会话文件。 */
	ownedSessionFiles(owner: string, options: { prefix?: boolean } = {}): string[] {
		const childPrefix = `${owner}:`;
		// 用 substr 做字面量前缀比对，避免 LIKE 通配符（如插件 id 中的 `_`）造成跨插件误匹配
		const rows = options.prefix
			? (this.db
					.prepare("SELECT path FROM session WHERE owner = ? OR substr(owner, 1, ?) = ?")
					.all(owner, childPrefix.length, childPrefix) as Row[])
			: (this.db.prepare("SELECT path FROM session WHERE owner = ?").all(owner) as Row[]);
		return rows
			.map((row) => stringOrUndefined(row.path))
			.filter((path): path is string => path !== undefined && path.length > 0);
	}

	/** 按归属命名空间列出未归档的会话记录，按最近活动倒序。 */
	listByOwner(owner: string, options: { prefix?: boolean } = {}): SessionRecord[] {
		const childPrefix = `${owner}:`;
		const rows = options.prefix
			? (this.db
					.prepare(
						`SELECT * FROM session
						 WHERE archived_at IS NULL AND (owner = ? OR substr(owner, 1, ?) = ?)
						 ORDER BY COALESCE(last_activity_at, created) DESC`,
					)
					.all(owner, childPrefix.length, childPrefix) as Row[])
			: (this.db
					.prepare(
						`SELECT * FROM session
						 WHERE archived_at IS NULL AND owner = ?
						 ORDER BY COALESCE(last_activity_at, created) DESC`,
					)
					.all(owner) as Row[]);
		return rows.map(toRecord);
	}

	/**
	 * 把会话登记到自动化任务名下（通用归属的便捷封装：默认 `hidden: true`）。
	 */
	claimAutomationSession(recordId: string, path: string, automationId: string): void {
		this.claimSessionOwner(recordId, path, { owner: automationOwnerOf(automationId), hidden: true });
	}

	/** 某个自动化任务名下的全部会话文件；删任务时据此删除这些会话。 */
	automationSessionFiles(automationId: string): string[] {
		return this.ownedSessionFiles(automationOwnerOf(automationId));
	}

	/** 用自动化运行历史回填缺失的会话归属：只补还没有归属的行，已有归属原样保留。 */
	backfillAutomationSessionOwners(owners: readonly AutomationSessionOwner[]): void {
		this.db.exec("BEGIN");
		try {
			const update = this.db.prepare(
				"UPDATE session SET automation_id = ?, owner = ?, hidden = 1 WHERE path = ? AND owner IS NULL AND automation_id IS NULL",
			);
			const insertLocator = this.db.prepare(
				`INSERT INTO session (id, path, automation_id, owner, hidden) VALUES (?, ?, ?, ?, 1)
				 ON CONFLICT(id) DO UPDATE SET
					path = CASE WHEN session.path = '' THEN excluded.path ELSE session.path END,
					automation_id = COALESCE(session.automation_id, excluded.automation_id),
					owner = COALESCE(session.owner, excluded.owner),
					hidden = CASE WHEN session.owner IS NULL THEN 1 ELSE session.hidden END`,
			);
			for (const owner of owners) {
				if (owner.path.length === 0) {
					continue;
				}
				const ownerKey = automationOwnerOf(owner.automationId);
				if (isAcpLocator(owner.path)) {
					insertLocator.run(owner.path, owner.path, owner.automationId, ownerKey);
				} else {
					update.run(owner.automationId, ownerKey, owner.path);
				}
			}
			this.db.exec("COMMIT");
		} catch (error) {
			this.db.exec("ROLLBACK");
			throw error;
		}
	}

	/** 列出全部已登记项目，按最近使用时间倒序（同时刻按路径稳定排序）。 */
	listProjects(): ProjectRecord[] {
		const rows = this.db.prepare("SELECT * FROM project ORDER BY last_used_at DESC, path ASC").all() as Row[];
		return rows.map(toProjectRecord);
	}

	/** 按路径读取一条已登记项目。 */
	getProject(path: string): ProjectRecord | undefined {
		const row = this.db.prepare("SELECT * FROM project WHERE path = ? LIMIT 1").get(path) as Row | undefined;
		return row === undefined ? undefined : toProjectRecord(row);
	}

	/**
	 * 登记或刷新一个项目。
	 *
	 * 默认仅刷新 `last_used_at` 不改既有别名；只有显式传 `hasName: true`（如用户添加时指明别名）
	 * 才覆写 `name`。
	 */
	upsertProject(
		path: string,
		options?: { name?: string | undefined; hasName?: boolean; now?: number },
	): ProjectRecord {
		const now = options?.now ?? Date.now();
		const normalizedName = normalizeProjectName(options?.name) ?? null;
		if (options?.hasName === true) {
			this.db
				.prepare(
					`INSERT INTO project (path, name, created_at, last_used_at)
					 VALUES (?, ?, ?, ?)
					 ON CONFLICT(path) DO UPDATE SET
					   name = excluded.name,
					   last_used_at = excluded.last_used_at`,
				)
				.run(path, normalizedName, now, now);
		} else {
			this.db
				.prepare(
					`INSERT INTO project (path, name, created_at, last_used_at)
					 VALUES (?, ?, ?, ?)
					 ON CONFLICT(path) DO UPDATE SET
					   last_used_at = excluded.last_used_at`,
				)
				.run(path, normalizedName, now, now);
		}
		const saved = this.getProject(path);
		if (saved === undefined) {
			throw new Error(`Failed to persist project: ${path}`);
		}
		return saved;
	}

	/** 修改已登记项目的自定义名称；传 `undefined` 或空白串清回默认目录末段名。 */
	renameProject(path: string, name: string | undefined): ProjectRecord | undefined {
		const normalized = normalizeProjectName(name) ?? null;
		const result = this.db.prepare("UPDATE project SET name = ? WHERE path = ?").run(normalized, path);
		if (result.changes === 0) {
			return undefined;
		}
		return this.getProject(path);
	}

	/** 从项目清单移除（不动磁盘文件，也不影响既有会话记录）。 */
	removeProject(path: string): boolean {
		const result = this.db.prepare("DELETE FROM project WHERE path = ?").run(path);
		return Number(result.changes) > 0;
	}

	/** 列出活跃 worktree（按最近使用倒序）；给出 `projectPath` 时只列该项目下的记录。 */
	listWorktrees(projectPath?: string): WorktreeRecord[] {
		const rows =
			projectPath === undefined
				? (this.db
						.prepare("SELECT * FROM worktree WHERE removed_at IS NULL ORDER BY last_used_at DESC, path ASC")
						.all() as Row[])
				: (this.db
						.prepare(
							"SELECT * FROM worktree WHERE removed_at IS NULL AND project_path = ? ORDER BY last_used_at DESC, path ASC",
						)
						.all(projectPath) as Row[]);
		return rows.map(toWorktreeRecord);
	}

	/** 按路径读取一条当前活跃的 worktree 记录。 */
	getWorktreeByPath(path: string): WorktreeRecord | undefined {
		const row = this.db
			.prepare("SELECT * FROM worktree WHERE path = ? AND removed_at IS NULL LIMIT 1")
			.get(path) as Row | undefined;
		return row === undefined ? undefined : toWorktreeRecord(row);
	}

	/** 登记或刷新一条活跃 worktree；若曾软删除过，会在 `removed_at IS NULL` 下生成新 UUID 行避免主键撞车。 */
	upsertWorktree(input: {
		id?: string;
		projectPath: string;
		path: string;
		branch: string;
		createdBranch?: string;
		baseRef: string;
		baseCommit: string;
		managed: boolean;
		now?: number;
	}): WorktreeRecord {
		const now = input.now ?? Date.now();
		const existing = this.getWorktreeByPath(input.path);
		if (existing !== undefined) {
			this.db
				.prepare("UPDATE worktree SET project_path = ?, branch = ?, last_used_at = ? WHERE id = ?")
				.run(input.projectPath, input.branch, now, existing.id);
			return this.getWorktreeByPath(input.path) ?? existing;
		}
		const id = input.id ?? randomUUID();
		this.db
			.prepare(
				`INSERT INTO worktree (
				   id, project_path, path, branch, created_branch, base_ref, base_commit,
				   managed, created_at, last_used_at, removed_at
				 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
			)
			.run(
				id,
				input.projectPath,
				input.path,
				input.branch,
				input.createdBranch ?? null,
				input.baseRef,
				input.baseCommit,
				input.managed ? 1 : 0,
				now,
				now,
			);
		const created = this.getWorktreeByPath(input.path);
		if (created === undefined) {
			throw new Error(`Failed to persist worktree: ${input.path}`);
		}
		return created;
	}

	/** 刷新活跃 worktree 的最近使用时间（可选更新当前分支名）。 */
	touchWorktree(path: string, branch?: string, now = Date.now()): WorktreeRecord | undefined {
		const existing = this.getWorktreeByPath(path);
		if (existing === undefined) {
			return undefined;
		}
		if (branch !== undefined) {
			this.db
				.prepare("UPDATE worktree SET branch = ?, last_used_at = ? WHERE id = ?")
				.run(branch, now, existing.id);
		} else {
			this.db.prepare("UPDATE worktree SET last_used_at = ? WHERE id = ?").run(now, existing.id);
		}
		return this.getWorktreeByPath(path);
	}

	/** 软删除一条活跃 worktree 记录（保留历史基线，同时释放 `path` 给后续同名重建）。 */
	markWorktreeRemoved(path: string, removedAt = Date.now()): boolean {
		const result = this.db
			.prepare("UPDATE worktree SET removed_at = ? WHERE path = ? AND removed_at IS NULL")
			.run(removedAt, path);
		return Number(result.changes) > 0;
	}

	/** 记录会话所属主项目路径（独立于事件组保留，不随摘要刷新丢失）。 */
	setSessionProject(id: string, projectPath: string | undefined): void {
		this.db
			.prepare(
				`INSERT INTO session (id, project_path) VALUES (?, ?)
				 ON CONFLICT(id) DO UPDATE SET project_path = excluded.project_path`,
			)
			.run(id, projectPath ?? null);
	}

	/** 统计指向某个工作目录的非归档 Pi 会话数量（用于删除 worktree 前的引用检查）。 */
	countNonArchivedSessionsForCwd(cwd: string): number {
		const row = this.db
			.prepare("SELECT COUNT(*) AS count FROM session WHERE cwd = ? AND archived_at IS NULL AND path != ''")
			.get(cwd) as Row | undefined;
		return numberOrUndefined(row?.count) ?? 0;
	}

	/** 关库。攒着的更新会先落盘，落盘失败也要关掉句柄。 */
	async close(): Promise<void> {
		try {
			await this.flush();
		} finally {
			this.closed = true;
			this.db.close();
		}
	}
}
