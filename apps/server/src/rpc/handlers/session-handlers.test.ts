import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { normalizeFile } from "../../session-hub/types.ts";
import { SessionTiers } from "../../session-tier.ts";
import type { RpcContext } from "../context.ts";
import { sessionHandlers } from "./session-handlers.ts";

let dir: string;
let store: Awaited<ReturnType<typeof openStore>>;
let touched: string[];

/** 开一份临时库，返回它自己。 */
async function openStore() {
	const { SessionStore } = await import("../../session-store.ts");
	return await SessionStore.open({ file: join(dir, "session.db") });
}

/** 一个只回答「这条会话在不在跑」的会话登记桩。 */
function fakeHub(isRunning: boolean) {
	return {
		holdsOf: () => isRunning,
		archiveEvict: () => {},
		sessionIdByFile: () => undefined,
		release: () => {},
	} as never;
}

/** 组装一个够用的上下文：只填归档与解档用到的那几项。 */
function context(isRunning: boolean): RpcContext {
	return {
		sessionStore: store,
		hub: fakeHub(isRunning),
		touchSession: (file: string) => void touched.push(file),
	} as unknown as RpcContext;
}

const FILE = normalizeFile("/work/a/s1.jsonl");

/** 归档这类命令不看连接，但要占住处理器签名里的那一位。 */
function connection() {
	return { clientId: "test", subscriptions: new Map() } as never;
}

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "facet-archive-"));
	store = await openStore();
	touched = [];
	store.upsertEvent({
		id: "s1",
		path: FILE,
		cwd: "/work/a",
		created: 1,
		name: "压测脚本",
		firstMessage: "",
		lastActivityAt: 2,
		parentSessionPath: undefined,
		size: 1,
		mtimeMs: 1,
	});
});

afterEach(async () => {
	await store.close();
	await rm(dir, { recursive: true, force: true });
});

describe("会话清单", () => {
	it("自动化运行留下的会话不出现在侧栏清单里，普通会话照常列出", async () => {
		store.upsertEvent({
			id: "s2",
			path: "/work/a/s2.jsonl",
			cwd: "/work/a",
			created: 1,
			name: "普通会话",
			firstMessage: "",
			lastActivityAt: 3,
			parentSessionPath: undefined,
			size: 1,
			mtimeMs: 1,
		});
		store.claimAutomationSession("s1", normalizeFile(FILE), "auto-1");
		const listContext = {
			sessionStore: store,
			hub: { statusOf: () => ({ activity: "idle", turnOutcome: undefined, pendingInput: 0, seenAt: 0 }) },
		} as unknown as RpcContext;
		const result = await sessionHandlers.listSessions({}, listContext, connection());
		expect(result.sessions.map((item) => item.summary.path)).toEqual(["/work/a/s2.jsonl"]);
	});
});

describe("分叉命名", () => {
	it("分叉会话命名为父会话名加 -fork", async () => {
		store.upsertEvent({
			id: "s1",
			path: normalizeFile(FILE),
			cwd: "/work/a",
			created: 1,
			name: "压测脚本",
			firstMessage: "",
			lastActivityAt: 2,
			parentSessionPath: undefined,
			size: 1,
			mtimeMs: 1,
		});
		const renaming: Array<{ file: string; name: string }> = [];
		const contextWithFork = {
			sessionStore: store,
			hub: {
				forkSession: async () => ({ id: "s2", file: "/work/a/s2.jsonl", name: undefined }),
				renameSession: async (file: string, name: string) => {
					renaming.push({ file, name });
				},
			},
		} as unknown as RpcContext;
		const result = await sessionHandlers.forkSession({ sessionFile: FILE }, contextWithFork, connection());
		expect(renaming).toEqual([{ file: "/work/a/s2.jsonl", name: "压测脚本-fork" }]);
		expect(result.name).toBe("压测脚本-fork");
	});
});

