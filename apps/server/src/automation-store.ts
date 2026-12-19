/**
 * 自动化任务与运行历史的持久化。
 *
 * 落在 `{dataDir}/automations.db`（SQLite，`node:sqlite` 内置）：一张 `automations` 表存任务
 * 定义，一张 `automation_runs` 表存运行历史，后者用外键 `ON DELETE CASCADE` 跟着任务删。
 * 连接开启 WAL（两个窗口可能共用数据目录）与 `foreign_keys = ON`。读不动的旧库改名留档后
 * 按空库开局，不拿半个库继续跑。
 */
import { rename } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import type {
	AutomationDefinition,
	AutomationEventTrigger,
	AutomationRun,
	AutomationRunStatus,
	AutomationRunTrigger,
	ModelRef,
	ThinkingLevel,
} from "@facet/protocol";
import { warnLog } from "./log.ts";

/**
 * 库结构版本，写进 `PRAGMA user_version`；v2 加 `precheck_command`，v3 加 `reuse_session`，
 * v4 加 `worktree`，v5 加调度设置表 `automation_meta`，v6 加 `event_json`，v7 加 `agent_id`。
 */
const SCHEMA_VERSION = 7;

/** 写冲突时的排队上限（毫秒）。 */
const BUSY_TIMEOUT_MS = 5000;

/** 建表语句；表结构不变时只执行一次。 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS automations (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	prompt TEXT NOT NULL,
	rrule TEXT NOT NULL,
	dtstart INTEGER NOT NULL,
	enabled INTEGER NOT NULL,
	next_run_at INTEGER NOT NULL,
	cwd TEXT NOT NULL,
	precheck_command TEXT,
	reuse_session INTEGER NOT NULL DEFAULT 0,
	worktree INTEGER NOT NULL DEFAULT 0,
	event_json TEXT,
	agent_id TEXT,
	model_provider TEXT,
	model_id TEXT,
	thinking_level TEXT,
	last_run_at INTEGER,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS automation_runs (
	id TEXT PRIMARY KEY,
	automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
	trigger TEXT NOT NULL,
	status TEXT NOT NULL,
	scheduled_for INTEGER NOT NULL,
	started_at INTEGER,
	finished_at INTEGER,
	session_file TEXT,
	error TEXT,
	output TEXT,
	created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS automation_runs_by_automation
	ON automation_runs (automation_id, created_at DESC);
CREATE TABLE IF NOT EXISTS automation_meta (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL
);
`;

/** 一行查询结果。 */
type Row = Record<string, unknown>;

/** 运行记录的局部更新。 */
export interface AutomationRunPatch {
	/** 新状态 */
	status?: AutomationRunStatus;
	/** 实际开始时刻 */
	startedAt?: number;
	/** 结束时刻 */
	finishedAt?: number;
	/** 新建的会话文件 */
	sessionFile?: string;
	/** 失败原话或取消原因 */
	error?: string;
	/** 结果快照 */
	output?: string;
}

/** 打开存储的参数。 */
export interface AutomationStoreOptions {
	/** 库文件路径 */
	file: string;
}

