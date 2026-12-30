/**
 * 会话域的请求处理器。
 *
 * 每个处理器只拿到已经校验过的参数与主机上下文，不做形状检查：参数由
 * `generated/checks.ts` 的契约在网关里挡过一道，这里只处理语义。
 */
import { realpath } from "node:fs/promises";
import { cloneAgentBranchEntries, normalizeProjectPath } from "@facet/agent";
import {
	type Channel,
	isAcpLocator,
	PI_AGENT_ID,
	parseChannel,
	type RequestParams,
	type RequestResults,
} from "@facet/protocol";
import { gitRemoveWorktree } from "../../git-worktree.ts";
import { type ArchiveTargets, archiveSessionRecord } from "../../session-archive.ts";
import { normalizeFile } from "../../session-hub/types.ts";
import { isScratchDirectoryPath, type SessionRecord, toSessionSummary } from "../../session-store.ts";
import { deriveTier } from "../../session-tier.ts";
import { type Connection, RequestError, type RpcContext } from "../context.ts";
import type { RequestHandlerMap } from "../gateway.ts";
import {
	requireSubscribableChannel,
	resolveProjectDirectory,
	toSink,
	unsubscribeChannel,
} from "../helpers.ts";
import {
	type PendingCreatedWorktree,
	prepareSessionWorktree,
	publishProjects,
	publishWorktrees,
	recordSessionProjectAndWorktree,
	removeSessionWorktree,
	resolveProjectPathForCwd,
	syncExternalWorktrees,
} from "./session-worktree.ts";

/** 会话域负责的方法。 */
type SessionMethod =
	| "respondUi"
	| "listSessions"
	| "listCommands"
	| "busySessions"
	| "createSession"
	| "openSession"
	| "forkSession"
	| "createSideSession"
	| "releaseSession"
	| "reloadSession"
	| "snapshot"
	| "contextDetails"
	| "entries"
	| "entriesWindow"
	| "sessionOutline"
	| "entriesAfter"
	| "subscribe"
	| "unsubscribe"
	| "pinSession"
	| "settleSession"
	| "unsettleSession"
	| "archiveSession"
	| "unarchiveSession"
	| "renameSession"
	| "autoRenameSession"
	| "deleteSession"
	| "markSessionsSeen"
	| "listProjects"
	| "addProject"
	| "renameProject"
	| "removeProject"
	| "listWorktrees"
	| "removeWorktree";

/** 归档是冻结：改档位与排序的命令一律拒绝，先解档。 */
function requireNotArchived(record: SessionRecord, file: string): void {
	if (record.archivedAt !== undefined) {
		throw new RequestError("session_archived", `Session is archived: ${file}`);
	}
}

/** 按路径（或存在时的 realpath）命中已登记项目；磁盘目录已删除时仍能命中。 */
async function resolveExistingProjectPath(context: RpcContext, rawPath: string): Promise<string> {
	if (context.sessionStore.getProject(rawPath) !== undefined) {
		return rawPath;
	}
	const real = await realpath(rawPath).catch(() => undefined);
	if (real !== undefined && context.sessionStore.getProject(real) !== undefined) {
		return real;
	}
	throw new RequestError("rejected", `Project not found: ${rawPath}`);
}

/**
 * 把请求上下文摊成归档需要的三个出口。
 *
 * 驱逐走 hub：归档之后这条会话不再占内存、不再接收写入，文件本身一个字节都不动。
 */
function archiveTargetsOf(context: RpcContext): ArchiveTargets {
	return {
		store: context.sessionStore,
		evict: (path, recordId) => context.hub.archiveEvict(path, recordId),
		touched: context.touchSession,
	};
}

/**
 * 按会话文件取记录，没登记过的按不存在拒绝。
 *
 * ACP 会话的事件组存在它自己的索引里，记录表只放用户意图，所以它的行是按命令懒建的：用户第一次
 * 收起或归档时才落一行，没表过态的 ACP 会话在库里没有行。
 */
