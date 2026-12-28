import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hasUserIntent, SessionStore } from "./session-store.ts";

let dir: string;
let store: SessionStore;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "facet-session-store-"));
	store = await SessionStore.open({ file: join(dir, "session.db") });
});

afterEach(async () => {
	await store.close();
	await rm(dir, { recursive: true, force: true });
});

/** 一份事件组样本。 */
function event(overrides: Partial<Parameters<SessionStore["upsertEvent"]>[0]> = {}) {
	return {
		id: "s1",
		path: "/tmp/sessions/s1.jsonl",
		cwd: "/work/a",
		created: 1,
		name: "压测脚本",
		firstMessage: "首条消息",
		lastActivityAt: 2,
		parentSessionPath: undefined,
		size: 100,
		mtimeMs: 200,
		...overrides,
	};
}

describe("会话记录", () => {
	it("事件组写入后能整行读回来", () => {
		store.upsertEvent(event());
		expect(store.get("s1")).toEqual({
			id: "s1",
			path: "/tmp/sessions/s1.jsonl",
			cwd: "/work/a",
			created: 1,
			name: "压测脚本",
			firstMessage: "首条消息",
			lastActivityAt: 2,
			parentSessionPath: undefined,
			size: 100,
			mtimeMs: 200,
			pinnedAt: undefined,
			settledOverride: undefined,
			settledAt: undefined,
			archivedAt: undefined,
			seenAt: 0,
			automationId: undefined,
			owner: undefined,
			hidden: false,
		});
	});

	it("再写一次事件组不会抹掉已读水位", () => {
		store.upsertEvent(event());
		store.write("s1", 500);
		store.upsertEvent(event({ name: "改过的名字", size: 120 }));
		expect(store.get("s1")?.name).toBe("改过的名字");
		expect(store.get("s1")?.seenAt).toBe(500);
	});

	it("已读水位只涨不落", () => {
		store.write("s1", 900);
		store.write("s1", 400);
		expect(store.read("s1")).toBe(900);
	});

	it("没有行时读已读水位为空", () => {
		expect(store.read("missing")).toBeUndefined();
	});

	it("标记已读可以发生在这行还没有事件组的时候", () => {
		store.write("s1", 700);
		const record = store.get("s1");
		expect(record?.path).toBe("");
		expect(record?.seenAt).toBe(700);
		// 空路径的行随后由补行把事件组填上
		store.upsertEvent(event());
		expect(store.get("s1")?.cwd).toBe("/work/a");
		expect(store.get("s1")?.seenAt).toBe(700);
	});

	it("列表按最后活动时刻倒序", () => {
		store.upsertEvents([event({ id: "old", lastActivityAt: 10 }), event({ id: "new", lastActivityAt: 90 })]);
		expect(store.list().map((record) => record.id)).toEqual(["new", "old"]);
	});
});