describe("收起命令", () => {
	it("收起写标记与时刻，保留置顶", async () => {
		store.noteIntent({ id: "s1", pinnedAt: 5 });
		await sessionHandlers.settleSession({ sessionFile: FILE }, context(false), connection());
		const record = store.get("s1");
		expect(record?.settledOverride).toBe("settled");
		expect(record?.settledAt).toBeTypeOf("number");
		// 置顶是「我还要用它」，与收起不冲突；清掉会让扫描的置顶豁免静默失效
		expect(record?.pinnedAt).toBe(5);
	});

	it("归档的会话不接受收起与展开", async () => {
		store.noteIntent({ id: "s1", archivedAt: 5 });
		await expect(
			sessionHandlers.settleSession({ sessionFile: FILE }, context(false), connection()),
		).rejects.toMatchObject({ code: "session_archived" });
		await expect(
			sessionHandlers.unsettleSession({ sessionFile: FILE }, context(false), connection()),
		).rejects.toMatchObject({ code: "session_archived" });
		expect(store.get("s1")?.settledOverride).toBeUndefined();
	});

	it("运行中的会话拒绝收起", async () => {
		await expect(
			sessionHandlers.settleSession({ sessionFile: FILE }, context(true), connection()),
		).rejects.toMatchObject({ code: "rejected" });
		expect(store.get("s1")?.settledOverride).toBeUndefined();
	});

	it("展开清掉标记，回到活跃区", async () => {
		await sessionHandlers.settleSession({ sessionFile: FILE }, context(false), connection());
		await sessionHandlers.unsettleSession({ sessionFile: FILE }, context(false), connection());
		expect(store.get("s1")?.settledOverride).toBeUndefined();
	});
});

describe("归档命令", () => {
	it("归档写进记录并重推清单", async () => {
		await sessionHandlers.archiveSession({ sessionFile: FILE }, context(false), connection());
		expect(store.get("s1")?.archivedAt).toBeTypeOf("number");
		expect(touched).toEqual([FILE]);
		// 归档是冻结：之前的置顶与收起都让位
		expect(store.get("s1")?.pinnedAt).toBeUndefined();
	});

	it("运行中的会话拒绝归档", async () => {
		await expect(
			sessionHandlers.archiveSession({ sessionFile: FILE }, context(true), connection()),
		).rejects.toMatchObject({
			code: "rejected",
		});
		expect(store.get("s1")?.archivedAt).toBeUndefined();
	});

	it("没登记过的文件按会话不存在拒绝", async () => {
		await expect(
			sessionHandlers.archiveSession({ sessionFile: "/work/a/missing.jsonl" }, context(false), connection()),
		).rejects.toMatchObject({ code: "unknown_session" });
	});

	it("解档清掉归档时刻，回到活跃区", async () => {
		await sessionHandlers.archiveSession({ sessionFile: FILE }, context(false), connection());
		await sessionHandlers.unarchiveSession({ sessionFile: FILE }, context(false), connection());
		const record = store.get("s1");
		expect(record?.archivedAt).toBeUndefined();
		expect(record?.settledOverride).toBeUndefined();
		expect(touched).toEqual([FILE, FILE]);
	});
});

