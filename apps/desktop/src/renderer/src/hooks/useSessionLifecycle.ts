/**
 * 会话与项目的生命周期。
 *
 * 这一层依赖连接结果（`connectEpoch` 变化就整份重取），不反向通知连接层。主机之间靠
 * 工作区整份挂载隔离：换一台主机时组件跟着换，这里没有「换主机」这个概念。
 */
import type { SessionClient } from "@facet/client-core";
import {
	type AgentAvailability,
	type ContextRef,
	type GitBranchesResult,
	type ImageBlock,
	PI_AGENT_ID,
	type ProjectRecord,
	type SessionStatus,
	type SessionSummary,
	type TextMention,
	type ThinkingLevel,
	trimTextWithMentions,
	type WorktreeRecord,
} from "@facet/protocol";
import { recentSessionCwds, resolveAgentSelection, samePath } from "@facet/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ScopedStorage } from "../local-storage.ts";
import type { HostWorkspaceSnapshot } from "../workspace-state.ts";

/** 工作区存储里上次选中会话与新建目录的键。 */
const ACTIVE_SESSION_KEY = "facet.session.activeFile";
const CREATE_CWD_KEY = "facet.session.createCwd";
const SELECTED_BACKEND_KEY = "facet.session.agentId";

const DEFAULT_BACKENDS: readonly AgentAvailability[] = [
	{ id: PI_AGENT_ID, kind: "pi", name: "Pi", available: true, enabled: true, builtIn: true },
];

function readStoredSessionPath(storage: ScopedStorage | undefined, key: string): string | undefined {
	const raw = storage?.getItem(key);
	return raw !== null && raw !== undefined && raw.length > 0 ? raw : undefined;
}

/** 打开类操作失败时的提示，带重试入口。 */
export interface SessionErrorNotice {
	/** 给界面看的事实 */
	readonly message: string;
	/** 再试一次同一个动作 */
	readonly retry: () => void;
}

/** 取出各会话此刻的状态，侧栏按会话文件路径索引。 */
function statusesOf(client: SessionClient): ReadonlyMap<string, SessionStatus> {
	return new Map(client.store.sessionList().map((entry) => [entry.summary.path, entry.status]));
}

/**
 * 两份状态是否一样。
 *
 * 状态是对象，引用比不出版本差别，得逐字段比：流式期间这里每帧都会走到，判不等就会把
 * 侧栏的 memo 打断，等于没做优化。
 */
function sameStatus(left: SessionStatus, right: SessionStatus): boolean {
	if (
		left.activity !== right.activity ||
		left.pendingInput !== right.pendingInput ||
		left.seenAt !== right.seenAt
	) {
		return false;
	}
	if (left.turnOutcome === undefined || right.turnOutcome === undefined) {
		return left.turnOutcome === right.turnOutcome;
	}
	return (
		left.turnOutcome.at === right.turnOutcome.at &&
		left.turnOutcome.outcome === right.turnOutcome.outcome &&
		left.turnOutcome.message === right.turnOutcome.message
	);
}

/** 两份状态表是否一样。内容没变时沿用旧的引用，下游的 memo 才不会被无谓地打断。 */
function sameStatuses(
	left: ReadonlyMap<string, SessionStatus>,
	right: ReadonlyMap<string, SessionStatus>,
): boolean {
	if (left.size !== right.size) {
		return false;
	}
	for (const [key, value] of right) {
		const current = left.get(key);
		if (current === undefined || !sameStatus(current, value)) {
			return false;
		}
	}
	return true;
}

/**
 * 启动时打开的会话：启动目录里最近更新的一条，没有则取全部会话里最近的一条。
 *
 * 远端主机没有「启动目录」这个概念（那是本机进程被拉起来时所在的目录），给空即按全部
 * 会话里最近的一条挑。
 */
export function pickStartupSession(
	sessions: readonly SessionSummary[],
	projectDir: string | undefined,
): SessionSummary | undefined {
	let scoped: SessionSummary | undefined;
	let newest: SessionSummary | undefined;
	for (const session of sessions) {
		if (newest === undefined || session.modified > newest.modified) {
			newest = session;
		}
		if (projectDir === undefined || !samePath(session.cwd, projectDir)) {
			continue;
		}
		if (scoped === undefined || session.modified > scoped.modified) {
			scoped = session;
		}
	}
	return scoped ?? newest;
}

