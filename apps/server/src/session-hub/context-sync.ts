/**
 * 会话系统上下文单调代次同步器。
 *
 * 将所有影响系统上下文的配置变更（全局或项目级）收口为单调递增的代次：
 * - 空闲且支持重载的活跃会话通过微任务调度串行重载；
 * - 正在打开、初始化、运行、压缩或等待扩展交互的会话只抬高目标代次，回到空闲后自动补齐；
 * - 重载在途时再次变更会合并到下一轮重载，不并发冲突也不丢失最终状态。
 */
import { matchesSystemContextScope, normalizeProjectPath, type SystemContextScope } from "@facet/agent";
import { warnLog } from "../log.ts";
import { SessionBusyError } from "./errors.ts";
import type { HubAgent, SessionState } from "./types.ts";

interface SyncEntry {
	/** 该会话已完成或已收敛（非忙失败）的最高代次 */
	appliedEpoch: number;
	/** 该会话需要追平的目标代次 */
	targetEpoch: number;
	/** 是否已安排微任务或正在执行重载 */
	scheduled: boolean;
}

/** 同步器依赖，均由 SessionHub 提供。 */
export interface SessionContextSyncOptions<A extends HubAgent> {
	getRow(sessionId: string): SessionState<A> | undefined;
	listRows(): Iterable<SessionState<A>>;
	isArchived(file: string | undefined): boolean;
	/**
	 * 在会话串行队列内执行重载。
	 *
	 * 返回 `true` 表示确实调用了 `agent.reload()`；返回 `false` 表示执行瞬间会话已忙或不支持重载，
	 * 同步器会保留 `targetEpoch` 等待下次空闲。
	 */
	reloadRow(sessionId: string): Promise<boolean>;
}

/** 按作用域维护系统上下文代次并协调活跃会话自动重载。 */
export class SessionContextSync<A extends HubAgent> {
	private readonly options: SessionContextSyncOptions<A>;
	private readonly entries = new Map<string, SyncEntry>();
	private readonly projectEpochs = new Map<string, number>();
	private readonly pendingTasks = new Set<Promise<void>>();
	private epoch = 0;
	private globalEpoch = 0;
	private disposed = false;

	constructor(options: SessionContextSyncOptions<A>) {
		this.options = options;
	}

	/** 当前全局单调代次；建/开/分叉会话前捕获，用来识别构造窗口内的变更。 */
	currentEpoch(): number {
		return this.epoch;
	}

	/** 指定会话当前的目标代次；手动重载前捕获，成功后用来推进已应用水位。 */
	targetEpochOf(sessionId: string): number {
		return this.entries.get(sessionId)?.targetEpoch ?? this.epoch;
	}

	/** 登记新建或刚装载完成的会话，若构造期间已发生适用变更则立刻排队补齐。 */
	track(row: SessionState<A>, startEpoch: number): void {
		if (this.disposed) {
			return;
		}
		const cwd = row.agent?.snapshot().cwd ?? "";
		const latest = this.latestEpochForCwd(cwd);
		const existing = this.entries.get(row.sessionId);
		const entry: SyncEntry = {
			appliedEpoch: existing ? Math.min(existing.appliedEpoch, startEpoch) : startEpoch,
			targetEpoch: Math.max(existing?.targetEpoch ?? 0, startEpoch, latest),
			scheduled: existing?.scheduled ?? false,
		};
		this.entries.set(row.sessionId, entry);
		this.maybeReload(row);
	}

	/**
	 * 标记某作用域的系统上下文已变更。
	 *
	 * 匹配到的活跃会话都会被抬高 `targetEpoch`；空闲会话立即调度微任务重载，忙碌会话等回到空闲后补齐。
	 */
	invalidate(scope: SystemContextScope): void {
		if (this.disposed) {
			return;
		}
		this.epoch += 1;
		if (scope.kind === "global") {
			this.globalEpoch = this.epoch;
		} else if (scope.cwd.trim().length > 0) {
			this.projectEpochs.set(normalizeProjectPath(scope.cwd), this.epoch);
		} else {
			return;
		}

		for (const row of this.options.listRows()) {
			const entry = this.entries.get(row.sessionId);
			if (row.phase === "opening" || row.agent === undefined) {
				// 正在装载的会话还拿不到 cwd，先给全局变更记账；项目级变更会在 track() 补查 projectEpochs
				if (scope.kind === "global" && entry !== undefined) {
					entry.targetEpoch = Math.max(entry.targetEpoch, this.epoch);
				}
				continue;
			}
			const cwd = row.agent.snapshot().cwd;
			if (!matchesSystemContextScope(scope, cwd)) {
				continue;
			}
			const nextEntry = entry ?? {
				appliedEpoch: this.epoch - 1,
				targetEpoch: this.epoch,
				scheduled: false,
			};
			nextEntry.targetEpoch = Math.max(nextEntry.targetEpoch, this.epoch);
			this.entries.set(row.sessionId, nextEntry);
			this.maybeReload(row);
		}
	}