describe("合并写", () => {
	it("同一会话的多次 noteEvent 合并成一次写", async () => {
		store.noteEvent({ id: "s1", name: "名字" });
		store.noteEvent({ id: "s1", firstMessage: "第一句" });
		await store.flush();
		const record = store.get("s1");
		expect(record?.name).toBe("名字");
		expect(record?.firstMessage).toBe("第一句");
	});

	it("首条消息只在空着时写入，之后不再覆盖", async () => {
		store.noteEvent({ id: "s1", firstMessage: "第一句" });
		await store.flush();
		store.noteEvent({ id: "s1", firstMessage: "后来的" });
		await store.flush();
		expect(store.get("s1")?.firstMessage).toBe("第一句");
	});

	it("名字可以再改，也能被清空", async () => {
		store.noteEvent({ id: "s1", name: "旧名字" });
		await store.flush();
		store.noteEvent({ id: "s1", name: undefined });
		await store.flush();
		expect(store.get("s1")?.name).toBeUndefined();
	});

	it("没给出的列不会被写坏", async () => {
		store.upsertEvent(event({ name: "原来的名字", firstMessage: "原来的首条" }));
		store.noteEvent({ id: "s1", lastActivityAt: 999 });
		await store.flush();
		expect(store.get("s1")?.name).toBe("原来的名字");
		expect(store.get("s1")?.firstMessage).toBe("原来的首条");
		expect(store.get("s1")?.lastActivityAt).toBe(999);
	});

	// 落盘整段不让出事件循环：删掉的行既不会被攒着的更新写回来，也不会被写回来的那一批
	// 重新插进库里
	it("删掉的会话不会被攒着的更新写回来", async () => {
		const file = join(dir, "live.jsonl");
		await writeFile(file, "{}");
		store.noteEvent({ id: "s1", path: file, lastActivityAt: 10 });
		store.remove("s1");
		await store.flush();
		expect(store.get("s1")).toBeUndefined();
	});

	it("删掉的会话不会被正在写的那一批重新插入", async () => {
		const file = join(dir, "live.jsonl");
		await writeFile(file, "{}");
		store.noteEvent({ id: "s1", path: file, lastActivityAt: 10 });
		await store.flush();
		store.remove("s1");
		await store.flush();
		expect(store.get("s1")).toBeUndefined();
	});

	it("两批写各自落盘", async () => {
		store.noteEvent({ id: "s1", name: "第一批" });
		const first = store.flush();
		store.noteEvent({ id: "s2", name: "第二批" });
		const second = store.flush();
		await Promise.all([first, second]);
		expect(store.get("s1")?.name).toBe("第一批");
		expect(store.get("s2")?.name).toBe("第二批");
	});
});

describe("用户意图", () => {
	it("归档与解档只动用户组字段", () => {
		store.upsertEvent(event());
		store.noteIntent({ id: "s1", archivedAt: 900 });
		expect(store.get("s1")?.archivedAt).toBe(900);
		expect(store.get("s1")?.name).toBe("压测脚本");
		store.noteIntent({ id: "s1", archivedAt: undefined, settledAt: 1200 });
		expect(store.get("s1")?.archivedAt).toBeUndefined();
		expect(store.get("s1")?.settledAt).toBe(1200);
	});

	it("行还不存在时也能先记下意图", () => {
		store.noteIntent({ id: "s2", archivedAt: 10 });
		expect(store.get("s2")?.archivedAt).toBe(10);
		expect(store.get("s2")?.path).toBe("");
	});
});

describe("作用域", () => {
	it("侧栏那份不含归档，归档页只含归档", () => {
		store.upsertEvents([
			event({ id: "live", lastActivityAt: 30 }),
			event({ id: "archived-old", lastActivityAt: 10 }),
			event({ id: "archived-new", lastActivityAt: 20 }),
		]);
		store.noteIntent({ id: "archived-old", archivedAt: 100 });
		store.noteIntent({ id: "archived-new", archivedAt: 300 });

		expect(store.list("workspace").map((record) => record.id)).toEqual(["live"]);
		// 归档页按归档时刻倒序
		expect(store.list("archived").map((record) => record.id)).toEqual(["archived-new", "archived-old"]);
	});
});

describe("对账", () => {
	it("文件不在且没有用户意图的行整行删掉", () => {
		store.upsertEvent(event());
		expect(store.reconcile(new Set())).toEqual({ removed: 1, orphaned: 0 });
		expect(store.get("s1")).toBeUndefined();
	});

	it("有用户意图的行留着，只清掉指向文件的字段", () => {
		store.upsertEvent(event());
		store.write("s1", 300);
		expect(store.reconcile(new Set())).toEqual({ removed: 0, orphaned: 1 });
		const record = store.get("s1");
		expect(record?.path).toBe("");
		expect(record?.size).toBeUndefined();
		expect(record?.mtimeMs).toBeUndefined();
		expect(record?.seenAt).toBe(300);
		expect(record === undefined ? false : hasUserIntent(record)).toBe(true);
	});

	it("文件还在的行不动", () => {
		store.upsertEvent(event());
		expect(store.reconcile(new Set(["/tmp/sessions/s1.jsonl"]))).toEqual({ removed: 0, orphaned: 0 });
		expect(store.get("s1")?.path).toBe("/tmp/sessions/s1.jsonl");
	});

	// 归档页只能按路径操作：留一条路径已清空的行，用户点恢复或删除都只会撞上未知会话
	it("归档的行文件不在时整行删掉，不留只能在归档页里失败的行", () => {
		store.upsertEvent(event());
		store.noteIntent({ id: "s1", archivedAt: 100 });
		expect(store.reconcile(new Set())).toEqual({ removed: 1, orphaned: 0 });
		expect(store.get("s1")).toBeUndefined();
	});

	it("归档的行文件还在时不动", () => {
		store.upsertEvent(event());
		store.noteIntent({ id: "s1", archivedAt: 100 });
		expect(store.reconcile(new Set(["/tmp/sessions/s1.jsonl"]))).toEqual({ removed: 0, orphaned: 0 });
		expect(store.get("s1")?.archivedAt).toBe(100);
	});
});

