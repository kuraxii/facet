/**
 * 会话处理器与 Git worktree / 项目归属之间的编排辅助。
 *
 * 将 worktree 延迟创建、外部 worktree 发现与删除安全护栏拆出 `session-handlers.ts`，
 * 保持单个处理器文件粒度清晰。
 */
import { realpath } from "node:fs/promises";
import { isAcpLocator, type ProjectRecord, sessionsChannelFor, type WorktreeRecord } from "@facet/protocol";
import {
	gitCreateWorktree,
	gitListWorktrees,
	gitMainWorktreeRoot,
	gitRemoveWorktree,
} from "../../git-worktree.ts";
import { isScratchDirectoryPath } from "../../session-store.ts";
import { RequestError, type RpcContext } from "../context.ts";

/** 从记录库读出最新项目列表并广播给清单通道订阅端。 */
export function publishProjects(context: RpcContext): ProjectRecord[] {
	const projects = context.sessionStore.listProjects();
	if (context.hostId !== undefined) {
		context.sessions?.publish?.(sessionsChannelFor(context.hostId), {
			type: "sessions/projectsChanged",
			projects,
		});
	}
	return projects;
}

/** 从记录库读出最新 worktree 列表并广播给清单通道订阅端。 */
export function publishWorktrees(context: RpcContext): WorktreeRecord[] {
	const worktrees = context.sessionStore.listWorktrees();
	if (context.hostId !== undefined) {
		context.sessions?.publish?.(sessionsChannelFor(context.hostId), {
			type: "sessions/worktreesChanged",
			worktrees,
		});
	}
	return worktrees;
}

/** 从工作目录反查所属主项目路径（先查已登记 worktree，再看是否为已登记项目自身）。 */
export function resolveProjectPathForCwd(context: RpcContext, cwd: string): string | undefined {
	if (cwd.length === 0) {
		return undefined;
	}
	const worktree = context.sessionStore.getWorktreeByPath(cwd);
	if (worktree !== undefined) {
		return worktree.projectPath;
	}
	return context.sessionStore.getProject(cwd)?.path;
}

/** 扫描并补充登记用户通过命令行外部新建的 linked worktree（不重复建主项目）。 */
export async function syncExternalWorktrees(context: RpcContext, projectPath: string): Promise<boolean> {
	const entries = await gitListWorktrees(projectPath);
	let changed = false;
	for (const entry of entries) {
		if (entry.bare || entry.prunable) {
			continue;
		}
		const canonical = (await realpath(entry.path).catch(() => undefined)) ?? entry.path;
		if (canonical === projectPath) {
			continue;
		}
		if (context.sessionStore.getWorktreeByPath(canonical) !== undefined) {
			continue;
		}
		context.sessionStore.upsertWorktree({
			projectPath,
			path: canonical,
			branch: entry.branch ?? "(detached)",
			baseRef: entry.branch ?? "HEAD",
			baseCommit: entry.head,
			managed: false,
		});
		changed = true;
	}
	return changed;
}

/** `createSession` 为延迟创建 worktree 产出的准备信息。 */
export interface PendingCreatedWorktree {
	projectPath: string;
	path: string;
	branch: string;
	baseRef: string;
	baseCommit: string;
}

/** 校验并延迟新建一条游离 HEAD worktree，供首条消息建会话时落盘使用。 */
export async function prepareSessionWorktree(
	context: RpcContext,
	requestedCwd: string | undefined,
	baseRef: string | undefined,
): Promise<PendingCreatedWorktree> {
	if (requestedCwd === undefined || isScratchDirectoryPath(requestedCwd, context.config?.scratchDir)) {
		throw new RequestError("rejected", "Worktree requires a project directory");
	}
	const worktreeDir = context.config?.worktreeDir;
	if (worktreeDir === undefined || worktreeDir.length === 0) {
		throw new RequestError("rejected", "Worktree directory is not configured");
	}
	const mainRoot = (await gitMainWorktreeRoot(requestedCwd)) ?? requestedCwd;
	const createdWt = await gitCreateWorktree({
		projectPath: mainRoot,
		worktreeDir,
		baseRef,
		isPathTaken: (candidate) => context.sessionStore?.getWorktreeByPath(candidate) !== undefined,
	});
	return { projectPath: mainRoot, ...createdWt };
}