function stringOrUndefined(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

function numberOrUndefined(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** 解析存下来的事件触发源；认不出来时当没有事件触发。 */
function parseEvent(value: unknown): AutomationEventTrigger | undefined {
	const raw = stringOrUndefined(value);
	if (raw === undefined) {
		return undefined;
	}
	try {
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null) {
			return undefined;
		}
		const record = parsed as Record<string, unknown>;
		if (record.kind === "git-commit") {
			return { kind: "git-commit" };
		}
		if (record.kind === "file-change") {
			return typeof record.path === "string" && record.path.length > 0
				? { kind: "file-change", path: record.path }
				: { kind: "file-change" };
		}
		if (record.kind === "command-failed" && typeof record.command === "string") {
			return { kind: "command-failed", command: record.command };
		}
		return undefined;
	} catch {
		return undefined;
	}
}

function toDefinition(row: Row): AutomationDefinition {
	const provider = stringOrUndefined(row.model_provider);
	const modelId = stringOrUndefined(row.model_id);
	const model: ModelRef | undefined =
		provider === undefined || modelId === undefined ? undefined : { provider, id: modelId };
	const thinkingLevel = stringOrUndefined(row.thinking_level) as ThinkingLevel | undefined;
	const precheckCommand = stringOrUndefined(row.precheck_command);
	const reuseSession = Number(row.reuse_session) !== 0;
	const worktree = Number(row.worktree) !== 0;
	const event = parseEvent(row.event_json);
	const agentId = stringOrUndefined(row.agent_id);
	const lastRunAt = numberOrUndefined(row.last_run_at);
	return {
		id: String(row.id),
		name: String(row.name),
		prompt: String(row.prompt),
		schedule: { rrule: String(row.rrule), dtstart: Number(row.dtstart) },
		enabled: Number(row.enabled) !== 0,
		nextRunAt: Number(row.next_run_at),
		cwd: String(row.cwd),
		...(precheckCommand === undefined || precheckCommand.length === 0 ? {} : { precheckCommand }),
		...(reuseSession ? { reuseSession: true } : {}),
		...(worktree ? { worktree: true } : {}),
		...(event === undefined ? {} : { event }),
		...(agentId === undefined || agentId.length === 0 ? {} : { agentId }),
		...(model === undefined ? {} : { model }),
		...(thinkingLevel === undefined ? {} : { thinkingLevel }),
		...(lastRunAt === undefined ? {} : { lastRunAt }),
		createdAt: Number(row.created_at),
		updatedAt: Number(row.updated_at),
	};
}

function toRun(row: Row): AutomationRun {
	const startedAt = numberOrUndefined(row.started_at);
	const finishedAt = numberOrUndefined(row.finished_at);
	const sessionFile = stringOrUndefined(row.session_file);
	const error = stringOrUndefined(row.error);
	const output = stringOrUndefined(row.output);
	return {
		id: String(row.id),
		automationId: String(row.automation_id),
		trigger: String(row.trigger) as AutomationRunTrigger,
		status: String(row.status) as AutomationRunStatus,
		scheduledFor: Number(row.scheduled_for),
		...(startedAt === undefined ? {} : { startedAt }),
		...(finishedAt === undefined ? {} : { finishedAt }),
		...(sessionFile === undefined ? {} : { sessionFile }),
		...(error === undefined ? {} : { error }),
		...(output === undefined ? {} : { output }),
		createdAt: Number(row.created_at),
	};
}

export class AutomationStore {
	private readonly file: string;
	private readonly db: DatabaseSync;

	private constructor(file: string, db: DatabaseSync) {
		this.file = file;
		this.db = db;
	}

	/** 打开库，建表；读不动时改名留档后按空库开局。 */
	static async open(options: AutomationStoreOptions): Promise<AutomationStore> {
		try {
			return new AutomationStore(options.file, AutomationStore.connect(options.file));
		} catch (error) {
			warnLog("automations", "Automation database is unreadable, starting over", {
				file: options.file,
				error,
			});
			await rename(options.file, `${options.file}.broken-${Date.now()}`).catch(() => undefined);
			return new AutomationStore(options.file, AutomationStore.connect(options.file));
		}
	}

	private static connect(file: string): DatabaseSync {
		const db = new DatabaseSync(file);
		try {
			db.exec(
				`PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`,
			);
			const rawVersion = (db.prepare("PRAGMA user_version").get() as Row | undefined)?.user_version;
			const current = typeof rawVersion === "number" ? rawVersion : 0;
			if (current > SCHEMA_VERSION) {
				throw new Error(`Automation database schema ${current} is newer than ${SCHEMA_VERSION}`);
			}
			db.exec("BEGIN");
			try {
				db.exec(SCHEMA);
				if (current === 1) {
					// v1 的 automations 表没有前置命令列；v0 走 SCHEMA 建表时已经带上
					db.exec("ALTER TABLE automations ADD COLUMN precheck_command TEXT");
				}
				if (current !== 0 && current < 3) {
					// v1 / v2 的 automations 表没有复用会话列；v0 走 SCHEMA 建表时已经带上
					db.exec("ALTER TABLE automations ADD COLUMN reuse_session INTEGER NOT NULL DEFAULT 0");
				}
				if (current !== 0 && current < 4) {
					// v1 / v2 / v3 的 automations 表没有 worktree 列；v0 走 SCHEMA 建表时已经带上
					db.exec("ALTER TABLE automations ADD COLUMN worktree INTEGER NOT NULL DEFAULT 0");
				}
				if (current !== 0 && current < 6) {
					// v1..v5 的 automations 表没有事件触发源列；v0 走 SCHEMA 建表时已经带上
					db.exec("ALTER TABLE automations ADD COLUMN event_json TEXT");
				}
				if (current !== 0 && current < 7) {
					// v1..v6 的 automations 表没有代理后端列；v0 走 SCHEMA 建表时已经带上
					db.exec("ALTER TABLE automations ADD COLUMN agent_id TEXT");
				}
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
			db.close();
			throw error;
		}
	}

	/** 库文件路径。 */
	get path(): string {
		return this.file;
	}

	/** 关库。 */
	close(): void {
		this.db.close();
	}

	/** 全部任务定义，按创建时刻从早到晚。 */
	listAutomations(): AutomationDefinition[] {
		const rows = this.db.prepare("SELECT * FROM automations ORDER BY created_at ASC, id ASC").all() as Row[];
		return rows.map(toDefinition);
	}

	/** 按标识取一个任务。 */
	getAutomation(id: string): AutomationDefinition | undefined {
		const row = this.db.prepare("SELECT * FROM automations WHERE id = ?").get(id) as Row | undefined;
		return row === undefined ? undefined : toDefinition(row);
	}

	/** 写入或整行覆盖一个任务定义。 */
	saveAutomation(definition: AutomationDefinition): void {
		this.db
			.prepare(
				`INSERT INTO automations (
					id, name, prompt, rrule, dtstart, enabled, next_run_at, cwd, precheck_command, reuse_session,
					worktree, event_json, agent_id, model_provider, model_id, thinking_level, last_run_at, created_at,
					updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT(id) DO UPDATE SET
					name = excluded.name,
					prompt = excluded.prompt,
					rrule = excluded.rrule,
					dtstart = excluded.dtstart,
					enabled = excluded.enabled,
					next_run_at = excluded.next_run_at,
					cwd = excluded.cwd,
					precheck_command = excluded.precheck_command,
					reuse_session = excluded.reuse_session,
					worktree = excluded.worktree,
					event_json = excluded.event_json,
					agent_id = excluded.agent_id,
					model_provider = excluded.model_provider,
					model_id = excluded.model_id,
					thinking_level = excluded.thinking_level,
					last_run_at = excluded.last_run_at,
					created_at = excluded.created_at,
					updated_at = excluded.updated_at`,
			)
			.run(
				definition.id,
				definition.name,
				definition.prompt,
				definition.schedule.rrule,
				definition.schedule.dtstart,
				definition.enabled ? 1 : 0,
				definition.nextRunAt,
				definition.cwd,
				definition.precheckCommand ?? null,
				definition.reuseSession === true ? 1 : 0,
				definition.worktree === true ? 1 : 0,
				definition.event === undefined ? null : JSON.stringify(definition.event),
				definition.agentId ?? null,
				definition.model?.provider ?? null,
				definition.model?.id ?? null,
				definition.thinkingLevel ?? null,
				definition.lastRunAt ?? null,
				definition.createdAt,
				definition.updatedAt,
			);
	}

	/** 读调度设置里的并发上限；没存过时返回 undefined。 */
	readMaxConcurrent(): number | undefined {
		const row = this.db.prepare("SELECT value FROM automation_meta WHERE key = 'max_concurrent'").get() as
			| Row
			| undefined;
		if (row === undefined) {
			return undefined;
		}
		const parsed = Number(row.value);
		return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
	}

	/** 写调度设置里的并发上限。 */
	writeMaxConcurrent(value: number): void {
		this.db
			.prepare(
				`INSERT INTO automation_meta (key, value) VALUES ('max_concurrent', ?)
				 ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
			)
			.run(String(value));
	}

	/** 删除任务；运行历史由外键级联删。 */
	removeAutomation(id: string): void {
		this.db.prepare("DELETE FROM automations WHERE id = ?").run(id);
	}

	/** 某个任务的运行历史，从新到旧。 */
	listRuns(automationId: string, limit: number): AutomationRun[] {
		const rows = this.db
			.prepare(
				"SELECT * FROM automation_runs WHERE automation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?",
			)
			.all(automationId, limit) as Row[];
		return rows.map(toRun);
	}

	/** 全部自动化运行留下的会话归属（任务 id + 会话文件），供会话库启动时回填归属表。 */
	listSessionOwners(): { automationId: string; sessionFile: string }[] {
		const rows = this.db
			.prepare(
				"SELECT DISTINCT automation_id, session_file FROM automation_runs WHERE session_file IS NOT NULL",
			)
			.all() as Row[];
		const owners: { automationId: string; sessionFile: string }[] = [];
		for (const row of rows) {
			const automationId = stringOrUndefined(row.automation_id);
			const sessionFile = stringOrUndefined(row.session_file);
			if (automationId !== undefined && sessionFile !== undefined && sessionFile.length > 0) {
				owners.push({ automationId, sessionFile });
			}
		}
		return owners;
	}

	/** 某个任务最近一次建出过会话的运行所留下的会话文件。 */
	lastSessionFile(automationId: string): string | undefined {
		const row = this.db
			.prepare(
				`SELECT session_file FROM automation_runs
				 WHERE automation_id = ? AND session_file IS NOT NULL
				 ORDER BY created_at DESC, rowid DESC LIMIT 1`,
			)
			.get(automationId) as Row | undefined;
		return row === undefined ? undefined : stringOrUndefined(row.session_file);
	}

	/** 某个任务最近一次运行。 */
	lastRunOf(automationId: string): AutomationRun | undefined {
		const row = this.db
			.prepare(
				"SELECT * FROM automation_runs WHERE automation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
			)
			.get(automationId) as Row | undefined;
		return row === undefined ? undefined : toRun(row);
	}

	/** 按标识取一条运行。 */
	getRun(id: string): AutomationRun | undefined {
		const row = this.db.prepare("SELECT * FROM automation_runs WHERE id = ?").get(id) as Row | undefined;
		return row === undefined ? undefined : toRun(row);
	}

	/** 插入一条运行记录。 */
	insertRun(run: AutomationRun): void {
		this.db
			.prepare(
				`INSERT INTO automation_runs (
					id, automation_id, trigger, status, scheduled_for, started_at, finished_at,
					session_file, error, output, created_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.run(
				run.id,
				run.automationId,
				run.trigger,
				run.status,
				run.scheduledFor,
				run.startedAt ?? null,
				run.finishedAt ?? null,
				run.sessionFile ?? null,
				run.error ?? null,
				run.output ?? null,
				run.createdAt,
			);
	}

	/** 局部更新一条运行；行不存在时返回 undefined（任务被删、回调迟到时忽略）。 */
	updateRun(id: string, patch: AutomationRunPatch): AutomationRun | undefined {
		const sets: string[] = [];
		const values: (string | number | null)[] = [];
		if (patch.status !== undefined) {
			sets.push("status = ?");
			values.push(patch.status);
		}
		if (patch.startedAt !== undefined) {
			sets.push("started_at = ?");
			values.push(patch.startedAt);
		}
		if (patch.finishedAt !== undefined) {
			sets.push("finished_at = ?");
			values.push(patch.finishedAt);
		}
		if (patch.sessionFile !== undefined) {
			sets.push("session_file = ?");
			values.push(patch.sessionFile);
		}
		if (patch.error !== undefined) {
			sets.push("error = ?");
			values.push(patch.error);
		}
		if (patch.output !== undefined) {
			sets.push("output = ?");
			values.push(patch.output);
		}
		if (sets.length > 0) {
			this.db.prepare(`UPDATE automation_runs SET ${sets.join(", ")} WHERE id = ?`).run(...values, id);
		}
		return this.getRun(id);
	}

	/** 全部未终态（`pending` / `running`）的运行。 */
	listUnfinishedRuns(): AutomationRun[] {
		const rows = this.db
			.prepare("SELECT * FROM automation_runs WHERE status IN ('pending', 'running') ORDER BY created_at ASC")
			.all() as Row[];
		return rows.map(toRun);
	}

	/** 某个任务的未终态运行。 */
	listUnfinishedRunsOf(automationId: string): AutomationRun[] {
		const rows = this.db
			.prepare(
				"SELECT * FROM automation_runs WHERE automation_id = ? AND status IN ('pending', 'running') ORDER BY created_at ASC",
			)
			.all(automationId) as Row[];
		return rows.map(toRun);
	}

	/** 启动清理：把上次进程留下的未终态运行改成失败，返回改了几条。 */
	reconcileInterrupted(now: number, reason: string): number {
		const result = this.db
			.prepare(
				"UPDATE automation_runs SET status = 'failed', error = ?, finished_at = ? WHERE status IN ('pending', 'running')",
			)
			.run(reason, now);
		return Number(result.changes);
	}

	/**
	 * 记一次定时触发或错过：写一条运行并推进任务的 `next_run_at`。
	 *
	 * 给出 `lastRunAt` 时同时更新上次运行时刻；错过（`skipped_missed`）不传，保持原值。
	 */
	recordScheduledTrigger(
		automationId: string,
		run: AutomationRun,
		nextRunAt: number,
		lastRunAt?: number,
	): void {
		this.db.exec("BEGIN");
		try {
			this.insertRun(run);
			if (lastRunAt === undefined) {
				this.db.prepare("UPDATE automations SET next_run_at = ? WHERE id = ?").run(nextRunAt, automationId);
			} else {
				this.db
					.prepare("UPDATE automations SET next_run_at = ?, last_run_at = ? WHERE id = ?")
					.run(nextRunAt, lastRunAt, automationId);
			}
			this.db.exec("COMMIT");
		} catch (error) {
			this.db.exec("ROLLBACK");
			throw error;
		}
	}

	/** 只更新任务的上次运行时刻。 */
	touchLastRun(automationId: string, lastRunAt: number): void {
		this.db.prepare("UPDATE automations SET last_run_at = ? WHERE id = ?").run(lastRunAt, automationId);
	}

	/** 每个任务只保留最近 `keep` 条终态运行；未终态行不动。 */
	pruneRuns(automationId: string, keep: number): void {
		this.db
			.prepare(
				`DELETE FROM automation_runs
				 WHERE automation_id = ?
				   AND status NOT IN ('pending', 'running')
				   AND id NOT IN (
					 SELECT id FROM automation_runs
					 WHERE automation_id = ? AND status NOT IN ('pending', 'running')
					 ORDER BY created_at DESC, rowid DESC LIMIT ?
				   )`,
			)
			.run(automationId, automationId, keep);
	}
}