describe("打开与损坏", () => {
	it("重开同一份库读得到原来的行", async () => {
		store.upsertEvent(event());
		await store.close();
		store = await SessionStore.open({ file: join(dir, "session.db") });
		expect(store.get("s1")?.name).toBe("压测脚本");
	});

	it("读不动的库改名留档，按空表接着跑", async () => {
		await store.close();
		const file = join(dir, "session.db");
		await writeFile(file, "这不是 SQLite 文件");
		store = await SessionStore.open({ file });
		expect(store.list()).toEqual([]);
		const names = await readdir(dir);
		expect(names.some((name) => name.startsWith("session.db.broken-"))).toBe(true);
	});
});

describe("ACP 会话的意图行", () => {
	/** ACP 会话的 path 是定位符，不对应磁盘文件。 */
	const ACP = "acp://antigravity/ee9290f2";

	it("按定位符懒建意图行，重复调用不重复插", () => {
		const first = store.ensureLocator(ACP);
		expect(first.path).toBe(ACP);
		expect(store.ensureLocator(ACP).id).toBe(ACP);
		expect(store.list("workspace").filter((record) => record.path === ACP)).toHaveLength(1);
	});

	it("对账不会把 ACP 的意图行清成孤儿", () => {
		store.ensureLocator(ACP);
		store.noteIntent({ id: ACP, archivedAt: 100 });
		const result = store.reconcile(new Set<string>());
		expect(result).toEqual({ removed: 0, orphaned: 0 });
		expect(store.findByPath(ACP)?.archivedAt).toBe(100);
	});

	it("会话被删掉时整行移除", () => {
		store.ensureLocator(ACP);
		store.remove(ACP);
		expect(store.findByPath(ACP)).toBeUndefined();
	});
});