/**
 * 连接就绪时先给的落点目录：启动目录里有会话就用它，否则取最近活动的那一个。
 *
 * 目录来自会话清单本身，不再查项目清单；一个会话都没有时为空，界面据此不给「新建会话」的
 * 入口。
 */
function pickFirstCwd(
	sessions: readonly SessionSummary[],
	launchDir: string | undefined,
): string | undefined {
	const directories = recentSessionCwds(sessions);
	if (launchDir !== undefined && directories.some((directory) => samePath(directory, launchDir))) {
		return launchDir;
	}
	return directories[0];
}

/** 远端主机这一侧此刻的全部会话摘要。 */
function summariesOf(client: SessionClient): readonly SessionSummary[] {
	return client.store.sessionList().map((entry) => entry.summary);
}

/** 两份项目列表是否完全一致，避免 store 广播无关事件时引发重绘。 */
function sameProjects(left: readonly ProjectRecord[], right: readonly ProjectRecord[]): boolean {
	if (left.length !== right.length) {
		return false;
	}
	return left.every(
		(item, index) =>
			item.path === right[index]?.path &&
			item.name === right[index]?.name &&
			item.lastUsedAt === right[index]?.lastUsedAt,
	);
}

/** 优先读取主机 SQLite 持久化的项目清单；尚未取回（或老版本主机）时退回会话目录推导。 */
function resolveProjectsFromClient(client: SessionClient): {
	loaded: boolean;
	projects: readonly ProjectRecord[];
	directories: readonly string[];
} {
	if (client.store.hasLoadedProjects()) {
		const list = client.store.projectList();
		return {
			loaded: true,
			projects: list,
			directories: list.map((item) => item.path),
		};
	}
	const fallbackDirs = recentSessionCwds(summariesOf(client));
	return {
		loaded: false,
		projects: fallbackDirs.map((path) => ({ path, name: undefined, createdAt: 0, lastUsedAt: 0 })),
		directories: fallbackDirs,
	};
}

export interface SessionLifecycleOptions {
	/** 会话客户端 */
	client: SessionClient;
	/** 第几次连接就绪；变化即整份重取 */
	connectEpoch: number;
	/** 启动目录，用来挑启动时打开的会话；远端主机没有这一项 */
	projectDir: string | undefined;
	/** 这台主机上一次离开时的选中会话与落地目录；切回来时从这里接着显示 */
	snapshot?: HostWorkspaceSnapshot;
	/** 按主机端点隔离的持久化存储，用于跨重启恢复选中会话与新建目录 */
	storage?: ScopedStorage;
	/** 外部路由指定的当前目标会话文件；切换目标主机时据此打开对应会话 */
	targetFile?: string | undefined;
	/** 活跃会话文件变更时同步回外层 `(endpoint, file)` 目标路由 */
	onActiveFileChange?: (file: string | undefined) => void;
	/** 打开会话之后的收尾，例如把标签摆到主区域 */
	onSessionOpened?: (file: string) => void;
	/** 删掉会话之后的收尾，例如清掉相关标签与滚动位置 */
	onSessionRemoved?: (path: string) => void;
	/** 会话被回收或冷打开前通知外层清理其内存工作区状态 */
	onSessionReleased?: (path: string) => void;
}

/** 新建会话时的可选初始配置。 */
export interface CreateSessionOptions {
	/** 发送前选定的 Pi 模型 */
	model?: { provider: string; id: string };
	/** 发送前选定的思考档位 */
	thinkingLevel?: ThinkingLevel;
	/** 发送前选定的 ACP 会话模式 */
	acpModeId?: string;
	/** 发送前选定的 ACP 动态配置项（如模型、思考强度） */
	acpConfig?: Readonly<Record<string, string>>;
	/** 随首条消息一起发送的图片附件 */
	images?: readonly ImageBlock[];
	/** 随首条消息一起发送的结构化上下文引用 */
	refs?: readonly ContextRef[];
	/** 首条消息正文里与 `refs` 绑定的内联偏移区间 */
	mentions?: readonly TextMention[];
	/** 可选的 worktree 基线引用；设置后由服务端在创建会话时切出独立 worktree */
	worktreeBaseRef?: string;
}

