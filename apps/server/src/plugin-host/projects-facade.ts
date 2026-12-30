/**
 * 宿主插件的项目登记与 Git worktree 受控门面。
 *
 * 所有 Git 操作统一经 `git-worktree.ts`（底层走 `git-exec.ts`），删除前拦截运行中会话与
 * 主仓库根目录，并按插件清单权限（`projects` / `worktrees`）强制校验。
 */
import { realpath } from "node:fs/promises";
import {
	gitCreateWorktree,
	gitListWorktrees,
	gitMainWorktreeRoot,
	gitRemoveWorktree,
} from "../git-worktree.ts";
import { resolveProjectDirectory } from "../rpc/helpers.ts";
import type { SessionHub } from "../session-hub.ts";
import { isScratchDirectoryPath, type SessionStore } from "../session-store.ts";
import { PluginHostError, type PluginProjectsFacade, requirePluginPermission } from "./types.ts";

/** 构造项目/Worktree 门面所需的宿主依赖。 */
export interface PluginProjectsFacadeDeps {
	/** 会话与项目存储 */
	sessionStore: Pick<
		SessionStore,
		| "listProjects"
		| "getProject"
		| "upsertProject"
		| "removeProject"
		| "listWorktrees"
		| "getWorktreeByPath"
		| "upsertWorktree"
		| "markWorktreeRemoved"
	>;
	/** 会话调度中心（用于拦截运行中 worktree 的移除） */
	hub?: Pick<SessionHub, "holdsInCwd">;
	/** 托管 worktree 根目录 */
	worktreeDir?: string;
	/** 临时草稿目录 */
	scratchDir?: string;
	/** 项目列表变更广播 */
	publishProjects?: () => void;
	/** Worktree 列表变更广播 */
	publishWorktrees?: () => void;
}

/** 未注入项目门面时的安全空实现。 */
export const NOOP_PROJECTS_FACADE: PluginProjectsFacade = {
	listProjects: async () => [],
	registerProject: async () => {
		throw new PluginHostError("Projects facade is not configured on this host");
	},
	unregisterProject: async () => {
		throw new PluginHostError("Projects facade is not configured on this host");
	},
	listWorktrees: async () => [],
	createWorktree: async () => {
		throw new PluginHostError("Worktrees facade is not configured on this host");
	},
	removeWorktree: async () => {
		throw new PluginHostError("Worktrees facade is not configured on this host");
	},
};

