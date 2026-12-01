/**
 * 自动归档：把「已收起且超期」的会话写进归档。
 *
 * 只有一条触发面——**已收起**的会话。活跃区的会话永不自动离开，收起又只能由用户手动触发，
 * 所以这一笔写下去的意图始终是「用户先放了它一边，之后一直没动」。
 *
 * 扫描是幂等的：每次只挑还没归档的那几行，写完再扫一遍不会有新的命中。因此漏跑一次只是
 * 晚一点归档，不会算错，也就不需要补齐逻辑；进程退出时正在写的这一笔由记录库自己保证要么
 * 落盘要么没有。
 *
 * 节奏由 `start()` 定：启动跑一次，之后每 24 小时一次。改保留天数由 RPC 层立刻再跑一次，
 * 用户不必等下一次时钟。
 */
import type { SessionRecord, SessionStore } from "./session-store.ts";

/** 一天的毫秒数。 */
const DAY_MS = 24 * 60 * 60 * 1000;

/** 扫描间隔：一天。归档精度到天就够，更密只会多读几遍表。 */
const DEFAULT_INTERVAL_MS = DAY_MS;

/** 把保留天数换成毫秒。 */
export function retentionMsOf(days: number): number {
	return days * DAY_MS;
}

/** 扫描需要的输入。 */
export interface SessionSweepOptions {
	/** 会话记录库，已收起与归档时刻都从它读 */
	store: SessionStore;
	/** 当前保留期，毫秒；每次扫描现读设置 */
	retentionMs: () => number;
	/** 归档一条：写归档时刻、驱逐内存里的会话、通知清单 */
	archive: (record: SessionRecord, at: number) => void;
	/** 这条会话此刻是不是还在跑：运行中的会话不归档 */
	isBusy?: (path: string) => boolean;
	/** 扫描间隔，毫秒；测试里调小 */
	intervalMs?: number;
	/** 当前时刻，测试里可注入 */
	now?: () => number;
}

/**
 * 超期归档的扫描器。
 *
 * 只写 `archived_at`：不改会话文件、不删任何东西，归档之后仍然可以从设置的归档分区恢复。
 */
export class SessionSweep {
	private readonly options: SessionSweepOptions;
	private timer: ReturnType<typeof setInterval> | undefined;

	constructor(options: SessionSweepOptions) {
		this.options = options;
	}

	/** 扫一遍，返回这次归档了几条。 */
	run(): number {
		const now = this.options.now?.() ?? Date.now();
		const retentionMs = this.options.retentionMs();
		let archived = 0;
		for (const record of this.options.store.list("workspace")) {
			// 置顶是「我还要用它」的显式意图，超期也不归档；已归档的不重复写（扫描要幂等）
			if (
				record.archivedAt !== undefined ||
				record.settledOverride !== "settled" ||
				record.pinnedAt !== undefined
			) {
				continue;
			}
			// 运行中的会话不动它，免得后台扫描把在跑的那一轮强行驱逐
			if (record.path.length > 0 && this.options.isBusy?.(record.path) === true) {
				continue;
			}
			// 从收起时刻算起；老数据只有活动时刻，用它兜底
			const restingSince = record.settledAt ?? record.lastActivityAt ?? record.created;
			if (now - restingSince < retentionMs) {
				continue;
			}
			this.options.archive(record, now);
			archived += 1;
		}
		return archived;
	}

	/** 启动时先跑一次，之后按间隔跑；重复调用无副作用。 */
	start(): void {
		if (this.timer !== undefined) {
			return;
		}
		this.run();
		this.timer = setInterval(() => this.run(), this.options.intervalMs ?? DEFAULT_INTERVAL_MS);
		this.timer.unref?.();
	}

	/** 停掉定时器，不影响已经写下的归档。 */
	stop(): void {
		if (this.timer !== undefined) {
			clearInterval(this.timer);
			this.timer = undefined;
		}
	}
}
