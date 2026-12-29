/**
 * 自动化运行的实际执行：建会话、发提示词、等轮次终局、抓输出快照。
 *
 * 会话是普通 pi 会话，建的时候带 `automation: true`：不注入 `tool-confirm`，
 * 剔除交互类工具，交互询问直接取消，注解为破坏性的工具不激活（见 `packages/agent` 的 runtime）。
 * 运行期间持会话租约，避免空闲回收；结束（或启动失败）后归还租约并退订对话通道。
 */
import {
	type ActionFrame,
	AUTOMATION_OUTPUT_MAX_CHARS,
	type AutomationDefinition,
	type AutomationRun,
	assistantTextOf,
	clipRunOutput,
	isAcpLocator,
	makeChannel,
	type SessionSnapshot,
} from "@facet/protocol";
import type { AutomationWorktreeManager } from "./automation-worktree.ts";
import type { ActionSink, SessionHub } from "./session-hub.ts";

/** 一次运行的启动输入。 */
export interface AutomationLaunchInput {
	/** 任务定义 */
	automation: AutomationDefinition;
	/** 触发它的运行记录 */
	run: AutomationRun;
	/** 上一次运行留下的会话文件；任务开启复用会话时优先打开它 */
	previousSessionFile?: string;
}

/** 一次运行收尾后的结果。 */
export interface AutomationRunResult {
	/** 终态：完成 / 失败 / 取消 */
	status: "completed" | "failed" | "cancelled";
	/** 失败原话或取消原因 */
	error?: string;
	/** 结果快照（已截断） */
	output?: string;
}

/** 已启动的运行句柄。 */
export interface RunningAutomation {
	/** 本次运行新建的会话文件；启动前失败时缺省 */
	sessionFile?: string;
	/** 轮次终局（或启动失败）后的结果 */
	done: Promise<AutomationRunResult>;
	/** 中止当前回合；会话已不在或已结束时静默 */
	abort: () => Promise<void>;
}

/** 启动器：真实实现用会话中枢，测试用假实现。 */
export interface AutomationLauncher {
	/** 启动一次运行。 */
	launch: (input: AutomationLaunchInput) => Promise<RunningAutomation>;
}