/** 会话创建成功后登记项目归属、worktree 元数据并向清单通道广播更新。 */
export async function recordSessionProjectAndWorktree(
	context: RpcContext,
	sessionCwd: string | undefined,
	created: { id: string; file: string | undefined },
	createdWorktree: PendingCreatedWorktree | undefined,
): Promise<void> {
	if (
		sessionCwd === undefined ||
		isScratchDirectoryPath(sessionCwd, context.config?.scratchDir) ||
		context.sessionStore === undefined
	) {
		return;
	}
	const recordId = created.file !== undefined && isAcpLocator(created.file) ? created.file : created.id;
	if (createdWorktree !== undefined) {
		context.sessionStore.upsertWorktree({
			projectPath: createdWorktree.projectPath,
			path: createdWorktree.path,
			branch: createdWorktree.branch,
			baseRef: createdWorktree.baseRef,
			baseCommit: createdWorktree.baseCommit,
			managed: true,
		});
		context.sessionStore.upsertProject(createdWorktree.projectPath);
		context.sessionStore.setSessionProject(recordId, createdWorktree.projectPath);
		publishProjects(context);
		publishWorktrees(context);
		return;
	}

	const existingWt = context.sessionStore.getWorktreeByPath(sessionCwd);
	if (existingWt !== undefined) {
		context.sessionStore.touchWorktree(existingWt.path);
		context.sessionStore.upsertProject(existingWt.projectPath);
		context.sessionStore.setSessionProject(recordId, existingWt.projectPath);
		publishProjects(context);
		publishWorktrees(context);
		return;
	}

	const mainRoot = await gitMainWorktreeRoot(sessionCwd).catch(() => undefined);
	if (mainRoot !== undefined && mainRoot !== sessionCwd) {
		const entries = await gitListWorktrees(mainRoot).catch(() => []);
		const matched = entries.find((item) => item.path === sessionCwd);
		context.sessionStore.upsertWorktree({
			projectPath: mainRoot,
			path: sessionCwd,
			branch: matched?.branch ?? "(detached)",
			baseRef: matched?.branch ?? "HEAD",
			baseCommit: matched?.head ?? "",
			managed: false,
		});
		context.sessionStore.upsertProject(mainRoot);
		context.sessionStore.setSessionProject(recordId, mainRoot);
		publishProjects(context);
		publishWorktrees(context);
		return;
	}

	context.sessionStore.upsertProject(sessionCwd);
	context.sessionStore.setSessionProject(recordId, sessionCwd);
	publishProjects(context);
}

/** 移除一条 worktree（先拦截运行中会话与主仓库根目录，再调 git 移除并软删除记录）。 */
export async function removeSessionWorktree(
	context: RpcContext,
	params: { path: string; force?: boolean; deleteBranch?: boolean },
): Promise<{ worktrees: WorktreeRecord[]; removedBranch?: string }> {
	const real = await realpath(params.path).catch(() => undefined);
	const existing =
		context.sessionStore.getWorktreeByPath(params.path) ??
		(real !== undefined ? context.sessionStore.getWorktreeByPath(real) : undefined);
	const targetPath = existing?.path ?? real ?? params.path;

	if (context.hub.holdsInCwd(targetPath).length > 0) {
		throw new RequestError("rejected", `Worktree has a running session: ${targetPath}`);
	}

	const mainRoot = existing?.projectPath ?? (await gitMainWorktreeRoot(targetPath).catch(() => undefined));
	if (existing === undefined && mainRoot === undefined) {
		throw new RequestError("rejected", `Worktree not found: ${params.path}`);
	}
	if (mainRoot !== undefined && mainRoot === targetPath) {
		throw new RequestError("rejected", `Cannot remove the main project checkout: ${targetPath}`);
	}

	const deleteBranch =
		params.deleteBranch === true && existing?.managed === true ? existing.createdBranch : undefined;
	const removed = await gitRemoveWorktree({
		path: targetPath,
		projectPath: mainRoot,
		force: params.force === true,
		deleteBranch,
	});
	context.sessionStore.markWorktreeRemoved(targetPath);
	const worktrees = publishWorktrees(context);
	return {
		worktrees,
		...(removed.removedBranch === undefined ? {} : { removedBranch: removed.removedBranch }),
	};
}
