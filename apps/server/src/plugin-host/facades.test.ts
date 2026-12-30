import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AutomationService } from "../automation-service.ts";
import { createPluginSessionsFacade } from "../plugin-sessions-facade.ts";
import { SessionStore } from "../session-store.ts";
import type { TerminalService } from "../terminals.ts";
import { createPluginAutomationsFacade } from "./automations-facade.ts";
import { createPluginHostUtilityFacade } from "./host-facade.ts";
import { createPluginProjectsFacade } from "./projects-facade.ts";
import { createPluginTerminalsFacade } from "./terminals-facade.ts";
import { PluginHostError } from "./types.ts";

const tempDirs: string[] = [];
const stores: SessionStore[] = [];

afterEach(async () => {
	for (const store of stores.splice(0)) {
		await store.close();
	}
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

function makeTempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	tempDirs.push(dir);
	return realpathSync(dir);
}

describe("plugin host facades & permission enforcement", () => {
	it("enforces projects/worktrees permissions and manages worktrees end-to-end", async () => {
		const dir = makeTempDir("facet-pf-wt-");
		const repoDir = makeTempDir("facet-pf-repo-");
		const worktreeDir = join(dir, "worktrees");

		execFileSync("git", ["init", "-b", "main"], { cwd: repoDir });
		execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir });
		execFileSync("git", ["config", "user.name", "Test User"], { cwd: repoDir });
		writeFileSync(join(repoDir, "README.md"), "hi\n");
		execFileSync("git", ["add", "README.md"], { cwd: repoDir });
		execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir });

		const sessionStore = await SessionStore.open({ file: join(dir, "session.db") });
		stores.push(sessionStore);

		// 无权限时拒绝调用
		const denied = createPluginProjectsFacade("demo", new Set(), { sessionStore, worktreeDir });
		await expect(denied.listProjects()).rejects.toThrow(PluginHostError);
		await expect(denied.createWorktree(repoDir)).rejects.toThrow("missing required permission");

		// 仅声明 worktrees 权限时可创建与移除 worktree，但不能登记/注销项目
		const wtOnly = createPluginProjectsFacade("demo", new Set(["worktrees"]), {
			sessionStore,
			worktreeDir,
			hub: { holdsInCwd: () => [] },
		});
		await expect(wtOnly.registerProject(repoDir)).rejects.toThrow("missing required permission 'projects'");
		const created = await wtOnly.createWorktree(repoDir, "main");
		expect(created.path.startsWith(worktreeDir)).toBe(true);
		const listed = await wtOnly.listWorktrees(repoDir);
		expect(listed.map((item) => item.path)).toContain(created.path);
		await wtOnly.removeWorktree(created.path);
		expect(sessionStore.listWorktrees(repoDir)).toEqual([]);

		// 声明 projects 权限时可登记与移除项目
		const full = createPluginProjectsFacade("demo", new Set(["projects"]), { sessionStore, worktreeDir });
		const proj = await full.registerProject(repoDir, "My Repo");
		expect(proj.name).toBe("My Repo");
		await full.unregisterProject(repoDir);
		expect(sessionStore.getProject(repoDir)).toBeUndefined();
	});

	it("enforces terminals permission and truncates tail output safely", async () => {
		const mockTerminals = {
			list: vi.fn(() => [
				{ id: "t1", title: "zsh", cwd: "/tmp", cols: 80, rows: 24, createdAt: 1, lastUsedAt: 1 },
			]),
			get: vi.fn(() => undefined),
			serialize: vi.fn(() => ({ text: `${"a".repeat(500)}TAIL_MARKER`, seq: 9, cols: 80, rows: 24 })),
			create: vi.fn(async () => ({
				id: "t2",
				title: "dev",
				cwd: "/tmp",
				cols: 80,
				rows: 24,
				createdAt: 2,
				lastUsedAt: 2,
			})),
			write: vi.fn(),
			kill: vi.fn(),
		} as unknown as Pick<TerminalService, "list" | "get" | "serialize" | "create" | "write" | "kill">;

		const denied = createPluginTerminalsFacade("demo", new Set(), mockTerminals);
		await expect(denied.list()).rejects.toThrow("missing required permission 'terminals'");

		const allowed = createPluginTerminalsFacade("demo", new Set(["terminals"]), mockTerminals);
		expect(await allowed.list()).toHaveLength(1);
		const out = await allowed.readOutput("t1", 300);
		expect(out.text.length).toBe(300);
		expect(out.text.endsWith("TAIL_MARKER")).toBe(true);
		await allowed.create({ title: "dev", cwd: "/tmp" });
		await allowed.write("t2", "ls\n");
		await allowed.kill("t2");
		expect(mockTerminals.write).toHaveBeenCalledWith("t2", "ls\n");
		expect(mockTerminals.kill).toHaveBeenCalledWith("t2");
	});

	it("enforces automations and host permissions", async () => {
		const mockAutomations = {
			listSummaries: vi.fn(() => []),
			listRuns: vi.fn(() => []),
			save: vi.fn(),
			remove: vi.fn(async () => {}),
			runNow: vi.fn(),
			cancelRun: vi.fn(() => true),
		} as unknown as Pick<
			AutomationService,
			"listSummaries" | "listRuns" | "save" | "remove" | "runNow" | "cancelRun"
		>;

		const deniedAuto = createPluginAutomationsFacade("demo", new Set(), mockAutomations);
		await expect(deniedAuto.list()).rejects.toThrow("missing required permission 'automations'");

		const allowedAuto = createPluginAutomationsFacade("demo", new Set(["automations"]), mockAutomations);
		expect(await allowedAuto.list()).toEqual([]);
		expect(await allowedAuto.cancelRun("r1")).toBe(true);

		const revealImpl = vi.fn(async () => {});
		const deniedHost = createPluginHostUtilityFacade("demo", new Set(), { revealImpl });
		expect((await deniedHost.listAgents())[0]?.id).toBe("pi");
		await expect(deniedHost.revealPath("/tmp")).rejects.toThrow("missing required permission 'host'");

		const allowedHost = createPluginHostUtilityFacade("demo", new Set(["host"]), { revealImpl });
		await allowedHost.revealPath("/tmp");
		expect(revealImpl).toHaveBeenCalledWith("/tmp");
	});

	it("supports waitForSessionIdle, getSessionStatus, and renameSession on sessions facade", async () => {
		let activity: "running" | "idle" = "running";
		let listener: ((frame: unknown) => void) | undefined;
		const hub = {
			statusOf: () => ({ activity, turnOutcome: undefined, pendingInput: 0, seenAt: 0 }),
			createSession: vi.fn(),
			openSession: vi.fn(),
			turnTicket: vi.fn(),
			withSession: vi.fn(),
			cancelPendingTurns: vi.fn(),
			hold: vi.fn(),
			agent: vi.fn(),
			subscribe: vi.fn(async (_ch: string, _since: unknown, sink: { send: (frame: unknown) => void }) => {
				listener = sink.send;
			}),
			unsubscribe: vi.fn(),
			renameSession: vi.fn(async () => {}),
		};
		const facade = createPluginSessionsFacade("demo", {
			sessionStore: {
				list: () => [],
				listByOwner: () => [],
				findByPath: () => undefined,
				ownedSessionFiles: () => [],
			},
			hub: hub as never,
			tiers: { of: () => ({ tier: "active", since: null }) },
			factory: { availableModels: async () => [] },
			deleteSessionFiles: async () => 0,
		});

		expect((await facade.getSessionStatus("/tmp/s1.jsonl")).activity).toBe("running");
		await facade.renameSession("/tmp/s1.jsonl", "Subtask 1");
		expect(hub.renameSession).toHaveBeenCalledWith("/tmp/s1.jsonl", "Subtask 1");

		const waitPromise = facade.waitForSessionIdle("s1", "/tmp/s1.jsonl", 5000);
		// 等待订阅挂上后模拟会话回到 idle
		await Promise.resolve();
		activity = "idle";
		listener?.({ type: "action" });
		const outcome = await waitPromise;
		expect(outcome.timedOut).toBe(false);
		expect(outcome.status.activity).toBe("idle");
		expect(hub.unsubscribe).toHaveBeenCalledTimes(1);
	});
});