/** 真实启动器的参数。 */
export interface AutomationLauncherOptions {
	/** 会话中枢 */
	hub: SessionHub;
	/** 每 run 新建 worktree 的管理器；缺省时开启 worktree 的任务会失败 */
	worktree?: AutomationWorktreeManager;
	/** 输出快照上限字符数 */
	maxOutputChars?: number;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function pad2(value: number): string {
	return String(value).padStart(2, "0");
}

/** 会话展示名：任务名加触发时刻（本地时间 `MM-DD HH:mm`）。 */
export function automationRunSessionName(name: string, scheduledFor: number): string {
	const at = new Date(scheduledFor);
	return `${name} · ${pad2(at.getMonth() + 1)}-${pad2(at.getDate())} ${pad2(at.getHours())}:${pad2(at.getMinutes())}`;
}

/** 用会话中枢执行自动化的启动器。 */
export function createAutomationLauncher(options: AutomationLauncherOptions): AutomationLauncher {
	const { hub, worktree } = options;
	const maxOutputChars = options.maxOutputChars ?? AUTOMATION_OUTPUT_MAX_CHARS;
	return {
		async launch({ automation, run, previousSessionFile }): Promise<RunningAutomation> {
			let snapshot: SessionSnapshot | undefined;
			const reuseMatchesAgent =
				previousSessionFile !== undefined &&
				isAcpLocator(previousSessionFile) === (automation.agentId !== undefined);
			if (automation.reuseSession === true && reuseMatchesAgent) {
				try {
					snapshot = await hub.openSession(
						previousSessionFile as string,
						automation.cwd.length === 0 ? undefined : automation.cwd,
						{
							automation: true,
							automationId: automation.id,
						},
					);
				} catch {
					// 上次会话已删除、归档或被交互方式占用：退回新建会话，不让本次运行失败
					snapshot = undefined;
				}
			}
			if (snapshot === undefined) {
				let sessionCwd = automation.cwd;
				let preparedWorktree: Awaited<ReturnType<AutomationWorktreeManager["create"]>> | undefined;
				if (automation.worktree === true) {
					if (automation.cwd.length === 0) {
						return {
							done: Promise.resolve({ status: "failed", error: "Worktree requires a target directory" }),
							abort: async () => {},
						};
					}
					if (worktree === undefined) {
						return {
							done: Promise.resolve({ status: "failed", error: "Worktree directory is not configured" }),
							abort: async () => {},
						};
					}
					try {
						preparedWorktree = await worktree.create(automation.cwd);
						sessionCwd = preparedWorktree.path;
					} catch (error) {
						return {
							done: Promise.resolve({ status: "failed", error: errorMessage(error) }),
							abort: async () => {},
						};
					}
				}
				try {
					snapshot = await hub.createSession({
						...(sessionCwd.length === 0 ? {} : { cwd: sessionCwd }),
						name: automationRunSessionName(automation.name, run.scheduledFor),
						...(automation.agentId === undefined ? {} : { agentId: automation.agentId }),
						...(automation.model === undefined ? {} : { model: automation.model }),
						...(automation.thinkingLevel === undefined ? {} : { thinkingLevel: automation.thinkingLevel }),
						automation: true,
						automationId: automation.id,
					});
				} catch (error) {
					if (preparedWorktree !== undefined) {
						await worktree?.discard(preparedWorktree).catch(() => undefined);
					}
					return {
						done: Promise.resolve({ status: "failed", error: errorMessage(error) }),
						abort: async () => {},
					};
				}
				if (preparedWorktree !== undefined) {
					worktree?.record(preparedWorktree, {
						id: snapshot.id,
						...(snapshot.file === undefined ? {} : { file: snapshot.file }),
					});
				}
			}

			const sessionId = snapshot.id;
			const sessionFile = snapshot.file;
			const lease = hub.hold(sessionId);
			const chatChannel = makeChannel("chat", sessionId);

			let lastText: string | undefined;
			let settled = false;
			let settleFinish!: (aborted: boolean) => void;
			const finished = new Promise<boolean>((resolve) => {
				settleFinish = resolve;
			});
			const finishOnce = (aborted: boolean): void => {
				if (settled) {
					return;
				}
				settled = true;
				settleFinish(aborted);
			};
			const sink: ActionSink = {
				id: `automation:${run.id}`,
				send: (frame: ActionFrame): void => {
					const action = frame.action;
					if (action.type === "chat/messageAppended" || action.type === "chat/messageUpdated") {
						const text = assistantTextOf(action.message);
						if (text !== undefined) {
							lastText = text;
						}
					} else if (action.type === "chat/turnFinished") {
						finishOnce(action.aborted);
					}
				},
			};

			let subscribed = false;
			try {
				await hub.subscribe(chatChannel, undefined, sink);
				subscribed = true;
				const ticket = hub.turnTicket(sessionId);
				await hub.withSession(sessionId, async (agent) => {
					if (ticket.cancelled()) {
						return;
					}
					await agent.prompt(automation.prompt, {});
				});
			} catch (error) {
				if (subscribed) {
					hub.unsubscribe(chatChannel, sink);
				}
				lease.release();
				return {
					sessionFile,
					done: Promise.resolve({ status: "failed", error: errorMessage(error) }),
					abort: async () => {},
				};
			}

			const release = (): void => {
				if (subscribed) {
					subscribed = false;
					hub.unsubscribe(chatChannel, sink);
				}
				lease.release();
			};

			const done = (async (): Promise<AutomationRunResult> => {
				const aborted = await finished;
				release();
				if (aborted) {
					return { status: "cancelled" };
				}
				const outcome = hub.statusOf(sessionFile ?? "").turnOutcome;
				const result: AutomationRunResult =
					outcome?.outcome === "failed"
						? { status: "failed", error: outcome.message ?? "Session turn failed" }
						: { status: "completed" };
				if (lastText !== undefined) {
					result.output = clipRunOutput(lastText, maxOutputChars);
				}
				return result;
			})();

			const abort = async (): Promise<void> => {
				try {
					hub.cancelPendingTurns(sessionId);
					const held = hub.hold(sessionId);
					try {
						await hub.agent(sessionId).abort();
					} finally {
						held.release();
					}
				} catch {
					// 会话已释放或已结束：没有可中止的回合
				}
			};

			return { sessionFile, done, abort };
		},
	};
}