describe("项目管理表与 v1 迁移", () => {
	it("支持登记、按最近使用排序、触碰不覆写别名、改名与移除", () => {
		store.upsertProject("/work/a", { name: "Alpha", hasName: true, now: 100 });
		store.upsertProject("/work/b", { now: 200 });
		expect(store.listProjects()).toEqual([
			{ path: "/work/b", name: undefined, createdAt: 200, lastUsedAt: 200 },
			{ path: "/work/a", name: "Alpha", createdAt: 100, lastUsedAt: 100 },
		]);

		// 新建会话只触碰 lastUsedAt，不抹掉已有别名
		const touched = store.upsertProject("/work/a", { now: 300 });
		expect(touched).toEqual({ path: "/work/a", name: "Alpha", createdAt: 100, lastUsedAt: 300 });
		expect(store.listProjects().map((item) => item.path)).toEqual(["/work/a", "/work/b"]);

		// 改名与清空别名
		expect(store.renameProject("/work/b", "  CLI Project  ")?.name).toBe("CLI Project");
		expect(store.renameProject("/work/b", "   ")?.name).toBeUndefined();
		expect(store.renameProject("/work/missing", "X")).toBeUndefined();

		// 移除项目不影响 session 表记录
		store.upsertEvent(event({ id: "s-keep", cwd: "/work/a" }));
		expect(store.removeProject("/work/a")).toBe(true);
		expect(store.removeProject("/work/a")).toBe(false);
		expect(store.getProject("/work/a")).toBeUndefined();
		expect(store.get("s-keep")?.cwd).toBe("/work/a");
	});

	it("v1 旧库升级到 v2 时回填非归档、非 scratch 会话目录且仅执行一次", async () => {
		await store.close();
		const legacyFile = join(dir, "legacy.db");
		const scratchDir = join(dir, "custom-scratch");
		const db = new DatabaseSync(legacyFile);
		db.exec(`
			CREATE TABLE session (
				id                  TEXT PRIMARY KEY,
				path                TEXT NOT NULL DEFAULT '',
				cwd                 TEXT NOT NULL DEFAULT '',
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
				seen_at             INTEGER NOT NULL DEFAULT 0
			);
			PRAGMA user_version = 1;
		`);
		const insert = db.prepare(
			"INSERT INTO session (id, path, cwd, created, last_activity_at, archived_at) VALUES (?, ?, ?, ?, ?, ?)",
		);
		insert.run("s1", "/s/1.jsonl", "/work/proj-a", 10, 50, null);
		insert.run("s2", "/s/2.jsonl", "/work/proj-a", 20, 90, null);
		insert.run("s3", "/s/3.jsonl", "/work/archived-only", 30, 80, 999);
		insert.run("s4", "/s/4.jsonl", scratchDir, 40, 120, null);
		insert.run("s5", "/s/5.jsonl", "/home/u/.facet/scratch", 45, 130, null);
		db.close();

		store = await SessionStore.open({ file: legacyFile, scratchDir });
		expect(store.listProjects()).toEqual([
			{ path: "/work/proj-a", name: undefined, createdAt: 10, lastUsedAt: 90 },
		]);

		// 用户移除后重开数据库不会再次从历史会话复活
		expect(store.removeProject("/work/proj-a")).toBe(true);
		await store.close();
		store = await SessionStore.open({ file: legacyFile, scratchDir });
		expect(store.listProjects()).toEqual([]);
	});

	it("v2 升级到 v3 补齐 session.project_path 与 worktree 表，且软删后同路径重建不撞主键", async () => {
		const v2File = join(dir, "v2.db");
		const { DatabaseSync } = await import("node:sqlite");
		const db = new DatabaseSync(v2File);
		db.exec(`
			CREATE TABLE session (
				id TEXT PRIMARY KEY,
				path TEXT NOT NULL DEFAULT '',
				cwd TEXT NOT NULL DEFAULT '',
				created INTEGER NOT NULL DEFAULT 0,
				name TEXT,
				first_message TEXT NOT NULL DEFAULT '',
				last_activity_at INTEGER,
				parent_session_path TEXT,
				size INTEGER,
				mtime_ms INTEGER,
				pinned_at INTEGER,
				settled_override TEXT,
				settled_at INTEGER,
				archived_at INTEGER,
				seen_at INTEGER NOT NULL DEFAULT 0
			);
			CREATE TABLE project (
				path TEXT PRIMARY KEY,
				name TEXT,
				created_at INTEGER NOT NULL,
				last_used_at INTEGER NOT NULL
			);
			INSERT INTO project (path, name, created_at, last_used_at) VALUES ('/work/repo', 'Repo', 10, 50);
			INSERT INTO session (id, path, cwd, created) VALUES ('s1', '/s/1.jsonl', '/work/repo', 15);
			PRAGMA user_version = 2;
		`);
		db.close();

		await store.close();
		store = await SessionStore.open({ file: v2File });
		expect(store.get("s1")?.projectPath).toBe("/work/repo");

		// 事件刷新不会冲掉 projectPath
		store.setSessionProject("s-wt", "/work/repo");
		store.upsertEvent({
			id: "s-wt",
			path: "/s/wt.jsonl",
			cwd: "/worktrees/fix-auth",
			created: 100,
			name: "wt",
			firstMessage: "hi",
			lastActivityAt: 200,
			parentSessionPath: undefined,
			size: 10,
			mtimeMs: 20,
		});
		expect(store.get("s-wt")?.projectPath).toBe("/work/repo");

		// worktree 软删除后允许同路径重新建立，保留各自基线与不同 id
		const first = store.upsertWorktree({
			projectPath: "/work/repo",
			path: "/worktrees/fix-auth",
			branch: "(detached)",
			baseRef: "main",
			baseCommit: "aaa111",
			managed: true,
			now: 100,
		});
		expect(store.markWorktreeRemoved("/worktrees/fix-auth", 150)).toBe(true);
		expect(store.listWorktrees("/work/repo")).toEqual([]);

		const second = store.upsertWorktree({
			projectPath: "/work/repo",
			path: "/worktrees/fix-auth",
			branch: "(detached)",
			baseRef: "release",
			baseCommit: "bbb222",
			managed: true,
			now: 200,
		});
		expect(second.id).not.toBe(first.id);
		expect(second.baseRef).toBe("release");
		expect(second.baseCommit).toBe("bbb222");
		expect(store.listWorktrees("/work/repo")).toHaveLength(1);
	});
});