export interface SessionLifecycle {
	/** 主机可用的代理后端列表 */
	agents: readonly AgentAvailability[];
	/** 侧栏当前选中的后端标识（仅控制侧栏列表与新建会话归属） */
	selectedAgentId: string;
	/** 各会话的活动状态，侧栏行首的状态点用它 */
	statuses: ReadonlyMap<string, SessionStatus>;
	/** 当前打开的会话文件 */
	activeFile: string | undefined;
	/** 已登记的项目列表（含别名与无会话项目）；未加载完时由会话目录兜底 */
	projects: readonly ProjectRecord[];
	/** 已关联的 Git worktree 清单 */
	worktrees: readonly WorktreeRecord[];
	/** 主机持久化的项目清单是否已取回 */
	projectsLoaded: boolean;
	/** 可选项目路径，最近在前；引导页选择器与终端启动目录都用它 */
	directories: readonly string[];
	/** 新建会话落在哪个目录 */
	createCwd: string;
	/** 打开类操作失败时的提示 */
	sessionError: SessionErrorNotice | undefined;
	/** 登记或刷新一个项目目录 */
	addProject: (cwd: string, name?: string) => Promise<ProjectRecord>;
	/** 修改项目展示名 */
	renameProject: (path: string, name: string | undefined) => Promise<ProjectRecord>;
	/** 从项目清单移除（不动磁盘文件与历史会话） */
	removeProject: (path: string) => Promise<void>;
	/** 拉一次 worktree 清单 */
	refreshWorktrees: () => Promise<readonly WorktreeRecord[] | undefined>;
	/** 获取指定目录的本地分支清单与 dirty 状态 */
	gitBranches: (cwd: string) => Promise<GitBranchesResult>;
	/** 切换本地分支 */
	gitCheckout: (cwd: string, branch: string) => Promise<void>;
	/** 移除一个 worktree（可选强制移除有未提交改动的 worktree） */
	removeWorktree: (path: string, force?: boolean) => Promise<void>;
	/** 拉一次会话清单 */
	refreshSessions: () => Promise<readonly SessionSummary[] | undefined>;
	/** 刷新代理后端可用性清单 */
	refreshAgents: () => Promise<readonly AgentAvailability[] | undefined>;
	/** 切换侧栏当前浏览与新建会话的代理后端（不影响右侧正打开的会话） */
	selectAgent: (agentId: string) => void;
	/** 打开一个会话；已经缓存过的直接切过去 */
	openSession: (path: string) => void;
	/** 新建会话；传入 initialPrompt 时在会话创建完成后自动发送首条消息，返回是否成功创建 */
	createSession: (cwd: string, initialPrompt?: string, options?: CreateSessionOptions) => Promise<boolean>;
	/** 侧栏与搜索用的稳定回调：直接选会话 */
	selectSession: (path: string) => void;
	/** 侧栏用的稳定回调：记下目录并新建会话 */
	createSessionAt: (cwd: string) => void;
	/** 会话改名 */
	renameSession: (path: string, name: string | undefined) => Promise<void>;
	/** 删除会话 */
	deleteSession: (path: string) => Promise<void>;
	/** 在系统里打开会话所在的工作目录 */
	revealSessionFolder: (cwd: string) => Promise<void>;
	/** 改新建会话的落地目录 */
	setCreateCwd: (cwd: string) => void;
	/** 打开类操作失败就用它摆提示 */
	setSessionError: (notice: SessionErrorNotice | undefined) => void;
	/** 跑一次会话切换类操作：只采用最后一次的结果，失败留下带重试的提示 */
	runSessionAction: (
		action: () => Promise<string | undefined>,
		onDone?: (file: string | undefined) => void,
		actionOptions?: { refresh?: boolean },
	) => void;
	/** 丢掉当前会话：续订回不来时用 */
	resetActive: () => void;
}

function sameWorktrees(a: readonly WorktreeRecord[], b: readonly WorktreeRecord[]): boolean {
	if (a.length !== b.length) {
		return false;
	}
	for (let i = 0; i < a.length; i += 1) {
		const left = a[i];
		const right = b[i];
		if (
			left?.id !== right?.id ||
			left?.path !== right?.path ||
			left?.projectPath !== right?.projectPath ||
			left?.branch !== right?.branch ||
			left?.baseRef !== right?.baseRef ||
			left?.lastUsedAt !== right?.lastUsedAt ||
			left?.managed !== right?.managed
		) {
			return false;
		}
	}
	return true;
}