function requireRecord(context: RpcContext, file: string): SessionRecord {
	const key = normalizeFile(file);
	const record = context.sessionStore.findByPath(key);
	if (record !== undefined) {
		return record;
	}
	if (isAcpLocator(key) && context.acpRuntime?.index.get(key) !== undefined) {
		// 行还不存在：先按定位符建一行空意图，后面的写入才有 id 可依
		return context.sessionStore.ensureLocator(key);
	}
	throw new RequestError("unknown_session", `Session is not recorded: ${file}`);
}

export const sessionHandlers: Pick<RequestHandlerMap, SessionMethod> = {
	// 不经过 withSession，正在等待这份应答的初始化或命令才能继续。
	respondUi: (params: RequestParams["respondUi"], context: RpcContext): RequestResults["respondUi"] => {
		const agent = context.hub.agent(params.sessionId);
		return { accepted: agent.respondUi(params.requestId, params.response) };
	},

	listCommands: async (params, context: RpcContext): Promise<RequestResults["listCommands"]> => ({
		commands: await context.hub.commands(params.sessionId),
	}),

	listSessions: async (params, context: RpcContext): Promise<RequestResults["listSessions"]> => {
		const agentFilter = params.agentId;
		// Pi 会话读记录表：名字、首条消息与最后活动时刻在事件发生时就记下了，这里不碰会话文件
		const wantCwd = params.cwd === undefined ? undefined : normalizeProjectPath(params.cwd);
		const scope = params.scope ?? "workspace";
		// Pi 记录已经完整拿在手里，直接按这一行算层级与置顶，不再对每条再查一次表
		const piItems =
			agentFilter === undefined || agentFilter === PI_AGENT_ID
				? context.sessionStore
						.list(scope)
						// ACP 的意图行也在这张表里（只有用户组），摘要得由它自己的索引给，这里跳过
						.filter((record) => record.path.length > 0 && !isAcpLocator(record.path))
						// 标记为隐藏的会话（自动化任务、插件隐藏会话等）不进侧栏会话清单
						.filter((record) => !record.hidden)
						.filter((record) => wantCwd === undefined || record.cwd === wantCwd)
						.map((record) => {
							const derivedProject = record.projectPath ?? resolveProjectPathForCwd(context, record.cwd);
							const base = toSessionSummary(record);
							const summary = {
								agentId: PI_AGENT_ID,
								...base,
								...(derivedProject !== undefined && base.projectPath === undefined
									? { projectPath: derivedProject }
									: {}),
							};
							return {
								summary,
								status: context.hub.statusOf(summary.path),
								tier: deriveTier(record),
								pinned: record.pinnedAt !== undefined,
							};
						})
				: [];
		// ACP 会话的摘要来自它自己的索引，归档与否看记录表里的意图：两处合起来才是一条完整条目
		const acpItems =
			agentFilter === undefined || agentFilter !== PI_AGENT_ID
				? (context.acpRuntime?.index.list(params.cwd, agentFilter) ?? []).flatMap((summary) => {
						// 插件停用/卸载时在工作区侧栏隐藏对应历史会话，重新启用后自动恢复可见（不删记录）
						if (scope === "workspace" && summary.agentId !== undefined) {
							const hasAgentFn = context.acpRuntime?.hasAgent;
							if (typeof hasAgentFn === "function" && !hasAgentFn.call(context.acpRuntime, summary.agentId)) {
								return [];
							}
						}
						const record = context.sessionStore.findByPath(summary.path);
						if (record?.hidden === true) {
							return [];
						}
						const tier = deriveTier({
							archivedAt: record?.archivedAt,
							settledOverride: record?.settledOverride,
							settledAt: record?.settledAt,
							lastActivityAt: record?.lastActivityAt,
						});
						if ((tier.tier === "archived") !== (scope === "archived")) {
							return [];
						}
						const derivedProject =
							summary.projectPath ?? record?.projectPath ?? resolveProjectPathForCwd(context, summary.cwd);
						const nextSummary =
							derivedProject !== undefined && summary.projectPath === undefined
								? { ...summary, projectPath: derivedProject }
								: summary;
						return [
							{
								summary: nextSummary,
								status: context.hub.statusOf(summary.path),
								tier,
								pinned: record?.pinnedAt !== undefined,
							},
						];
					})
				: [];
		const sessions = [...piItems, ...acpItems].sort(
			(left, right) => right.summary.modified - left.summary.modified,
		);
		return { sessions };
	},

	busySessions: (_params, context: RpcContext): RequestResults["busySessions"] => ({
		files: context.hub.busyFiles(),
	}),

	// 新建会话并返回初始快照；模型与思考档位缺省时由主机侧补齐。
	//
	// cwd 由端带过来，必须先按主机自己的磁盘核一遍：端可能还握着另一台机器的路径
	// （Windows 的 `C:\Program Files\facet` 在 Linux 上就是一条不存在的相对路径），直接透传给
	// pi 会在数据目录下凭空建出一个同名目录，并把这个路径当成项目登记下来。
	createSession: async (params, context: RpcContext): Promise<RequestResults["createSession"]> => {
		const requestedCwd = params.cwd === undefined ? undefined : await resolveProjectDirectory(params.cwd);
		const createdWorktree: PendingCreatedWorktree | undefined =
			params.worktree === undefined
				? undefined
				: await prepareSessionWorktree(context, requestedCwd, params.worktree.baseRef);
		const sessionCwd = createdWorktree?.path ?? requestedCwd;

		let created: RequestResults["createSession"];
		try {
			created = await context.hub.createSession({
				...(sessionCwd === undefined ? {} : { cwd: sessionCwd }),
				agentId: params.agentId,
				model: params.model,
				thinkingLevel: params.thinkingLevel,
				tools: params.tools,
				excludeTools: params.excludeTools,
				name: params.name,
			});
		} catch (error) {
			if (createdWorktree !== undefined) {
				await gitRemoveWorktree({
					path: createdWorktree.path,
					projectPath: createdWorktree.projectPath,
					force: true,
				}).catch(() => undefined);
			}
			throw error;
		}

		await recordSessionProjectAndWorktree(context, sessionCwd, created, createdWorktree);
		return created;
	},

	// 打开已有会话,模型与工具集从会话记录恢复。
	openSession: async (params, context: RpcContext): Promise<RequestResults["openSession"]> =>
		await context.hub.openSession(params.sessionFile, params.cwd),

	// 为主会话幂等获取或派生一条旁路内存会话：已有活跃旁路且未传 forceNew 时直接复用。
	createSideSession: async (params, context: RpcContext): Promise<RequestResults["createSideSession"]> =>
		await context.hub.ensureSideSession({
			fromSessionId: params.fromSessionId,
			forceNew: params.forceNew,
			create: async () => {
				const source = await context.hub.snapshot(params.fromSessionId);
				const agent = context.hub.agent(params.fromSessionId);
				const entries = cloneAgentBranchEntries(agent);
				const leafId = agent.leafEntryId();
				if (entries === undefined || leafId === null) {
					throw new RequestError("rejected", `Session has no inheritable context: ${params.fromSessionId}`);
				}
				// 跟随源会话此刻的模型与档位：内存会话没有 model_change 条目可以回溯
				const sourceModel = source.model;
				const model =
					params.model ??
					(sourceModel === undefined ? undefined : { provider: sourceModel.provider, id: sourceModel.id });
				const side = await context.factory.createInMemory({
					cwd: source.cwd,
					entries,
					...(model === undefined ? {} : { model }),
					thinkingLevel: params.thinkingLevel ?? source.thinkingLevel,
					deferInitialization: true,
				});
				return { agent: side, leafId };
			},
		}),

	// 只销毁内存会话、不动持久化主会话与会话文件：旁路临时会话靠它立即回收。
	releaseSession: (params, context: RpcContext): RequestResults["releaseSession"] => {
		if (!context.hub.releaseInMemory(params.sessionId)) {
			throw new RequestError("rejected", `Cannot release persisted session: ${params.sessionId}`);
		}
		return {};
	},

	reloadSession: async (params, context: RpcContext): Promise<RequestResults["reloadSession"]> => {
		const agent = context.hub.agent(params.sessionId);
		if (agent.reload === undefined) {
			throw new RequestError("rejected", "Current session does not support reloading");
		}
		return await context.hub.reloadSession(params.sessionId);
	},

	forkSession: async (params, context: RpcContext): Promise<RequestResults["forkSession"]> => {
		const parentName = context.sessionStore.findByPath(normalizeFile(params.sessionFile))?.name?.trim();
		const snapshot = await context.hub.forkSession({
			sessionFile: params.sessionFile,
			...(params.beforeEntryId === undefined ? {} : { beforeEntryId: params.beforeEntryId }),
			cwd: params.cwd,
		});
		// 分叉会话直接带上来源名字的后缀，不再走自动命名
		if (parentName !== undefined && parentName.length > 0 && snapshot.file !== undefined) {
			const name = `${parentName}-fork`;
			await context.hub.renameSession(snapshot.file, name);
			return { ...snapshot, name };
		}
		return snapshot;
	},

	snapshot: async (params, context: RpcContext): Promise<RequestResults["snapshot"]> =>
		await context.hub.snapshot(params.sessionId),

	contextDetails: async (params, context: RpcContext): Promise<RequestResults["contextDetails"]> =>
		await context.hub.contextDetails(params.sessionId),

	entries: async (params, context: RpcContext): Promise<RequestResults["entries"]> =>
		await context.hub.entries(params.sessionId, params.cursor, params.limit, params.direction),

	entriesWindow: async (params, context: RpcContext): Promise<RequestResults["entriesWindow"]> =>
		await context.hub.entriesWindow(params.sessionId, params.anchorEntryId, params.before, params.after),

	sessionOutline: async (params, context: RpcContext): Promise<RequestResults["sessionOutline"]> =>
		await context.hub.sessionOutline(params.sessionId),

	entriesAfter: async (params, context: RpcContext): Promise<RequestResults["entriesAfter"]> =>
		await context.hub.entriesAfter(params.sessionId, params.afterEntryId ?? null),

	subscribe: async (
		params,
		context: RpcContext,
		connection: Connection,
	): Promise<RequestResults["subscribe"]> => {
		const channel = requireSubscribableChannel(params.channel);
		const previous = connection.subscriptions.get(channel);
		if (previous !== undefined) {
			unsubscribeChannel(context, channel, previous);
		}
		const sink = toSink(connection);
		connection.subscriptions.set(channel, sink);
		const parsed = parseChannel(channel);
		if (parsed?.kind === "sessions") {
			// 清单通道只有一条，标识对不上的按未知通道拒绝
			if (parsed.id !== context.hostId) {
				throw new RequestError("unknown_channel", `unsupported channel: ${channel}`);
			}
			return context.sessions.subscribe(channel, params.since, sink);
		}
		if (parsed?.kind === "models") {
			// 模型通道只有一条，标识对不上的按未知通道拒绝
			if (parsed.id !== context.hostId) {
				throw new RequestError("unknown_channel", `unsupported channel: ${channel}`);
			}
			return context.modelLog.subscribe(channel, params.since, sink);
		}
		if (parsed?.kind === "automations") {
			// 自动化通道只有一条，标识对不上的按未知通道拒绝
			if (parsed.id !== context.hostId || context.automationsLog === undefined) {
				throw new RequestError("unknown_channel", `unsupported channel: ${channel}`);
			}
			return context.automationsLog.subscribe(channel, params.since, sink);
		}
		if (parsed?.kind === "terminal") {
			// 终端通道按标识对号，登记里没有的按未知通道拒绝
			if (context.terminals.get(parsed.id) === undefined) {
				throw new RequestError("unknown_channel", `unsupported channel: ${channel}`);
			}
			return context.terminals.subscribe(channel, params.since, sink);
		}
		if (parsed?.kind === "workspace") {
			// 工作树通道的标识就是目录，目录不在的按未知通道拒绝
			const subscribed = await context.workspaces.subscribe(channel, params.since, sink);
			if (subscribed === undefined) {
				throw new RequestError("unknown_channel", `unsupported channel: ${channel}`);
			}
			return subscribed;
		}
		return await context.hub.subscribe(channel, params.since, sink);
	},

	unsubscribe: (params, context: RpcContext, connection: Connection): RequestResults["unsubscribe"] => {
		const channel: Channel = requireSubscribableChannel(params.channel);
		const sink = connection.subscriptions.get(channel);
		if (sink !== undefined) {
			unsubscribeChannel(context, channel, sink);
			connection.subscriptions.delete(channel);
		}
		return {};
	},

	/**
	 * 置顶：把会话钉在活跃区最前，并且超期也不被扫描归档。
	 *
	 * 归档会话不接受置顶——它已经冻结，要先把冻结解开。也不接受运行态之类的额外条件：置顶只是
	 * 排序与豁免，不影响任何一轮执行。
	 */
	pinSession: async (params, context: RpcContext): Promise<RequestResults["pinSession"]> => {
		const record = requireRecord(context, params.sessionFile);
		requireNotArchived(record, params.sessionFile);
		context.sessionStore.noteIntent({
			id: record.id,
			pinnedAt: params.pinned ? Date.now() : undefined,
		});
		context.touchSession(record.path);
		return {};
	},

	/**
	 * 手动收起：阶段性收进侧栏的收起区，仍可搜索、发消息即复活。
	 *
	 * 运行中的会话拒绝：收起不是「暂停」，跑着的会话要停下再收；它的快捷键是「归档」。已归档的会话
	 * 也拒绝——收起是改档位，冻结的东西不该被一个档位命令改写，先解档。
	 *
	 * **不动置顶**：置顶说的是「我还要用它」，收起说的是「先挪到折叠区」，两者不冲突；收起时清掉置顶
	 * 还会让「置顶的收起会话不被扫描归档」这条豁免静默失效。
	 */
	settleSession: async (params, context: RpcContext): Promise<RequestResults["settleSession"]> => {
		const record = requireRecord(context, params.sessionFile);
		requireNotArchived(record, params.sessionFile);
		if (record.path.length > 0 && context.hub.holdsOf(record.path)) {
			throw new RequestError("rejected", "Session is running; stop it before settling");
		}
		context.sessionStore.noteIntent({
			id: record.id,
			settledOverride: "settled",
			settledAt: Date.now(),
		});
		context.touchSession(record.path);
		return {};
	},

	/** 展开：清掉手动收起，回到活跃区。两列一起清，只清标记会让记录看起来仍像被收起过。 */
	unsettleSession: async (params, context: RpcContext): Promise<RequestResults["unsettleSession"]> => {
		const record = requireRecord(context, params.sessionFile);
		requireNotArchived(record, params.sessionFile);
		context.sessionStore.noteIntent({ id: record.id, settledOverride: undefined, settledAt: undefined });
		context.touchSession(record.path);
		return {};
	},

	/**
	 * 归档：冻结并移出日常视野。
	 *
	 * 运行中的会话拒绝（先中止再归档）。归档后立刻把它从会话登记里驱逐：它不该再占着内存，
	 * 也不该继续接收写入。文件本身不动——`parentSession` 是绝对路径，搬动即断链。
	 */
	archiveSession: async (params, context: RpcContext): Promise<RequestResults["archiveSession"]> => {
		const record = requireRecord(context, params.sessionFile);
		if (record.path.length > 0 && context.hub.holdsOf(record.path)) {
			throw new RequestError("rejected", "Session is running; stop it before archiving");
		}
		// 与超期归档共用同一份副作用，两条路写下去的东西才不会分叉
		archiveSessionRecord(archiveTargetsOf(context), record, Date.now());
		return {};
	},

	/** 解档：回到活跃区。收起标记与置顶在归档时已清掉，这里只清归档时刻。 */
	unarchiveSession: async (params, context: RpcContext): Promise<RequestResults["unarchiveSession"]> => {
		const record = requireRecord(context, params.sessionFile);
		context.sessionStore.noteIntent({ id: record.id, archivedAt: undefined, settledOverride: undefined });
		context.touchSession(record.path);
		return {};
	},

	renameSession: async (params, context: RpcContext): Promise<RequestResults["renameSession"]> => {
		await context.hub.renameSession(params.sessionFile, params.name);
		return {};
	},

	autoRenameSession: async (params, context: RpcContext): Promise<RequestResults["autoRenameSession"]> => {
		if (context.autoRenameSession === undefined) {
			throw new RequestError("rejected", "Session auto-naming is unavailable");
		}
		if (context.hub.statusOf(params.sessionFile).activity !== "idle") {
			throw new RequestError("rejected", "Session must be idle to auto-rename");
		}
		const name = await context.autoRenameSession(params.sessionFile);
		return { name };
	},

	deleteSession: async (params, context: RpcContext): Promise<RequestResults["deleteSession"]> => {
		await context.hub.deleteSession(params.sessionFile);
		return {};
	},

	// 只记水位，不读会话文件；主机收到后广播新的状态，多端看到同一份未读结果。
	markSessionsSeen: (params, context: RpcContext): RequestResults["markSessionsSeen"] => {
		for (const file of params.sessionFiles) {
			context.hub.markSeen(file);
		}
		return {};
	},

	listProjects: (_params, context: RpcContext): RequestResults["listProjects"] => ({
		projects: context.sessionStore.listProjects(),
	}),

	addProject: async (params, context: RpcContext): Promise<RequestResults["addProject"]> => {
		const cwd = await resolveProjectDirectory(params.cwd);
		if (isScratchDirectoryPath(cwd, context.config?.scratchDir)) {
			throw new RequestError("rejected", "Scratch directory cannot be added as a project");
		}
		const project = context.sessionStore.upsertProject(cwd, {
			hasName: "name" in params,
			name: params.name,
		});
		const projects = publishProjects(context);
		return { project, projects };
	},

	renameProject: async (params, context: RpcContext): Promise<RequestResults["renameProject"]> => {
		const targetPath = await resolveExistingProjectPath(context, params.path);
		const project = context.sessionStore.renameProject(targetPath, params.name);
		if (project === undefined) {
			throw new RequestError("rejected", `Project not found: ${params.path}`);
		}
		const projects = publishProjects(context);
		return { project, projects };
	},

	removeProject: async (params, context: RpcContext): Promise<RequestResults["removeProject"]> => {
		const targetPath = await resolveExistingProjectPath(context, params.path);
		context.sessionStore.removeProject(targetPath);
		const projects = publishProjects(context);
		return { projects };
	},

	listWorktrees: async (params, context: RpcContext): Promise<RequestResults["listWorktrees"]> => {
		if (params.projectPath !== undefined) {
			const canonicalProject =
				context.sessionStore.getProject(params.projectPath)?.path ??
				(await resolveProjectDirectory(params.projectPath));
			const changed = await syncExternalWorktrees(context, canonicalProject);
			if (changed) {
				publishWorktrees(context);
			}
			return { worktrees: context.sessionStore.listWorktrees(canonicalProject) };
		}
		return { worktrees: context.sessionStore.listWorktrees() };
	},

	removeWorktree: async (params, context: RpcContext): Promise<RequestResults["removeWorktree"]> =>
		await removeSessionWorktree(context, params),
};
