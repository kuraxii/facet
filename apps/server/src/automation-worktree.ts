/**
 * 自动化运行的 per-run worktree：每次新建会话时为主项目建一条游离 HEAD worktree，
 * 会话建好后登记进 worktree 表并广播，供侧栏与设置页的 worktree 管理沿用。
 *
 * 只做自动化用到的那两步；登记与移除分别复用 `git-worktree` 与 `session-store` 的现有方法。
 */
import { isAcpLocator, sessionsChannelFor } from "@facet/protocol";
import { gitCreateWorktree, gitMainWorktreeRoot, gitRemoveWorktree } from "./git-worktree.ts";
import type { SessionStore } from "./session-store.ts";
import type { SessionsChannel } from "./sessions-channel.ts";

/** 一条已建出的自动化 worktree。 */
export interface AutomationWorktree {
	/** 所属主项目路径 */
	projectPath: string;
	/** 新建的 worktree 目录 */
	path: string;
	/** 检出分支名；游离 HEAD 为 `(detached)` 之类的标记 */
	branch: string;
	/** 基线引用 */
	baseRef: string;
	/** 基线提交 */
	baseCommit: string;
}

/** 自动化运行的 worktree 管理器；测试可用假实现。 */
export interface AutomationWorktreeManager {
	/** 为主项目新建一条 worktree；不是 Git 仓库或创建失败时抛错。 */
	create: (projectPath: string) => Promise<AutomationWorktree>;
	/** 会话建好后登记 worktree 与项目归属并广播。 */
	record: (worktree: AutomationWorktree, session: { id: string; file?: string }) => void;
	/** 会话没建起来时丢弃刚建的 worktree。 */
	discard: (worktree: AutomationWorktree) => Promise<void>;
}

/** 真实管理器的参数。 */
export interface AutomationWorktreeManagerOptions {
	/** 会话记录库 */
	sessionStore: SessionStore;
	/** Git worktree 托管目录 */
	worktreeDir: string;
	/** 本机 hostId，用于向清单通道广播 */
	hostId: string;
	/** 清单通道 */
	sessions: SessionsChannel;
}

/** 用会话记录库、宿主目录与清单通道构造 worktree 管理器。 */
export function createAutomationWorktreeManager(
	options: AutomationWorktreeManagerOptions,
): AutomationWorktreeManager {
	const { sessionStore, worktreeDir, hostId, sessions } = options;
	return {
		async create(projectPath: string): Promise<AutomationWorktree> {
			const mainRoot = (await gitMainWorktreeRoot(projectPath)) ?? projectPath;
			const created = await gitCreateWorktree({
				projectPath: mainRoot,
				worktreeDir,
				isPathTaken: (candidate) => sessionStore.getWorktreeByPath(candidate) !== undefined,
			});
			return { projectPath: mainRoot, ...created };
		},
		record(worktree, session) {
			sessionStore.upsertWorktree({
				projectPath: worktree.projectPath,
				path: worktree.path,
				branch: worktree.branch,
				baseRef: worktree.baseRef,
				baseCommit: worktree.baseCommit,
				managed: true,
			});
			sessionStore.upsertProject(worktree.projectPath);
			const recordId = session.file !== undefined && isAcpLocator(session.file) ? session.file : session.id;
			sessionStore.setSessionProject(recordId, worktree.projectPath);
			sessions.publish(sessionsChannelFor(hostId), {
				type: "sessions/projectsChanged",
				projects: sessionStore.listProjects(),
			});
			sessions.publish(sessionsChannelFor(hostId), {
				type: "sessions/worktreesChanged",
				worktrees: sessionStore.listWorktrees(),
			});
		},
		async discard(worktree) {
			await gitRemoveWorktree({
				path: worktree.path,
				projectPath: worktree.projectPath,
				force: true,
			}).catch(() => undefined);
		},
	};
}
