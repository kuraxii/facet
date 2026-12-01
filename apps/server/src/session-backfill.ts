/**
 * 会话记录的迁移补行。
 *
 * 升级后旧会话在 `session.db` 里还没有行，而侧栏要的名字、首条消息与最后活动时刻都存在
 * 会话文件里。这里把会话目录整份扫一遍，按会话补上事件组，只补一次。
 *
 * 三条约束决定了它的形状：
 *
 * - **不阻塞首屏**：本机 673 个文件 / 1907 MB 整份扫约 4 秒，所以按批推进、批与批之间让出
 *   事件循环，侧栏先按已有记录渲染，补到一行就能多用一行；
 * - **可续跑**：跳过 `(size, mtime_ms)` 与记录一致的文件，进程中途退出后重跑只会补剩下的；
 * - **不写事件组以外的字段**：用户意图（置顶、收起、归档、已读水位）与文件内容无关，扫描
 *   没有资格覆盖它们。
 *
 * 常态路径上没有它：只有升级后补行与事件组被外部写者改坏时的校正会调用。
 */
import { stat } from "node:fs/promises";
import { listSessionFiles } from "@facet/agent";
import type { SessionSummary } from "@facet/protocol";
import { debugLog } from "./log.ts";
import type { SessionEventFields, SessionRecord, SessionStore } from "./session-store.ts";

/**
 * 摘要加文件状态转成事件组字段。
 *
 * 补行与 watcher 触发的校正共用同一份映射：两处各写一遍迟早会分叉，而校正令牌只要有一
 * 处写错就会一直重扫同一份文件。
 */
export function eventFieldsOf(
	summary: SessionSummary,
	stats: { size: number; mtimeMs: number },
): SessionEventFields {
	return {
		id: summary.id,
		path: summary.path,
		cwd: summary.cwd,
		created: summary.created,
		name: summary.name,
		firstMessage: summary.firstMessage,
		// 摘要的 modified 是最后一条内容的时间；文件被外部改写过时它就是最后一次写入
		lastActivityAt: summary.modified,
		parentSessionPath: summary.parentSessionPath,
		size: stats.size,
		mtimeMs: Math.round(stats.mtimeMs),
	};
}

/** 一批处理的文件数，缺省值偏小：单个大文件解析慢，批次大了会明显拖住一帧。 */
const DEFAULT_BATCH_SIZE = 8;

/** 批与批之间让出的时间，毫秒。 */
const DEFAULT_PAUSE_MS = 60;

export interface SessionBackfillOptions {
	/** 会话根目录 */
	sessionsDir: string;
	/** 会话记录库 */
	store: SessionStore;
	/** 取一个会话文件的摘要，读盘与缓存交给工厂 */
	summaryOf: (file: string) => Promise<SessionSummary | undefined>;
	/** 一批处理的文件数 */
	batchSize?: number;
	/** 批与批之间让出的时间 */
	pauseMs?: number;
}

/** 一次补行的结果。 */
export interface BackfillResult {
	/** 会话目录里的文件总数 */
	total: number;
	/** 跳过（记录里的 size/mtime 与磁盘一致）的文件数 */
	skipped: number;
	/** 补上事件组的文件数 */
	written: number;
	/** 读不出摘要而跳过的文件数 */
	unreadable: number;
}

/**
 * 迁移补行。
 *
 * 同一份会话目录只该有一个实例在跑；`run()` 并发调用共用同一次扫描，进程关闭时调 `stop()`
 * 让它在当前批结束后收手。
 */
export class SessionBackfill {
	private readonly options: SessionBackfillOptions;
	/** 进行中的扫描，并发调用共用 */
	private pending: Promise<BackfillResult> | undefined;
	private stopped = false;

	constructor(options: SessionBackfillOptions) {
		this.options = options;
	}

	/** 已经停掉时不再开新的一轮。 */
	stop(): void {
		this.stopped = true;
	}

	/** 跑一次补行；已经在跑时返回同一次的结果。 */
	run(): Promise<BackfillResult> {
		if (this.pending !== undefined) {
			return this.pending;
		}
		this.pending = this.scan().finally(() => {
			this.pending = undefined;
		});
		return this.pending;
	}

	private async scan(): Promise<BackfillResult> {
		const files = await listSessionFiles(this.options.sessionsDir);
		const result: BackfillResult = { total: files.length, skipped: 0, written: 0, unreadable: 0 };
		const batchSize = this.options.batchSize ?? DEFAULT_BATCH_SIZE;
		const pauseMs = this.options.pauseMs ?? DEFAULT_PAUSE_MS;
		for (let start = 0; start < files.length; start += batchSize) {
			if (this.stopped) {
				break;
			}
			const batch = files.slice(start, start + batchSize);
			const records: SessionEventFields[] = [];
			for (const file of batch) {
				const fields = await this.fieldsOf(file);
				if (fields === undefined) {
					result.unreadable += 1;
					continue;
				}
				if (fields === "unchanged") {
					result.skipped += 1;
					continue;
				}
				records.push(fields);
			}
			// 一批一个事务：中断时最多丢掉这一批，重跑会按 size/mtime 补齐
			this.options.store.upsertEvents(records);
			result.written += records.length;
			if (pauseMs > 0) {
				await new Promise((resolve) => setTimeout(resolve, pauseMs));
			}
		}
		debugLog("sessions", "Session record backfill finished", result);
		return result;
	}

	/**
	 * 一个文件的事件组字段。
	 *
	 * 先按路径看记录里的校正令牌，`(size, mtime_ms)` 与磁盘一致时直接返回 `unchanged`：这一步
	 * 不读会话文件。解析一份大会话是这里最贵的动作，佺完再按 `summary.id` 比对等于白扫一遍。
	 */
	private async fieldsOf(file: string): Promise<SessionEventFields | "unchanged" | undefined> {
		const info = await stat(file).catch(() => undefined);
		if (info === undefined) {
			return undefined;
		}
		if (unchangedSince(this.options.store.findByPath(file), info.size, info.mtimeMs)) {
			return "unchanged";
		}
		const summary = await this.options.summaryOf(file).catch(() => undefined);
		if (summary === undefined) {
			return undefined;
		}
		// 路径改过名但 id 没变时，按路径查不到，还得回到 id 上再判一次
		if (unchangedSince(this.options.store.get(summary.id), info.size, info.mtimeMs)) {
			return "unchanged";
		}
		return eventFieldsOf(summary, { size: info.size, mtimeMs: info.mtimeMs });
	}
}

/** 记录里的校正令牌与磁盘一致，且已有可用的事件组字段。 */
function unchangedSince(known: SessionRecord | undefined, size: number, mtimeMs: number): boolean {
	return (
		known !== undefined &&
		known.path.length > 0 &&
		known.size === size &&
		known.mtimeMs !== undefined &&
		Math.abs(known.mtimeMs - mtimeMs) < 1
	);
}
