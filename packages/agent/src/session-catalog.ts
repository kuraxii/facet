/**
 * 单个会话文件的摘要读取与缓存。
 *
 * 侧栏的列表来自会话记录（`session.db`），这里只服务两个场合：会话文件变化/首次打开时
 * 读一次那份摘要，以及迁移补行。按文件缓存，用大小与写入时间判断是否还能用，只有变过的
 * 文件才重新读。
 *
 * 缓存不主动过期：文件被删、被改都由调用方给出信号（监听会话目录或会话变化），
 * 找不到文件时也算一次信号，直接丢掉那一条。
 */
import { join } from "node:path";
import type { SessionSummary } from "@facet/protocol";
import { readSessionSummary, statSessionFile } from "./session-scan.ts";

/** 一条缓存：摘要与读它时的文件状态。 */
interface CachedSummary {
	/** 文件字节数 */
	size: number;
	/** 文件写入时间，Unix 毫秒 */
	mtimeMs: number;
	summary: SessionSummary;
}

export class SessionCatalog {
	private readonly cache = new Map<string, CachedSummary>();
	/** 正在读的文件，同一个文件同时只读一次 */
	private readonly pending = new Map<string, Promise<SessionSummary | undefined>>();

	/** 取单个文件的摘要，命中缓存时不读盘。 */
	async summaryOf(file: string): Promise<SessionSummary | undefined> {
		const running = this.pending.get(file);
		if (running !== undefined) {
			return await running;
		}
		const task = this.read(file);
		this.pending.set(file, task);
		try {
			return await task;
		} finally {
			this.pending.delete(file);
		}
	}

	/** 丢掉一个文件的缓存，下次取时重读。文件已经不在时顺带清掉这条摘要。 */
	invalidate(file: string): void {
		this.cache.delete(file);
	}

	/** 丢掉全部缓存，换主机或换会话目录时用。 */
	clear(): void {
		this.cache.clear();
	}

	/** 读一份摘要，文件状态没变时直接用缓存。 */
	private async read(file: string): Promise<SessionSummary | undefined> {
		const stats = await statSessionFile(file);
		if (stats === undefined) {
			this.cache.delete(file);
			return undefined;
		}
		const cached = this.cache.get(file);
		if (cached !== undefined && cached.size === stats.size && cached.mtimeMs === stats.mtimeMs) {
			return cached.summary;
		}
		const summary = await readSessionSummary(file, stats);
		if (summary === undefined) {
			this.cache.delete(file);
			return undefined;
		}
		this.cache.set(file, { size: stats.size, mtimeMs: stats.mtimeMs, summary });
		return summary;
	}
}

/** 会话根目录的默认位置，供调用方在未指定时使用。 */
export function defaultSessionsDir(agentDir: string): string {
	return join(agentDir, "sessions");
}