/** 为指定插件构造受权限保护的项目与 Worktree 门面。 */
export function createPluginProjectsFacade(
	pluginId: string,
	permissions: ReadonlySet<string>,
	deps: PluginProjectsFacadeDeps,
): PluginProjectsFacade {
	const { sessionStore, hub, worktreeDir, scratchDir, publishProjects, publishWorktrees } = deps;

	return {
		listProjects: async () => {
			requirePluginPermission(pluginId, permissions, "projects", "worktrees");
			return sessionStore.listProjects();
		},
		registerProject: async (rawCwd, name) => {
			requirePluginPermission(pluginId, permissions, "projects");
			const cwd = await resolveProjectDirectory(rawCwd);
			if (isScratchDirectoryPath(cwd, scratchDir)) {
				throw new PluginHostError("Scratch directory cannot be added as a project");
			}
			const project = sessionStore.upsertProject(cwd, {
				hasName: name !== undefined,
				name,
			});
			publishProjects?.();
			return project;
		},
		unregisterProject: async (rawPath) => {
			requirePluginPermission(pluginId, permissions, "projects");
			let targetPath: string | undefined;
			if (sessionStore.getProject(rawPath) !== undefined) {
				targetPath = rawPath;
			} else {
				const real = await realpath(rawPath).catch(() => undefined);
				if (real !== undefined && sessionStore.getProject(real) !== undefined) {
					targetPath = real;
				}
			}
			if (targetPath === undefined) {
				throw new PluginHostError(`Project not found: ${rawPath}`);
			}
			sessionStore.removeProject(targetPath);
			publishProjects?.();
		},
		listWorktrees: async (rawProject) => {
			requirePluginPermission(pluginId, permissions, "worktrees", "projects");
			if (rawProject === undefined) {
				return sessionStore.listWorktrees();
			}
			const canonicalProject =
				sessionStore.getProject(rawProject)?.path ?? (await resolveProjectDirectory(rawProject));
			const entries = await gitListWorktrees(canonicalProject);
			let changed = false;
			for (const entry of entries) {
				if (entry.bare || entry.prunable) {
					continue;
				}
				const canonical = (await realpath(entry.path).catch(() => undefined)) ?? entry.path;
				if (canonical === canonicalProject || sessionStore.getWorktreeByPath(canonical) !== undefined) {
					continue;
				}
				sessionStore.upsertWorktree({
					projectPath: canonicalProject,
					path: canonical,
					branch: entry.branch ?? "(detached)",
					baseRef: entry.branch ?? "HEAD",
					baseCommit: entry.head,
					managed: false,
				});
				changed = true;
			}
			if (changed) {
				publishWorktrees?.();
			}
			return sessionStore.listWorktrees(canonicalProject);
		},
		createWorktree: async (rawProject, baseRef) => {
			requirePluginPermission(pluginId, permissions, "worktrees", "projects");
			if (worktreeDir === undefined || worktreeDir.length === 0) {
				throw new PluginHostError("Worktree directory is not configured on this host");
			}
			const resolvedDir = await resolveProjectDirectory(rawProject);
			if (isScratchDirectoryPath(resolvedDir, scratchDir)) {
				throw new PluginHostError("Worktree requires a project directory");
			}
			const mainRoot = (await gitMainWorktreeRoot(resolvedDir)) ?? resolvedDir;
			const created = await gitCreateWorktree({
				projectPath: mainRoot,
				worktreeDir,
				baseRef,
				isPathTaken: (candidate) => sessionStore.getWorktreeByPath(candidate) !== undefined,
			});
			const worktree = sessionStore.upsertWorktree({
				projectPath: mainRoot,
				path: created.path,
				branch: created.branch,
				baseRef: created.baseRef,
				baseCommit: created.baseCommit,
				managed: true,
			});
			sessionStore.upsertProject(mainRoot);
			publishProjects?.();
			publishWorktrees?.();
			return worktree;
		},
		removeWorktree: async (rawPath, options) => {
			requirePluginPermission(pluginId, permissions, "worktrees", "projects");
			const real = await realpath(rawPath).catch(() => undefined);
			const existing =
				sessionStore.getWorktreeByPath(rawPath) ??
				(real !== undefined ? sessionStore.getWorktreeByPath(real) : undefined);
			const targetPath = existing?.path ?? real ?? rawPath;
			if (hub !== undefined && hub.holdsInCwd(targetPath).length > 0) {
				throw new PluginHostError(`Worktree has a running session: ${targetPath}`);
			}
			const mainRoot =
				existing?.projectPath ?? (await gitMainWorktreeRoot(targetPath).catch(() => undefined));
			if (existing === undefined && mainRoot === undefined) {
				throw new PluginHostError(`Worktree not found: ${rawPath}`);
			}
			if (mainRoot !== undefined && mainRoot === targetPath) {
				throw new PluginHostError(`Cannot remove the main project checkout: ${targetPath}`);
			}
			const branchToDelete =
				options?.deleteBranch === true &&
				existing?.branch !== undefined &&
				existing.branch.length > 0 &&
				existing.branch !== "(detached)"
					? existing.branch
					: undefined;
			const result = await gitRemoveWorktree({
				path: targetPath,
				projectPath: mainRoot,
				force: options?.force === true,
				...(branchToDelete === undefined ? {} : { deleteBranch: branchToDelete }),
			});
			sessionStore.markWorktreeRemoved(targetPath);
			publishWorktrees?.();
			return result;
		},
	};
}