describe("ACP 会话的生命周期", () => {
	const ACP = "acp://antigravity/ee9290f2";

	/** 造一个带 ACP 会话的上下文：事件组在 ACP 索引里，记录表只放意图。 */
	function contextWithAcp(): RpcContext {
		return {
			sessionStore: store,
			hub: {
				holdsOf: () => false,
				archiveEvict: () => {},
				sessionIdByFile: () => undefined,
				release: () => {},
				statusOf: () => ({ activity: "idle", turnOutcome: undefined, pendingInput: 0, seenAt: 0 }),
			},
			tiers: new SessionTiers(store),
			touchSession: () => {},
			acpRuntime: {
				index: {
					get: (locator: string) =>
						locator === ACP
							? { agentId: "antigravity", externalSessionId: "ee9290f2", path: ACP, cwd: "/work/b" }
							: undefined,
					list: () => [
						{
							agentId: "antigravity",
							id: "ee9290f2",
							path: ACP,
							cwd: "/work/b",
							created: 1,
							modified: 2,
							firstMessage: "hi",
						},
					],
				},
			},
		} as unknown as RpcContext;
	}

	it("归档分区只列真归档过的会话，ACP 会话跟着意图走", async () => {
		const empty = await sessionHandlers.listSessions({ scope: "archived" }, contextWithAcp(), connection());
		expect(empty.sessions).toEqual([]);

		store.noteIntent({ id: "s1", archivedAt: 5 });
		const withArchived = await sessionHandlers.listSessions(
			{ scope: "archived" },
			contextWithAcp(),
			connection(),
		);
		expect(withArchived.sessions.map((item) => item.summary.path)).toEqual([FILE]);
	});

	it("workspace 里 ACP 会话照常出现，且不带意图行", async () => {
		store.noteIntent({ id: "s1" });
		const workspace = await sessionHandlers.listSessions({}, contextWithAcp(), connection());
		expect(workspace.sessions.map((item) => item.summary.path).sort()).toEqual([FILE, ACP].sort());
	});

	it("收起与归档 ACP 会话：懒建意图行，命令与 Pi 会话一致", async () => {
		const context = contextWithAcp();
		await sessionHandlers.settleSession({ sessionFile: ACP }, context, connection());
		expect(store.findByPath(ACP)?.settledOverride).toBe("settled");

		// 收起之后它在 workspace 里，层级为 settled
		const settled = await sessionHandlers.listSessions({}, context, connection());
		expect(settled.sessions.find((item) => item.summary.path === ACP)?.tier.tier).toBe("settled");

		await sessionHandlers.archiveSession({ sessionFile: ACP }, context, connection());
		expect(store.findByPath(ACP)?.archivedAt).toBeTypeOf("number");
		const workspace = await sessionHandlers.listSessions({}, context, connection());
		expect(workspace.sessions.map((item) => item.summary.path)).not.toContain(ACP);
		const archived = await sessionHandlers.listSessions({ scope: "archived" }, context, connection());
		expect(archived.sessions.map((item) => item.summary.path)).toContain(ACP);

		await sessionHandlers.unarchiveSession({ sessionFile: ACP }, context, connection());
		const restored = await sessionHandlers.listSessions({}, context, connection());
		expect(restored.sessions.map((item) => item.summary.path)).toContain(ACP);
	});

	it("索引里没有的 ACP 定位符按会话不存在拒绝", async () => {
		await expect(
			sessionHandlers.settleSession(
				{ sessionFile: "acp://antigravity/missing" },
				contextWithAcp(),
				connection(),
			),
		).rejects.toMatchObject({ code: "unknown_session" });
	});
});

describe("置顶命令", () => {
	it("置顶写 pinnedAt，取消置顶清掉", async () => {
		await sessionHandlers.pinSession({ sessionFile: FILE, pinned: true }, context(false), connection());
		expect(store.get("s1")?.pinnedAt).toBeTypeOf("number");
		expect(touched).toEqual([FILE]);

		await sessionHandlers.pinSession({ sessionFile: FILE, pinned: false }, context(false), connection());
		expect(store.get("s1")?.pinnedAt).toBeUndefined();
	});

	it("归档的会话不接受置顶", async () => {
		store.noteIntent({ id: "s1", archivedAt: 5 });
		await expect(
			sessionHandlers.pinSession({ sessionFile: FILE, pinned: true }, context(false), connection()),
		).rejects.toMatchObject({ code: "session_archived" });
		expect(store.get("s1")?.pinnedAt).toBeUndefined();
	});

	it("未归一化的文件路径也能命中记录并把归一化路径推给清单", async () => {
		await sessionHandlers.pinSession(
			{ sessionFile: "/work/a/../a/s1.jsonl", pinned: true },
			context(false),
			connection(),
		);
		expect(store.get("s1")?.pinnedAt).toBeTypeOf("number");
		expect(touched).toEqual([FILE]);
	});
});