describe("自动化会话归属", () => {
	it("登记写进会话行，删除任务时能按任务列出名下会话", () => {
		store.upsertEvent(event());
		store.claimAutomationSession("s1", "/tmp/sessions/s1.jsonl", "a1");
		expect(store.findByPath("/tmp/sessions/s1.jsonl")?.automationId).toBe("a1");
		expect(store.get("s1")?.automationId).toBe("a1");
		expect(store.automationSessionFiles("a1")).toEqual(["/tmp/sessions/s1.jsonl"]);
		store.remove("s1");
		expect(store.automationSessionFiles("a1")).toEqual([]);
	});

	it("ACP 会话尚无事件行时登记会建行", () => {
		const locator = "acp://claude/abc";
		store.claimAutomationSession(locator, locator, "a1");
		expect(store.findByPath(locator)?.automationId).toBe("a1");
		expect(store.automationSessionFiles("a1")).toEqual([locator]);
	});

	it("启动回填只补缺失归属，已有归属不被覆盖", () => {
		store.upsertEvent(event({ id: "s1", path: "/tmp/sessions/kept.jsonl" }));
		store.upsertEvent(event({ id: "s3", path: "/tmp/sessions/three.jsonl" }));
		store.claimAutomationSession("s1", "/tmp/sessions/kept.jsonl", "kept-task");
		store.backfillAutomationSessionOwners([
			{ path: "/tmp/sessions/kept.jsonl", automationId: "other-task" },
			{ path: "/tmp/sessions/three.jsonl", automationId: "a3" },
			{ path: "acp://claude/abc", automationId: "a1" },
		]);
		expect(store.get("s1")?.automationId).toBe("kept-task");
		expect(store.get("s3")?.automationId).toBe("a3");
		expect(store.findByPath("acp://claude/abc")?.automationId).toBe("a1");
		// 已在库里的归属仍归原任务
		expect(store.automationSessionFiles("kept-task")).toEqual(["/tmp/sessions/kept.jsonl"]);
	});

	it("删掉会话行时归属随行消失", () => {
		store.upsertEvent(event());
		store.claimAutomationSession("s1", "/tmp/sessions/s1.jsonl", "a1");
		store.remove("s1");
		expect(store.findByPath("/tmp/sessions/s1.jsonl")?.automationId).toBeUndefined();
	});

	it("支持通用 owner + hidden 归属、子 scope 前缀查询与 listByOwner", () => {
		store.upsertEvent(event({ id: "p1", path: "/tmp/sessions/p1.jsonl", lastActivityAt: 100 }));
		store.upsertEvent(event({ id: "p2", path: "/tmp/sessions/p2.jsonl", lastActivityAt: 200 }));
		store.upsertEvent(event({ id: "p3", path: "/tmp/sessions/p3.jsonl", lastActivityAt: 300 }));
		store.claimSessionOwner("p1", "/tmp/sessions/p1.jsonl", { owner: "plugin:facet-im", hidden: true });
		store.claimSessionOwner("p2", "/tmp/sessions/p2.jsonl", {
			owner: "plugin:facet-im:bot-1",
			hidden: true,
		});
		store.claimSessionOwner("p3", "/tmp/sessions/p3.jsonl", {
			owner: "plugin:facet-im:bot-2",
			hidden: false,
		});

		expect(store.findByPath("/tmp/sessions/p1.jsonl")?.hidden).toBe(true);
		expect(store.findByPath("/tmp/sessions/p3.jsonl")?.hidden).toBe(false);
		expect(store.findByPath("/tmp/sessions/p1.jsonl")?.automationId).toBeUndefined();
		expect(store.ownedSessionFiles("plugin:facet-im")).toEqual(["/tmp/sessions/p1.jsonl"]);
		expect(store.ownedSessionFiles("plugin:facet-im", { prefix: true }).sort()).toEqual([
			"/tmp/sessions/p1.jsonl",
			"/tmp/sessions/p2.jsonl",
			"/tmp/sessions/p3.jsonl",
		]);
		expect(store.listByOwner("plugin:facet-im", { prefix: true }).map((r) => r.id)).toEqual([
			"p3",
			"p2",
			"p1",
		]);
	});

	it("前缀查询不把插件 id 中的下划线当作 LIKE 通配符", () => {
		store.upsertEvent(event({ id: "u1", path: "/tmp/sessions/u1.jsonl", lastActivityAt: 100 }));
		store.upsertEvent(event({ id: "u2", path: "/tmp/sessions/u2.jsonl", lastActivityAt: 200 }));
		store.upsertEvent(event({ id: "u3", path: "/tmp/sessions/u3.jsonl", lastActivityAt: 300 }));
		store.claimSessionOwner("u1", "/tmp/sessions/u1.jsonl", { owner: "plugin:a_b", hidden: true });
		store.claimSessionOwner("u2", "/tmp/sessions/u2.jsonl", { owner: "plugin:a_b:bot", hidden: true });
		store.claimSessionOwner("u3", "/tmp/sessions/u3.jsonl", { owner: "plugin:axb:bot", hidden: true });

		expect(store.ownedSessionFiles("plugin:a_b", { prefix: true }).sort()).toEqual([
			"/tmp/sessions/u1.jsonl",
			"/tmp/sessions/u2.jsonl",
		]);
		expect(store.listByOwner("plugin:a_b", { prefix: true }).map((r) => r.id)).toEqual(["u2", "u1"]);
		expect(store.ownedSessionFiles("plugin:axb", { prefix: true })).toEqual(["/tmp/sessions/u3.jsonl"]);
	});

	it("v4 升级到 v5 时自动把 automation_id 回填为 owner + hidden", async () => {
		const { DatabaseSync } = await import("node:sqlite");
		const v4File = join(dir, "v4.db");
		const raw = new DatabaseSync(v4File);
		raw.exec(`
			CREATE TABLE session (
				id TEXT PRIMARY KEY,
				path TEXT NOT NULL DEFAULT '',
				cwd TEXT NOT NULL DEFAULT '',
				project_path TEXT,
				created INTEGER NOT NULL DEFAULT 0,
				name TEXT,
				first_message TEXT NOT NULL DEFAULT '',
				last_activity_at INTEGER,
				parent_session_path TEXT,
				size INTEGER,
				mtime_ms INTEGER,
				pinned_at INTEGER,
				settled_override TEXT,
				settled_at INTEGER,
				archived_at INTEGER,
				seen_at INTEGER NOT NULL DEFAULT 0,
				automation_id TEXT
			);
			INSERT INTO session (id, path, cwd, automation_id) VALUES ('a1-s1', '/s/a1.jsonl', '/work', 'a1');
			INSERT INTO session (id, path, cwd, automation_id) VALUES ('u-s1', '/s/u1.jsonl', '/work', NULL);
			PRAGMA user_version = 4;
		`);
		raw.close();

		const migrated = await SessionStore.open({ file: v4File });
		expect(migrated.get("a1-s1")?.owner).toBe("automation:a1");
		expect(migrated.get("a1-s1")?.hidden).toBe(true);
		expect(migrated.get("a1-s1")?.automationId).toBe("a1");
		expect(migrated.get("u-s1")?.owner).toBeUndefined();
		expect(migrated.get("u-s1")?.hidden).toBe(false);
		await migrated.close();
	});
});
