/**
 * 自动化调度服务。
 *
 * 跑在本机 host daemon 里，随 Facet 启停：60s tick 求到期任务，触发时先落 `pending` 运行并
 * 推进 `next_run_at`，再启动会话；同一任务单飞、全局并发有上限、错过容差窗口外记
 * `skipped_missed`、启动时清理上次进程留下的未终态运行、单次运行有超时上限。
 * 规则见 `docs/automations.md`。
 */
import { randomUUID } from "node:crypto";
import {
	AUTOMATION_EVENT_POLL_MS,
	AUTOMATION_MAX_CONCURRENT,
	AUTOMATION_MAX_CONCURRENT_LIMIT,
	AUTOMATION_MIN_CONCURRENT,
	AUTOMATION_MISSED_GRACE_MS,
	AUTOMATION_PRECHECK_OUTPUT_MAX_CHARS,
	AUTOMATION_PRECHECK_TIMEOUT_MS,
	AUTOMATION_RUN_TIMEOUT_MS,
	AUTOMATION_TICK_MS,
	type AutomationDefinition,
	type AutomationDraft,
	type AutomationEventTrigger,
	type AutomationRun,
	type AutomationRunStatus,
	type AutomationSettings,
	type AutomationSummary,
	type Channel,
	firstOccurrenceAtOrAfter,
	nextOccurrenceAfter,
	PI_AGENT_ID,
	parseScheduleExpression,
	serializeAutomationTransfer,
} from "@facet/protocol";
import { type AutomationEventProbe, defaultEventProbe } from "./automation-events.ts";
import type { AutomationLauncher, RunningAutomation } from "./automation-launch.ts";
import type { AutomationRunPatch, AutomationStore } from "./automation-store.ts";
import type { AutomationsChannel } from "./automations-channel.ts";
import { warnLog } from "./log.ts";
import { runShellCommand } from "./shell-exec.ts";

/** 无后续触发点时把 `next_run_at` 推到这么远的将来（约十年），任务等同停摆。 */
const FAR_FUTURE_MS = 10 * 365 * 24 * 60 * 60 * 1000;

/** 服务层的业务错误，处理器转成带原因的拒绝。 */
export class AutomationServiceError extends Error {}

/** 运行前校验命令的执行结果。 */
export interface PrecheckOutcome {
	/** 退出码；起不来或被信号终止时为 null */
	exitCode: number | null;
	/** 输出尾部（已截断） */
	output: string;
	/** 是否超时被杀 */
	timedOut: boolean;
}

/** 运行前校验执行器；默认走 shell 命令出口，测试可注入假实现。 */
export type PrecheckRunner = (command: string, cwd: string) => Promise<PrecheckOutcome>;

/** 默认校验执行器：系统 shell 跑命令，超时或退出码非 0 都算未通过。 */
const shellPrecheck: PrecheckRunner = (command, cwd) =>
	runShellCommand(command, {
		cwd,
		timeoutMs: AUTOMATION_PRECHECK_TIMEOUT_MS,
		maxOutputChars: AUTOMATION_PRECHECK_OUTPUT_MAX_CHARS,
	});

/** 把校验失败写成一句事实：退出码加输出尾部。 */
function precheckFailure(exitCode: number | null, output: string): string {
	const detail = output.trim();
	const code = exitCode === null ? "signal" : String(exitCode);
	return detail.length === 0
		? `Precheck exited with code ${code}`
		: `Precheck exited with code ${code}: ${detail}`;
}

/** 调度服务参数。 */
export interface AutomationServiceOptions {
	/** 持久化存储 */
	store: AutomationStore;
	/** 运行启动器 */
	launcher: AutomationLauncher;
	/** 推送通道 */
	channel: AutomationsChannel;
	/** 通道 URI（`automations:/<hostId>`） */
	channelUri: Channel;
	/** 时钟，测试注入假时钟 */
	now?: () => number;
	/** tick 间隔（毫秒） */
	tickMs?: number;
	/** 错过容差窗口（毫秒） */
	graceMs?: number;
	/** 全局并发上限 */
	maxConcurrent?: number;
	/** 单次运行超时（毫秒） */
	runTimeoutMs?: number;
	/** 运行前校验执行器 */
	precheck?: PrecheckRunner;
	/** 本地事件探测器 */
	eventProbe?: AutomationEventProbe;
	/** 本地事件轮询间隔（毫秒） */
	eventPollMs?: number;
	/** 无目录任务的默认临时工作目录（与无项目会话共用的 `scratchDir`） */
	scratchDir?: string;
	/** 删除任务名下会话（会话文件、记录与归属）的回调；删除任务时调用 */
	deleteAutomationSessions?: (automationId: string) => void | Promise<void>;
}