	/** 手动重载成功后推进该会话的已应用水位；若期间又有新变更则继续补齐。 */
	markSynced(sessionId: string, toEpoch: number): void {
		const entry = this.entries.get(sessionId);
		if (entry === undefined) {
			return;
		}
		entry.appliedEpoch = Math.max(entry.appliedEpoch, toEpoch);
		const row = this.options.getRow(sessionId);
		if (row !== undefined) {
			this.maybeReload(row);
		}
	}

	/** 若指定会话落后于目标代次且当前完全空闲，则安排微任务串行重载。 */
	maybeReload(row: SessionState<A>): void {
		if (this.disposed) {
			return;
		}
		const entry = this.entries.get(row.sessionId);
		if (entry === undefined || entry.scheduled || entry.appliedEpoch >= entry.targetEpoch) {
			return;
		}
		if (!this.canReloadNow(row)) {
			return;
		}
		entry.scheduled = true;
		const task = new Promise<void>((resolve) => {
			queueMicrotask(() => {
				void this.runReload(row.sessionId).finally(resolve);
			});
		});
		this.pendingTasks.add(task);
		void task.finally(() => {
			this.pendingTasks.delete(task);
		});
	}

	/** 移除已释放会话的代次记录。 */
	forget(sessionId: string): void {
		this.entries.delete(sessionId);
	}

	/** 停止后续调度并清空代次表。 */
	dispose(): void {
		this.disposed = true;
		this.entries.clear();
		this.projectEpochs.clear();
	}

	/** 等待所有在途的自动重载微任务与队列执行结束（供测试与优雅停机使用）。 */
	async waitUntilSettled(): Promise<void> {
		while (this.pendingTasks.size > 0) {
			await Promise.all([...this.pendingTasks]);
		}
	}

	private latestEpochForCwd(cwd: string): number {
		if (cwd.trim().length === 0) {
			return this.globalEpoch;
		}
		return Math.max(this.globalEpoch, this.projectEpochs.get(normalizeProjectPath(cwd)) ?? 0);
	}

	private canReloadNow(row: SessionState<A>): boolean {
		const agent = row.agent;
		if (row.phase === "opening" || agent === undefined || agent.reload === undefined) {
			return false;
		}
		if (this.options.isArchived(row.file)) {
			return false;
		}
		if (agent.isBusy || agent.pendingPromptCount > 0) {
			return false;
		}
		return true;
	}

	private async runReload(sessionId: string): Promise<void> {
		const entry = this.entries.get(sessionId);
		const row = this.options.getRow(sessionId);
		if (this.disposed || entry === undefined || row === undefined) {
			if (entry !== undefined) {
				entry.scheduled = false;
			}
			return;
		}
		if (entry.appliedEpoch >= entry.targetEpoch || !this.canReloadNow(row)) {
			entry.scheduled = false;
			return;
		}
		const attemptEpoch = entry.targetEpoch;
		let shouldContinue = true;
		try {
			const reloaded = await this.options.reloadRow(sessionId);
			if (reloaded) {
				entry.appliedEpoch = Math.max(entry.appliedEpoch, attemptEpoch);
			} else {
				// 执行瞬间已忙碌或暂不可重载：等待下一次空闲事件再补齐，避免微任务空转
				shouldContinue = false;
			}
		} catch (error) {
			if (error instanceof SessionBusyError) {
				shouldContinue = false;
			} else {
				// 非忙错误推进本次尝试水位避免死循环；下次配置修正变更会推高 targetEpoch 再重试
				entry.appliedEpoch = Math.max(entry.appliedEpoch, attemptEpoch);
				warnLog("sessions", "Auto-reload after system context change failed", {
					sessionId,
					error: error instanceof Error ? error.message : String(error),
				});
			}
		} finally {
			entry.scheduled = false;
		}
		// 若重载期间又有新的变更把 targetEpoch 推高，合并补跑一次
		const currentRow = this.options.getRow(sessionId);
		if (
			shouldContinue &&
			!this.disposed &&
			currentRow !== undefined &&
			entry.appliedEpoch < entry.targetEpoch
		) {
			this.maybeReload(currentRow);
		}
	}
}