export function useSessionLifecycle(options: SessionLifecycleOptions): SessionLifecycle {
	const {
		client,
		connectEpoch,
		projectDir,
		snapshot,
		storage,
		targetFile,
		onActiveFileChange,
		onSessionOpened,
		onSessionRemoved,
		onSessionReleased,
	} = options;
	const onSessionReleasedRef = useRef(onSessionReleased);
	onSessionReleasedRef.current = onSessionReleased;
	/** 已切入后台、等待空闲后进入保留倒计时的会话集合 */
	const backgroundedRef = useRef(new Set<string>());
	/** 已安排 `closeSession` 保留计时器的会话集合，避免重复重置计时器 */
	const scheduledCloseRef = useRef(new Set<string>());
	const prevActiveFileRef = useRef<string | undefined>(undefined);
	/**
	 * 打开过的目录，最近在前。
	 *
	 * 只留目录而不是整份清单：侧栏与主区标题都读 `useMultiHostInbox` 那一份投影，这里再存一份
	 * 摘要就变成两份投影——协议新增字段时漏一处，界面就会一半新一半旧。这份目录是唯一还需要
	 * 会话列表的地方（引导页与终端启动目录），所以直接由清单现算成它。
	 */
	const initialProjects = resolveProjectsFromClient(client);
	const [projects, setProjects] = useState<readonly ProjectRecord[]>(initialProjects.projects);
	const [worktrees, setWorktrees] = useState<readonly WorktreeRecord[]>(() => client.store.worktreeList());
	const [projectsLoaded, setProjectsLoaded] = useState<boolean>(initialProjects.loaded);
	const directories = projects.map((item) => item.path);
	const [agents, setBackends] = useState<readonly AgentAvailability[]>(DEFAULT_BACKENDS);
	const [selectedAgentId, setSelectedBackendId] = useState<string>(
		() => readStoredSessionPath(storage, SELECTED_BACKEND_KEY) ?? PI_AGENT_ID,
	);
	const [statuses, setStatuses] = useState<ReadonlyMap<string, SessionStatus>>(() => statusesOf(client));
	const [activeFile, setActiveFile] = useState<string | undefined>(
		() =>
			targetFile ??
			snapshot?.activeSessionFile ??
			client.current?.snapshot.file ??
			readStoredSessionPath(storage, ACTIVE_SESSION_KEY),
	);
	const onActiveFileChangeRef = useRef(onActiveFileChange);
	onActiveFileChangeRef.current = onActiveFileChange;
	const commitActiveFile = useCallback((file: string | undefined) => {
		setActiveFile(file);
		onActiveFileChangeRef.current?.(file);
	}, []);
	/** 新建会话落在哪个目录：一个会话都没有时为空，界面据此不给「新建会话」的入口 */
	const [createCwd, setCreateCwd] = useState<string>(
		() => snapshot?.createCwd ?? readStoredSessionPath(storage, CREATE_CWD_KEY) ?? projectDir ?? "",
	);
	/** 新建目录是否已经由用户或会话清单定下来，定下来之后不再自动改 */
	const createCwdChosen = useRef(createCwd.length > 0);
	/** 启动恢复时优先找回上次选中的会话路径 */
	const preferredStartupFile = useRef<string | undefined>(
		snapshot?.activeSessionFile ?? readStoredSessionPath(storage, ACTIVE_SESSION_KEY),
	);

	// 选中会话与落地目录既写回内存快照也落到该主机的工作区存储，切主机与重启都能恢复
	useEffect(() => {
		if (snapshot !== undefined) {
			snapshot.activeSessionFile = activeFile;
			snapshot.createCwd = createCwd.length > 0 ? createCwd : undefined;
		}
		if (storage !== undefined) {
			if (activeFile !== undefined && activeFile.length > 0) {
				storage.setItem(ACTIVE_SESSION_KEY, activeFile);
			} else {
				storage.removeItem(ACTIVE_SESSION_KEY);
			}
			if (createCwd.length > 0) {
				storage.setItem(CREATE_CWD_KEY, createCwd);
			} else {
				storage.removeItem(CREATE_CWD_KEY);
			}
			storage.setItem(SELECTED_BACKEND_KEY, selectedAgentId);
		}
	}, [snapshot, storage, activeFile, createCwd, selectedAgentId]);
	const [sessionError, setSessionError] = useState<SessionErrorNotice | undefined>(undefined);
	const listSeq = useRef(0);
	/** 会话切换的序号，只有最后一次选择的结果会落到界面上 */
	const switchSeq = useRef(0);
	/** 启动时挑一个会话打开，只做一次 */
	const started = useRef(false);

	/**
	 * 拉一次全部会话。
	 *
	 * 平时靠主机推来的清单，这里用于启动、重连与用户手动刷新；清单通道补齐缺口时也会走
	 * 这条路。并发调用只采用最后一次的结果，避免旧结果覆盖新结果。
	 */
	const refreshSessions = useCallback(async (): Promise<readonly SessionSummary[] | undefined> => {
		listSeq.current += 1;
		const seq = listSeq.current;
		try {
			const [pool] = await Promise.all([
				client.refreshSessionList(),
				client.refreshProjects().catch(() => undefined),
				client.refreshWorktrees().catch(() => undefined),
			]);
			if (seq === listSeq.current) {
				const resolved = resolveProjectsFromClient(client);
				setProjectsLoaded(resolved.loaded);
				setProjects((current) => (sameProjects(current, resolved.projects) ? current : resolved.projects));
				const nextWorktrees = client.store.worktreeList();
				setWorktrees((current) => (sameWorktrees(current, nextWorktrees) ? current : nextWorktrees));
				const nextStatuses = statusesOf(client);
				setStatuses((current) => (sameStatuses(current, nextStatuses) ? current : nextStatuses));
			}
			return pool;
		} catch {
			// 列表刷新失败时保留已显示的会话，其他项目的历史不因此消失
			return undefined;
		}
	}, [client]);

	const prevClientRef = useRef(client);
	/** 正在冷打开的目标文件，避免立即写入 `activeFile` 后又被 `targetFile` effect 重复触发一次打开 */
	const inFlightOpenRef = useRef<{ client: SessionClient; file: string } | undefined>(undefined);
	// 同一工作区不重挂并切换目标主机 client 时，同步新主机的清单、偏好与活跃会话
	useEffect(() => {
		if (prevClientRef.current === client) {
			return;
		}
		prevClientRef.current = client;
		inFlightOpenRef.current = undefined;
		started.current = false;
		switchSeq.current += 1;
		setSessionError(undefined);
		const resolved = resolveProjectsFromClient(client);
		setProjectsLoaded(resolved.loaded);
		setProjects(resolved.projects);
		setWorktrees(client.store.worktreeList());
		setStatuses(statusesOf(client));
		setSelectedBackendId(readStoredSessionPath(storage, SELECTED_BACKEND_KEY) ?? PI_AGENT_ID);
		const nextCwd = snapshot?.createCwd ?? readStoredSessionPath(storage, CREATE_CWD_KEY) ?? projectDir ?? "";
		createCwdChosen.current = nextCwd.length > 0;
		setCreateCwd(nextCwd);
		const nextFile = targetFile ?? snapshot?.activeSessionFile ?? client.current?.snapshot.file;
		setActiveFile(nextFile);
		preferredStartupFile.current = nextFile;
	}, [client, projectDir, snapshot, storage, targetFile]);

	// 主机推来清单变化时侧栏与项目列表跟着变，别的端新建、改名或删除这边立刻看到
	useEffect(
		() =>
			client.store.subscribe(() => {
				const resolved = resolveProjectsFromClient(client);
				setProjectsLoaded(resolved.loaded);
				setProjects((current) => (sameProjects(current, resolved.projects) ? current : resolved.projects));
				const nextWorktrees = client.store.worktreeList();
				setWorktrees((current) => (sameWorktrees(current, nextWorktrees) ? current : nextWorktrees));
				// 流式期间每帧都会走到这里，状态没变就不换引用，侧栏因此不必重渲染
				const nextStatuses = statusesOf(client);
				setStatuses((current) => (sameStatuses(current, nextStatuses) ? current : nextStatuses));
			}),
		[client],
	);

	/** 拉一次代理后端列表，并校对当前选中后端仍然有效。 */
	const refreshAgents = useCallback(async (): Promise<readonly AgentAvailability[] | undefined> => {
		try {
			const res = await client.listAgents();
			setBackends(res.agents);
			setSelectedBackendId((current) => resolveAgentSelection(res.agents, current));
			return res.agents;
		} catch {
			return undefined;
		}
	}, [client]);

	const selectAgent = useCallback((agentId: string) => {
		setSelectedBackendId(agentId);
	}, []);

	/**
	 * 连接就绪：重取会话；启动那一次再挑一个会话打开。
	 *
	 * 重连之后不自动开新会话，屏幕上那个由链路续订。切回一台在后台连着的主机时，会话
	 * 客户端里那个会话还开着，这里不再去挑「启动会话」把它顶掉。
	 */
	const openSessionRef = useRef<(path: string) => void>(() => undefined);
	useEffect(() => {
		if (connectEpoch === 0) {
			return;
		}
		let cancelled = false;
		// 已知目标会话时立刻并发打开，不阻塞在 `refreshSessions()` 网络往返之后
		if (targetFile !== undefined) {
			const inFlight =
				inFlightOpenRef.current?.client === client && inFlightOpenRef.current.file === targetFile;
			if (!inFlight) {
				if (client.current?.snapshot.file !== targetFile) {
					openSessionRef.current(targetFile);
				} else {
					if (!started.current) {
						commitActiveFile(targetFile);
					}
					if (document.hasFocus()) {
						void client.markSessionsSeen([targetFile]).catch(() => undefined);
					}
				}
			}
			started.current = true;
		}
		void (async () => {
			void refreshAgents();
			const pool = (await refreshSessions()) ?? [];
			if (cancelled) {
				return;
			}
			// 还没有选过落地目录时按会话清单定一个：远端主机没有本机启动目录可退
			if (!createCwdChosen.current) {
				const first = pickFirstCwd(pool, projectDir) ?? client.store.projectList()[0]?.path;
				if (first !== undefined) {
					createCwdChosen.current = true;
					setCreateCwd(first);
				}
			}
			if (started.current) {
				return;
			}
			started.current = true;
			// 已经有开着的会话（切回保活主机）：屏幕上的那个由它自己继续
			if (client.current !== undefined) {
				const currentFile = client.current.snapshot.file;
				commitActiveFile(currentFile);
				if (currentFile !== undefined && document.hasFocus()) {
					void client.markSessionsSeen([currentFile]).catch(() => undefined);
				}
				return;
			}
			// 优先恢复上次在该主机打开的会话；文件已被删掉再退回 pickStartupSession
			const savedPath = preferredStartupFile.current;
			const restored = savedPath === undefined ? undefined : pool.find((item) => item.path === savedPath);
			const target = restored ?? pickStartupSession(pool, projectDir);
			if (target !== undefined) {
				openSessionRef.current(target.path);
			} else {
				// 没有任何历史会话可打开时清掉残留路径，落在空态新建引导页
				commitActiveFile(undefined);
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [client, connectEpoch, projectDir, refreshAgents, refreshSessions, commitActiveFile, targetFile]);

	/**
	 * 跑一次会话切换类操作。
	 *
	 * 只采用最后一次选择的文件：后发起的操作会推进序号，先前那次的成功或失败都不再落到
	 * 界面上。失败留下带重试的提示，成功则清掉旧提示并刷新列表。
	 */
	const executeSessionAction = useCallback(
		async (
			action: () => Promise<string | undefined>,
			onDone?: (file: string | undefined) => void,
			actionOptions: { refresh?: boolean } = {},
		): Promise<boolean> => {
			switchSeq.current += 1;
			const seq = switchSeq.current;
			try {
				const file = await action();
				if (seq !== switchSeq.current) {
					return false;
				}
				onDone?.(file);
				commitActiveFile(file);
				setSessionError(undefined);
				if (actionOptions.refresh !== false) {
					await refreshSessions();
				}
				return true;
			} catch (error) {
				if (seq !== switchSeq.current) {
					return false;
				}
				setSessionError({
					message: error instanceof Error ? error.message : String(error),
					retry: () => void executeSessionAction(action, onDone, actionOptions),
				});
				return false;
			}
		},
		[commitActiveFile, refreshSessions],
	);

	const runSessionAction = useCallback(
		(
			action: () => Promise<string | undefined>,
			onDone?: (file: string | undefined) => void,
			actionOptions: { refresh?: boolean } = {},
		) => {
			void executeSessionAction(action, onDone, actionOptions);
		},
		[executeSessionAction],
	);

	useEffect(() => {
		return client.onSessionReleased((releasedFile) => {
			backgroundedRef.current.delete(releasedFile);
			scheduledCloseRef.current.delete(releasedFile);
			onSessionReleasedRef.current?.(releasedFile);
		});
	}, [client]);

	// 切走会话时记入后台集合；重回某个会话则撤销它的待回收安排
	useEffect(() => {
		const prev = prevActiveFileRef.current;
		prevActiveFileRef.current = activeFile;
		if (prev !== undefined && prev !== activeFile) {
			backgroundedRef.current.add(prev);
		}
		if (activeFile !== undefined) {
			backgroundedRef.current.delete(activeFile);
			scheduledCloseRef.current.delete(activeFile);
		}
	}, [activeFile]);

	// 后台会话处于空闲态时启用保留计时器：超期后由客户端释放订阅并允许服务端回收
	useEffect(() => {
		for (const bgFile of [...backgroundedRef.current]) {
			if (bgFile === activeFile || !client.hasSession(bgFile)) {
				backgroundedRef.current.delete(bgFile);
				scheduledCloseRef.current.delete(bgFile);
				continue;
			}
			const activity = statuses.get(bgFile)?.activity ?? "idle";
			if (activity === "idle" && !scheduledCloseRef.current.has(bgFile)) {
				scheduledCloseRef.current.add(bgFile);
				client.closeSession(bgFile);
			}
		}
	}, [activeFile, client, statuses]);

	const openSession = useCallback(
		(path: string) => {
			const cached = client.hasSession(path);
			if (cached) {
				inFlightOpenRef.current = undefined;
				// 取消还在排队的打开结果，并让队列最后落回这个缓存会话
				switchSeq.current += 1;
				const opened = client.activateSession(path);
				if (opened !== undefined) {
					onSessionOpened?.(path);
					commitActiveFile(path);
					setSessionError(undefined);
				}
				void client.switchSession(path).catch(() => undefined);
				void client.markSessionsSeen([path]).catch(() => undefined);
				return;
			}
			if (inFlightOpenRef.current?.client === client && inFlightOpenRef.current.file === path) {
				return;
			}
			inFlightOpenRef.current = { client, file: path };
			// 立刻同步目标会话标识，让侧栏选中态与主区装载态同步切换
			commitActiveFile(path);
			setSessionError(undefined);
			// 非缓存冷打开（首次打开或此前已被回收）确保没有任何残留的内存工作区状态
			onSessionReleasedRef.current?.(path);
			runSessionAction(
				async () => {
					try {
						await client.switchSession(path);
						return path;
					} finally {
						if (inFlightOpenRef.current?.client === client && inFlightOpenRef.current.file === path) {
							inFlightOpenRef.current = undefined;
						}
					}
				},
				(file) => {
					if (file === undefined || client.current === undefined) {
						return;
					}
					onSessionOpened?.(file);
					// 未缓存会话首次打开完成后同步记已读，避免后台结束的绿点/红点不消退
					void client.markSessionsSeen([file]).catch(() => undefined);
				},
			);
		},
		[client, commitActiveFile, onSessionOpened, runSessionAction],
	);
	openSessionRef.current = openSession;

	/** 新建会话：Pi 默认模型与思考档位交给 pi；ACP 后端由选中的 agentId 决定。 */
	const createSession = useCallback(
		async (cwd: string, initialPrompt?: string, options?: CreateSessionOptions): Promise<boolean> => {
			const normalizedCwd = cwd.length > 0 ? cwd : undefined;
			return await executeSessionAction(
				async () => {
					const opened = await client.createSession({
						...(normalizedCwd !== undefined ? { cwd: normalizedCwd } : {}),
						...(selectedAgentId === PI_AGENT_ID ? {} : { agentId: selectedAgentId }),
						...(options?.worktreeBaseRef !== undefined
							? { worktree: { baseRef: options.worktreeBaseRef } }
							: {}),
					});
					return opened.file;
				},
				(file) => {
					if (file === undefined || client.current === undefined) {
						return;
					}
					onSessionOpened?.(file);
					if (options?.model !== undefined) {
						client.setModel(options.model);
					}
					if (options?.thinkingLevel !== undefined) {
						client.setThinkingLevel(options.thinkingLevel);
					}
					if (options?.acpModeId !== undefined) {
						client.setAcpMode(options.acpModeId);
					}
					if (options?.acpConfig !== undefined) {
						for (const [configId, configValue] of Object.entries(options.acpConfig)) {
							client.setAcpConfigOption(configId, configValue);
						}
					}
					const trimmed = trimTextWithMentions(initialPrompt ?? "", options?.mentions);
					const images = options?.images;
					const refs = options?.refs;
					if (
						trimmed.text.length > 0 ||
						(images !== undefined && images.length > 0) ||
						(refs !== undefined && refs.length > 0)
					) {
						client.send(trimmed.text, {
							...(images !== undefined && images.length > 0 ? { images: [...images] } : {}),
							...(refs !== undefined && refs.length > 0 ? { refs: [...refs] } : {}),
							...(trimmed.mentions.length > 0 ? { mentions: trimmed.mentions } : {}),
						});
					}
				},
			);
		},
		[client, executeSessionAction, onSessionOpened, selectedAgentId],
	);

	/**
	 * 侧栏与搜索要的回调。
	 *
	 * 它们依赖的会话操作会随依赖变化换引用，直接用会让侧栏的 memo 每帧失效；这里经 ref
	 * 转一层，侧栏拿到的始终是同一个函数。
	 */
	const createSessionRef = useRef(createSession);
	createSessionRef.current = createSession;
	const selectSession = useCallback((path: string) => void openSessionRef.current(path), []);
	/** 记下用户选的落地目录：定下来之后不再被项目清单自动改掉 */
	const chooseCreateCwd = useCallback((cwd: string) => {
		createCwdChosen.current = true;
		setCreateCwd(cwd);
	}, []);
	const createSessionAt = useCallback(
		(cwd: string) => {
			chooseCreateCwd(cwd);
			void createSessionRef.current(cwd);
		},
		[chooseCreateCwd],
	);

	/** 会话改名。改的是当前会话时名字会随会话状态一起推过来，列表在这里重拉一次。 */
	const renameSession = useCallback(
		async (path: string, name: string | undefined) => {
			await client.renameSession(path, name);
			await refreshSessions();
		},
		[client, refreshSessions],
	);

	/**
	 * 删除会话。
	 *
	 * 删的是当前打开的会话时，连接会连带释放，界面回到没有会话的状态，再重新拉起一个
	 * 可用的会话或落到空状态页。
	 */
	const deleteSession = useCallback(
		async (path: string) => {
			await client.deleteSession(path);
			onSessionRemoved?.(path);
			const pool = (await refreshSessions()) ?? [];
			if (activeFile !== path) {
				return;
			}
			commitActiveFile(undefined);
			// 还有别的会话就切过去，一个都不剩时留在空状态页
			const next = pickStartupSession(pool, projectDir);
			if (next !== undefined) {
				openSessionRef.current(next.path);
			}
		},
		[activeFile, client, commitActiveFile, onSessionRemoved, projectDir, refreshSessions],
	);

	const revealSessionFolder = useCallback(
		async (cwd: string) => {
			await client.revealPath(cwd);
		},
		[client],
	);

	const addProject = useCallback(
		async (cwd: string, name?: string): Promise<ProjectRecord> => {
			return await client.addProject(cwd, name);
		},
		[client],
	);

	const renameProject = useCallback(
		async (path: string, name: string | undefined): Promise<ProjectRecord> => {
			return await client.renameProject(path, name);
		},
		[client],
	);

	const removeProject = useCallback(
		async (path: string): Promise<void> => {
			await client.removeProject(path);
		},
		[client],
	);

	const refreshWorktrees = useCallback(async (): Promise<readonly WorktreeRecord[] | undefined> => {
		try {
			return await client.refreshWorktrees();
		} catch {
			return undefined;
		}
	}, [client]);

	const gitBranches = useCallback(
		async (cwd: string): Promise<GitBranchesResult> => {
			return await client.gitBranches(cwd);
		},
		[client],
	);

	const gitCheckout = useCallback(
		async (cwd: string, branch: string): Promise<void> => {
			await client.gitCheckout(cwd, branch);
		},
		[client],
	);

	const removeWorktree = useCallback(
		async (path: string, force = false): Promise<void> => {
			await client.removeWorktree(path, force ? { force: true } : undefined);
			await refreshWorktrees();
		},
		[client, refreshWorktrees],
	);

	/** 丢掉当前会话：续订回不来时连订阅一起放掉，界面回到没有会话的状态。 */
	const resetActive = useCallback(() => {
		backgroundedRef.current.clear();
		scheduledCloseRef.current.clear();
		onSessionReleasedRef.current?.("");
		void client.release().catch(() => undefined);
		commitActiveFile(undefined);
	}, [client, commitActiveFile]);

	return {
		agents,
		selectedAgentId,
		statuses,
		activeFile,
		projects,
		worktrees,
		projectsLoaded,
		directories,
		createCwd,
		sessionError,
		addProject,
		renameProject,
		removeProject,
		refreshWorktrees,
		gitBranches,
		gitCheckout,
		removeWorktree,
		refreshSessions,
		refreshAgents,
		selectAgent,
		openSession,
		createSession,
		selectSession,
		createSessionAt,
		renameSession,
		deleteSession,
		revealSessionFolder,
		setSessionError,
		setCreateCwd: chooseCreateCwd,
		runSessionAction,
		resetActive,
	};
}