/** 在飞运行的控制块。 */
interface ActiveRun {
	/** 所属任务 */
	automationId: string;
	/** 是否请求过取消 */
	cancelRequested: boolean;
	/** 是否已超时 */
	timedOut: boolean;
	/** 启动后的句柄 */
	handle?: RunningAutomation;
}

/** 规整事件触发源：去掉空白路径，命令为空时拒绝。 */
function normalizeEvent(event: AutomationEventTrigger): AutomationEventTrigger {
	if (event.kind === "file-change") {
		const path = event.path?.trim();
		return path === undefined || path.length === 0 ? { kind: "file-change" } : { kind: "file-change", path };
	}
	if (event.kind === "command-failed") {
		const command = event.command.trim();
		if (command.length === 0) {
			throw new AutomationServiceError("Event command is required");
		}
		return { kind: "command-failed", command };
	}
	return { kind: "git-commit" };
}

/** 判断运行是否已经终态。 */
function isTerminal(status: AutomationRunStatus): boolean {
	return (
		status === "completed" ||
		status === "failed" ||
		status === "cancelled" ||
		status === "skipped_missed" ||
		status === "skipped_precheck"
	);
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export class AutomationService {
	private readonly store: AutomationStore;
	private readonly launcher: AutomationLauncher;
	private readonly channel: AutomationsChannel;
	private readonly channelUri: Channel;
	private readonly now: () => number;
	private readonly tickMs: number;
	private readonly graceMs: number;
	private readonly runTimeoutMs: number;
	private readonly precheck: PrecheckRunner;
	private readonly eventProbe: AutomationEventProbe;
	private readonly eventPollMs: number;
	/** 无目录任务的默认临时工作目录 */
	private readonly scratchDir: string | undefined;
	/** 删除任务名下会话的回调 */
	private readonly deleteAutomationSessions: ((automationId: string) => void | Promise<void>) | undefined;
	/** 全局并发上限；可经 saveSettings 运行期调整 */
	private maxConcurrent: number;
	/** 每个任务上一轮的事件签名（内存基线，重启后第一轮只立基线） */
	private readonly eventKeys = new Map<string, string>();
	private readonly active = new Map<string, ActiveRun>();
	private timer: ReturnType<typeof setInterval> | undefined;
	private eventTimer: ReturnType<typeof setInterval> | undefined;
	private stopped = false;
	private ticking = false;
	private pollingEvents = false;

	constructor(options: AutomationServiceOptions) {
		this.store = options.store;
		this.launcher = options.launcher;
		this.channel = options.channel;
		this.channelUri = options.channelUri;
		this.now = options.now ?? (() => Date.now());
		this.scratchDir = options.scratchDir;
		this.tickMs = options.tickMs ?? AUTOMATION_TICK_MS;
		this.graceMs = options.graceMs ?? AUTOMATION_MISSED_GRACE_MS;
		this.maxConcurrent = options.maxConcurrent ?? this.store.readMaxConcurrent() ?? AUTOMATION_MAX_CONCURRENT;
		this.runTimeoutMs = options.runTimeoutMs ?? AUTOMATION_RUN_TIMEOUT_MS;
		this.precheck = options.precheck ?? shellPrecheck;
		this.eventProbe = options.eventProbe ?? defaultEventProbe;
		this.eventPollMs = options.eventPollMs ?? AUTOMATION_EVENT_POLL_MS;
		this.deleteAutomationSessions = options.deleteAutomationSessions;
	}

	/** 启动：清理上次进程留下的未终态运行，立刻求一轮到期，然后按 tick 间隔轮询。 */
	start(): void {
		if (this.timer !== undefined) {
			return;
		}
		this.stopped = false;
		const reconciled = this.store.reconcileInterrupted(this.now(), "Interrupted by host restart");
		if (reconciled > 0) {
			this.publishChanged();
			warnLog("automations", "Marked interrupted automation runs as failed", { count: reconciled });
		}
		void this.tick();
		this.timer = setInterval(() => {
			void this.tick();
		}, this.tickMs);
		this.timer.unref?.();
		void this.pollEvents();
		this.eventTimer = setInterval(() => {
			void this.pollEvents();
		}, this.eventPollMs);
		this.eventTimer.unref?.();
	}

	/** 停止：清掉定时器，尽力中止在飞运行。 */
	stop(): void {
		this.stopped = true;
		if (this.timer !== undefined) {
			clearInterval(this.timer);
			this.timer = undefined;
		}
		if (this.eventTimer !== undefined) {
			clearInterval(this.eventTimer);
			this.eventTimer = undefined;
		}
		for (const entry of this.active.values()) {
			entry.cancelRequested = true;
			void entry.handle?.abort().catch(() => undefined);
		}
	}

	/** 把全部任务导出为 JSON 文本（导出文件同时可当模板）。 */
	exportAutomations(): string {
		return serializeAutomationTransfer(this.store.listAutomations());
	}

	/** 批量导入：调用方已完成日程与目录校验，这里逐条按新建保存并返回定义。 */
	importAutomations(drafts: readonly AutomationDraft[]): AutomationDefinition[] {
		return drafts.map((draft) => {
			const { id: _ignored, ...rest } = draft;
			return this.save(rest);
		});
	}

	/** 调度设置。 */
	getSettings(): AutomationSettings {
		return { maxConcurrent: this.maxConcurrent };
	}

	/** 立刻观察一轮本地事件（启动时与测试共用）。 */
	async pollEvents(): Promise<void> {
		if (this.stopped || this.pollingEvents) {
			return;
		}
		this.pollingEvents = true;
		try {
			const now = this.now();
			for (const automation of this.store.listAutomations()) {
				if (this.stopped) {
					break;
				}
				if (!automation.enabled || automation.event === undefined) {
					this.eventKeys.delete(automation.id);
					continue;
				}
				if (this.active.size >= this.maxConcurrent) {
					// 槽位满就留着旧签名，腾出槽位后再看这一轮变化
					continue;
				}
				let detection: Awaited<ReturnType<AutomationEventProbe["observe"]>>;
				try {
					detection = await this.eventProbe.observe(
						automation,
						this.eventKeys.get(automation.id),
						this.scratchDir,
					);
				} catch (error) {
					warnLog("automations", "Event probe failed", {
						automationId: automation.id,
						error: errorMessage(error),
					});
					continue;
				}
				if (detection === undefined) {
					continue;
				}
				this.eventKeys.set(automation.id, detection.key);
				if (!detection.trigger) {
					continue;
				}
				if (this.store.listUnfinishedRunsOf(automation.id).length > 0) {
					// 同一任务在跑时事件不排队，丢掉这一下
					continue;
				}
				this.triggerEvent(automation, now);
			}
		} finally {
			this.pollingEvents = false;
		}
	}

	/** 保存调度设置：并发上限取 [1, 16] 的整数，立即生效并落库。 */
	saveSettings(settings: AutomationSettings): AutomationSettings {
		const value = settings.maxConcurrent;
		if (
			!Number.isInteger(value) ||
			value < AUTOMATION_MIN_CONCURRENT ||
			value > AUTOMATION_MAX_CONCURRENT_LIMIT
		) {
			throw new AutomationServiceError(
				`maxConcurrent must be an integer between ${AUTOMATION_MIN_CONCURRENT} and ${AUTOMATION_MAX_CONCURRENT_LIMIT}`,
			);
		}
		this.store.writeMaxConcurrent(value);
		this.maxConcurrent = value;
		this.publishChanged();
		return { maxConcurrent: value };
	}

	/** 任务与最近一次运行的摘要列表。 */
	listSummaries(): AutomationSummary[] {
		return this.store.listAutomations().map((automation) => {
			const lastRun = this.store.lastRunOf(automation.id);
			return { automation, ...(lastRun === undefined ? {} : { lastRun }) };
		});
	}

	/** 某个任务的运行历史；不给 limit 时返回全部记录。 */
	listRuns(automationId: string, limit?: number): AutomationRun[] {
		return this.store.listRuns(automationId, limit);
	}

	/** 新建或更新任务；日程字段变更或停用转启用时从当前时刻重算 `nextRunAt`。 */
	save(draft: AutomationDraft): AutomationDefinition {
		const now = this.now();
		const name = draft.name.trim();
		const prompt = draft.prompt.trim();
		const cwd = draft.cwd.trim();
		const precheckCommand = draft.precheckCommand?.trim();
		const rawAgentId = draft.agentId?.trim();
		const agentId =
			rawAgentId === undefined || rawAgentId.length === 0 || rawAgentId === PI_AGENT_ID
				? undefined
				: rawAgentId;
		if (name.length === 0 || prompt.length === 0) {
			throw new AutomationServiceError("Name and prompt are required");
		}
		const parsed = parseScheduleExpression(draft.rrule);
		if (!parsed.ok) {
			throw new AutomationServiceError(`Invalid schedule (${parsed.reason})`);
		}
		const rrule = parsed.rrule;
		const existing = draft.id === undefined ? undefined : this.store.getAutomation(draft.id);
		if (draft.id !== undefined && existing === undefined) {
			throw new AutomationServiceError("Automation not found");
		}
		let dtstart: number;
		let nextRunAt: number;
		if (existing === undefined) {
			dtstart = now;
			const next = firstOccurrenceAtOrAfter(rrule, dtstart, now);
			if (next === undefined) {
				throw new AutomationServiceError("Invalid schedule (no-occurrence)");
			}
			nextRunAt = next;
		} else {
			dtstart = draft.dtstart;
			const scheduleChanged = rrule !== existing.schedule.rrule || dtstart !== existing.schedule.dtstart;
			const reenabled = !existing.enabled && draft.enabled;
			if (scheduleChanged || reenabled) {
				const next = firstOccurrenceAtOrAfter(rrule, dtstart, now);
				if (next === undefined) {
					throw new AutomationServiceError("Invalid schedule (no-occurrence)");
				}
				nextRunAt = next;
			} else {
				nextRunAt = existing.nextRunAt;
			}
		}
		const definition: AutomationDefinition = {
			id: existing?.id ?? draft.id ?? randomUUID(),
			name,
			prompt,
			schedule: { rrule, dtstart },
			enabled: draft.enabled,
			nextRunAt,
			cwd,
			...(precheckCommand === undefined || precheckCommand.length === 0 ? {} : { precheckCommand }),
			...(draft.reuseSession === true ? { reuseSession: true } : {}),
			...(draft.worktree === true ? { worktree: true } : {}),
			...(draft.event === undefined ? {} : { event: normalizeEvent(draft.event) }),
			...(agentId === undefined ? {} : { agentId }),
			...(draft.model === undefined ? {} : { model: draft.model }),
			...(draft.thinkingLevel === undefined ? {} : { thinkingLevel: draft.thinkingLevel }),
			...(existing?.lastRunAt === undefined ? {} : { lastRunAt: existing.lastRunAt }),
			createdAt: existing?.createdAt ?? now,
			updatedAt: now,
		};
		this.store.saveAutomation(definition);
		this.publishChanged();
		return definition;
	}

	/** 删除任务：先取消未终态运行，再删库（外键级联删运行历史），最后删该任务名下的会话。 */
	async remove(id: string): Promise<void> {
		if (this.store.getAutomation(id) === undefined) {
			throw new AutomationServiceError("Automation not found");
		}
		this.eventKeys.delete(id);
		for (const run of this.store.listUnfinishedRunsOf(id)) {
			const entry = this.active.get(run.id);
			if (entry !== undefined) {
				entry.cancelRequested = true;
				void entry.handle?.abort().catch(() => undefined);
			}
		}
		this.store.removeAutomation(id);
		await this.deleteAutomationSessions?.(id);
		this.publishChanged();
	}

	/** 手动运行：不受 `enabled` 与日程限制，但受单飞与并发上限约束。 */
	runNow(id: string): AutomationRun {
		const automation = this.store.getAutomation(id);
		if (automation === undefined) {
			throw new AutomationServiceError("Automation not found");
		}
		if (this.store.listUnfinishedRunsOf(id).length > 0) {
			throw new AutomationServiceError("This automation already has a run in progress");
		}
		if (this.active.size >= this.maxConcurrent) {
			throw new AutomationServiceError("Too many automation runs in progress");
		}
		const now = this.now();
		const run: AutomationRun = {
			id: randomUUID(),
			automationId: id,
			trigger: "manual",
			status: "pending",
			scheduledFor: now,
			createdAt: now,
		};
		this.store.insertRun(run);
		this.store.touchLastRun(id, now);
		this.publishChanged();
		this.launch(automation, run);
		return run;
	}

	/** 取消一条未终态运行；已终态或不存在时返回 false。 */
	cancelRun(runId: string): boolean {
		const run = this.store.getRun(runId);
		if (run === undefined || isTerminal(run.status)) {
			return false;
		}
		const entry = this.active.get(runId);
		if (entry !== undefined) {
			entry.cancelRequested = true;
			void entry.handle?.abort().catch(() => undefined);
			return true;
		}
		// 不在在飞表里（理论上只剩重启清理前留下的行）：直接落终态
		const updated = this.store.updateRun(runId, {
			status: "cancelled",
			error: "Cancelled",
			finishedAt: this.now(),
		});
		if (updated !== undefined) {
			this.publishChanged();
		}
		return true;
	}

	/** 立刻求一轮到期（启动时与测试共用）。 */
	async runTick(): Promise<void> {
		await this.tick();
	}

	/** 一轮到期求值。 */
	private async tick(): Promise<void> {
		if (this.stopped || this.ticking) {
			return;
		}
		this.ticking = true;
		try {
			const now = this.now();
			for (const automation of this.store.listAutomations()) {
				if (this.stopped) {
					break;
				}
				if (!automation.enabled || automation.nextRunAt > now) {
					continue;
				}
				if (this.store.listUnfinishedRunsOf(automation.id).length > 0) {
					continue;
				}
				if (now - automation.nextRunAt > this.graceMs) {
					this.recordMissed(automation, now);
					continue;
				}
				if (this.active.size >= this.maxConcurrent) {
					continue;
				}
				this.triggerScheduled(automation, now);
			}
		} catch (error) {
			warnLog("automations", "Automation tick failed", { error: errorMessage(error) });
		} finally {
			this.ticking = false;
		}
	}

	/** 错过：记一条 `skipped_missed`（`scheduledFor` 取最近一次错过时刻），并把 `nextRunAt` 推过 now。 */
	private recordMissed(automation: AutomationDefinition, now: number): void {
		let scheduledFor = automation.nextRunAt;
		let next = nextOccurrenceAfter(automation.schedule.rrule, automation.schedule.dtstart, scheduledFor);
		while (next !== undefined && next <= now) {
			scheduledFor = next;
			next = nextOccurrenceAfter(automation.schedule.rrule, automation.schedule.dtstart, next);
		}
		const nextRunAt = next ?? now + FAR_FUTURE_MS;
		const run: AutomationRun = {
			id: randomUUID(),
			automationId: automation.id,
			trigger: "scheduled",
			status: "skipped_missed",
			scheduledFor,
			finishedAt: now,
			createdAt: now,
		};
		this.store.recordScheduledTrigger(automation.id, run, nextRunAt);
		this.publishChanged();
	}

	/** 事件触发：写一条 trigger 为 event 的 pending 运行，不动日程，再启动运行。 */
	private triggerEvent(automation: AutomationDefinition, now: number): void {
		const run: AutomationRun = {
			id: randomUUID(),
			automationId: automation.id,
			trigger: "event",
			status: "pending",
			scheduledFor: now,
			createdAt: now,
		};
		this.store.insertRun(run);
		this.store.touchLastRun(automation.id, now);
		this.publishChanged();
		this.launch(automation, run);
	}

	/** 到期触发：写 pending 运行、推进日程，再启动运行。 */
	private triggerScheduled(automation: AutomationDefinition, now: number): void {
		const occurrence = automation.nextRunAt;
		let next = nextOccurrenceAfter(automation.schedule.rrule, automation.schedule.dtstart, occurrence);
		while (next !== undefined && next <= now) {
			next = nextOccurrenceAfter(automation.schedule.rrule, automation.schedule.dtstart, next);
		}
		const nextRunAt = next ?? now + FAR_FUTURE_MS;
		const run: AutomationRun = {
			id: randomUUID(),
			automationId: automation.id,
			trigger: "scheduled",
			status: "pending",
			scheduledFor: occurrence,
			createdAt: now,
		};
		this.store.recordScheduledTrigger(automation.id, run, nextRunAt, now);
		this.publishChanged();
		this.launch(automation, run);
	}

	/** 启动一次运行并跟踪到终态。 */
	private launch(automation: AutomationDefinition, run: AutomationRun): void {
		const entry: ActiveRun = { automationId: automation.id, cancelRequested: false, timedOut: false };
		this.active.set(run.id, entry);
		void (async () => {
			let timer: ReturnType<typeof setTimeout> | undefined;
			try {
				const precheckCommand = automation.precheckCommand?.trim();
				if (precheckCommand !== undefined && precheckCommand.length > 0) {
					const precheckCwd = automation.cwd.length > 0 ? automation.cwd : this.scratchDir;
					if (precheckCwd === undefined || precheckCwd.length === 0) {
						this.finishRun(run.id, {
							status: "failed",
							error: "No working directory configured",
						});
						return;
					}
					let outcome: PrecheckOutcome;
					try {
						outcome = await this.precheck(precheckCommand, precheckCwd);
					} catch (error) {
						const cancelled = entry.cancelRequested;
						this.finishRun(run.id, {
							status: cancelled ? "cancelled" : "failed",
							error: cancelled ? "Cancelled" : errorMessage(error),
						});
						return;
					}
					if (entry.cancelRequested) {
						this.finishRun(run.id, { status: "cancelled", error: "Cancelled" });
						return;
					}
					if (outcome.timedOut) {
						this.finishRun(run.id, {
							status: "skipped_precheck",
							error: "Precheck timed out",
						});
						return;
					}
					if (outcome.exitCode !== 0) {
						this.finishRun(run.id, {
							status: "skipped_precheck",
							error: precheckFailure(outcome.exitCode, outcome.output),
						});
						return;
					}
				}
				const previousSessionFile =
					automation.reuseSession === true ? this.store.lastSessionFile(automation.id) : undefined;
				const handle = await this.launcher.launch({
					automation,
					run,
					...(previousSessionFile === undefined ? {} : { previousSessionFile }),
				});
				entry.handle = handle;
				if (entry.cancelRequested) {
					await handle.abort().catch(() => undefined);
				}
				const patch: AutomationRunPatch = {
					status: "running",
					startedAt: this.now(),
					...(handle.sessionFile === undefined ? {} : { sessionFile: handle.sessionFile }),
				};
				const updated = this.store.updateRun(run.id, patch);
				if (updated !== undefined) {
					this.publishChanged();
				}
				if (!entry.cancelRequested) {
					timer = setTimeout(() => {
						entry.timedOut = true;
						void handle.abort().catch(() => undefined);
					}, this.runTimeoutMs);
					timer.unref?.();
				}
				const result = await handle.done;
				const status: AutomationRunStatus = entry.timedOut
					? "failed"
					: entry.cancelRequested
						? "cancelled"
						: result.status;
				const error = entry.timedOut
					? "Run timed out"
					: (result.error ?? (status === "cancelled" ? "Cancelled" : undefined));
				this.finishRun(run.id, {
					status,
					...(error === undefined ? {} : { error }),
					...(result.output === undefined ? {} : { output: result.output }),
				});
			} catch (error) {
				const status: AutomationRunStatus = entry.timedOut
					? "failed"
					: entry.cancelRequested
						? "cancelled"
						: "failed";
				this.finishRun(run.id, {
					status,
					error: entry.timedOut ? "Run timed out" : errorMessage(error),
				});
			} finally {
				if (timer !== undefined) {
					clearTimeout(timer);
				}
				this.active.delete(run.id);
			}
		})();
	}

	/** 落终态并推送；运行或任务已不存在（删除后回调迟到）时忽略。 */
	private finishRun(runId: string, patch: AutomationRunPatch): void {
		const updated = this.store.updateRun(runId, { ...patch, finishedAt: this.now() });
		if (updated === undefined) {
			return;
		}
		this.publishChanged();
	}

	private publishChanged(): void {
		this.channel.publishChanged(this.channelUri);
	}
}
