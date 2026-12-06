/**
 * 归档一条会话的副作用。
 *
 * 手动归档（RPC 命令）与超期归档（`SessionSweep`）必须写同一份东西，否则两条路的语义会分叉：
 * 一个清掉收起与置顶，另一个留着，恢复之后的落点就不一样了。所以副作用只在这里写一遍。
 *
 * 归档是最高优先级的冻结：置顶让位、收起标记让位，`archived_at` 一写就压过其余意图。
 */
import type { SessionRecord, SessionStore } from "./session-store.ts";

/** 归档需要的三个出口：写意图、驱逐内存行、通知清单。 */
export interface ArchiveTargets {
	/** 会话记录库 */
	store: SessionStore;
	/** 驱逐一条已装载的会话（附带持久化 recordId 以连带清理关联旁路）；没装载时无事发生 */
	evict: (path: string, recordId?: string) => void;
	/** 让清单重读这一条 */
	touched: (path: string) => void;
}

/** 把一条会话写进归档，并让它从侧栏消失。 */
export function archiveSessionRecord(targets: ArchiveTargets, record: SessionRecord, at: number): void {
	targets.store.noteIntent({
		id: record.id,
		archivedAt: at,
		pinnedAt: undefined,
		settledOverride: undefined,
		settledAt: undefined,
	});
	targets.evict(record.path, record.id);
	targets.touched(record.path);
}