describe("项目管理命令", () => {
	it("支持添加、列出、改名、移除并广播 sessions/projectsChanged，且在目录被删后仍可移除", async () => {
		const projectDir = join(dir, "demo-project");
		const scratchDir = join(dir, "scratch");
		await mkdir(projectDir, { recursive: true });
		await mkdir(scratchDir, { recursive: true });
		const resolvedDir = await realpath(projectDir);

		const broadcasts: Array<{ channel: string; action: unknown }> = [];
		const ctx = {
			config: { scratchDir },
			hostId: "h1",
			sessionStore: store,
			hub: {
				holdsOf: () => false,
				sessionIdByFile: () => undefined,
				release: () => {},
				createSession: async () => ({ id: "s-new", file: "/work/new.jsonl", cwd: resolvedDir }),
			},
			sessions: {
				publish: (channel: string, action: unknown) => broadcasts.push({ channel, action }),
			},
			touchSession: (file: string) => void touched.push(file),
		} as unknown as RpcContext;

		// 拒绝 scratch 目录与不存在的目录
		await expect(sessionHandlers.addProject({ cwd: scratchDir }, ctx, connection())).rejects.toMatchObject({
			code: "rejected",
		});
		await expect(
			sessionHandlers.addProject({ cwd: join(dir, "missing") }, ctx, connection()),
		).rejects.toMatchObject({ code: "rejected" });

		// 添加并带可选别名
		const added = await sessionHandlers.addProject(
			{ cwd: projectDir, name: "CLI Project" },
			ctx,
			connection(),
		);
		expect(added.project.path).toBe(resolvedDir);
		expect(added.project.name).toBe("CLI Project");
		expect(added.projects).toHaveLength(1);
		expect((await sessionHandlers.listProjects({}, ctx, connection())).projects).toHaveLength(1);

		// createSession 会刷新 lastUsedAt 但保留既有别名
		await sessionHandlers.createSession({ cwd: projectDir }, ctx, connection());
		expect(store.getProject(resolvedDir)?.name).toBe("CLI Project");

		// 磁盘目录已删时仍能改名与移除
		await rm(projectDir, { recursive: true, force: true });
		const renamed = await sessionHandlers.renameProject(
			{ path: resolvedDir, name: "Renamed" },
			ctx,
			connection(),
		);
		expect(renamed.project.name).toBe("Renamed");

		const removed = await sessionHandlers.removeProject({ path: resolvedDir }, ctx, connection());
		expect(removed.projects).toEqual([]);
		expect(broadcasts.map((item) => item.channel)).toEqual([
			"sessions:/h1",
			"sessions:/h1",
			"sessions:/h1",
			"sessions:/h1",
		]);
		expect(
			broadcasts.every((item) => (item.action as { type?: string }).type === "sessions/projectsChanged"),
		).toBe(true);
	});
});

describe("worktree 延迟创建、外部关联与删除护栏", () => {
	function runGitSync(cwd: string, args: string[]): string {
		return execFileSync("git", args, {
			cwd,
			encoding: "utf8",
			env: {
				...process.env,
				GIT_AUTHOR_NAME: "Facet Test",
				GIT_AUTHOR_EMAIL: "test@example.com",
				GIT_COMMITTER_NAME: "Facet Test",
				GIT_COMMITTER_EMAIL: "test@example.com",
			},
		}).trim();
	}

	it("createSession 传 worktree 参数时延迟建游离 worktree、记录基线并归属到主项目", async () => {
		const repo = join(dir, "repo");
		const worktreeDir = join(dir, "worktrees");
		const scratchDir = join(dir, "scratch");
		await mkdir(repo, { recursive: true });
		await mkdir(scratchDir, { recursive: true });
		runGitSync(repo, ["init", "-b", "main"]);
		await writeFile(join(repo, "README.md"), "hello\n");
		runGitSync(repo, ["add", "."]);
		runGitSync(repo, ["commit", "-m", "init"]);
		const headSha = runGitSync(repo, ["rev-parse", "HEAD"]);
		const realRepo = await realpath(repo);

		let createdCwd = "";
		let heldCwds: string[] = [];
		const broadcasts: Array<{ channel: string; action: unknown }> = [];
		const ctx = {
			config: { scratchDir, worktreeDir },
			hostId: "h1",
			sessionStore: store,
			hub: {
				holdsOf: () => false,
				holdsInCwd: (cwd: string) => (heldCwds.includes(cwd) ? ["/s/running.jsonl"] : []),
				sessionIdByFile: () => undefined,
				release: () => {},
				createSession: async (opts: { cwd?: string }) => {
					createdCwd = opts.cwd ?? "";
					return { id: "s-wt-1", file: "/work/s-wt-1.jsonl", cwd: createdCwd };
				},
			},
			sessions: {
				publish: (channel: string, action: unknown) => broadcasts.push({ channel, action }),
			},
			touchSession: () => {},
		} as unknown as RpcContext;

		const created = await sessionHandlers.createSession(
			{ cwd: repo, worktree: { baseRef: "main" } },
			ctx,
			connection(),
		);
		expect(created.cwd).toBe(createdCwd);
		expect(createdCwd.startsWith(await realpath(worktreeDir).catch(() => worktreeDir))).toBe(true);
		expect(existsSync(createdCwd)).toBe(true);

		// 主项目表只存主仓库根目录，绝不混入 worktree 目录
		expect(store.listProjects().map((p) => p.path)).toEqual([realRepo]);
		const worktrees = store.listWorktrees(realRepo);
		expect(worktrees).toHaveLength(1);
		expect(worktrees[0]).toMatchObject({
			projectPath: realRepo,
			path: createdCwd,
			branch: "(detached)",
			baseRef: "main",
			baseCommit: headSha,
			managed: true,
		});
		expect(store.get("s-wt-1")?.projectPath).toBe(realRepo);

		// 有运行中会话占着该 worktree 时硬拒绝删除
		heldCwds = [createdCwd];
		await expect(
			sessionHandlers.removeWorktree({ path: createdCwd }, ctx, connection()),
		).rejects.toMatchObject({ code: "rejected" });
		heldCwds = [];

		// 无运行中会话后可正常删除，worktree 从活跃清单移除
		const afterRemove = await sessionHandlers.removeWorktree({ path: createdCwd }, ctx, connection());
		expect(afterRemove.worktrees).toEqual([]);
		expect(existsSync(createdCwd)).toBe(false);
		expect(broadcasts.some((b) => (b.action as { type?: string }).type === "sessions/worktreesChanged")).toBe(
			true,
		);
	});

	it("延迟建 worktree 后若 hub.createSession 失败会回滚新建的空 worktree", async () => {
		const repo = join(dir, "repo-rollback");
		const worktreeDir = join(dir, "worktrees-rollback");
		await mkdir(repo, { recursive: true });
		runGitSync(repo, ["init", "-b", "main"]);
		await writeFile(join(repo, "a.txt"), "1\n");
		runGitSync(repo, ["add", "."]);
		runGitSync(repo, ["commit", "-m", "init"]);

		let attemptedCwd = "";
		const ctx = {
			config: { scratchDir: join(dir, "scratch"), worktreeDir },
			hostId: "h1",
			sessionStore: store,
			hub: {
				createSession: async (opts: { cwd?: string }) => {
					attemptedCwd = opts.cwd ?? "";
					throw new Error("boom");
				},
			},
			sessions: { publish: () => {} },
		} as unknown as RpcContext;

		await expect(
			sessionHandlers.createSession({ cwd: repo, worktree: { baseRef: "main" } }, ctx, connection()),
		).rejects.toThrow("boom");
		expect(attemptedCwd.length).toBeGreaterThan(0);
		expect(existsSync(attemptedCwd)).toBe(false);
		expect(store.listWorktrees()).toEqual([]);
	});
});
