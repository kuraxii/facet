/**
 * 会话层级（活跃 / 已收起 / 已归档）的判定。
 *
 * 三层里只有两种会让会话离开活跃区：
 *
 * - **收起**：用户手动命令，写 `settled_override`；
 * - **归档**：用户手动命令，或 `SessionSweep` 在「已收起且超期」时写入。
 *
 * 所以判定是纯查表，不读时间、不读运行状态——时间只影响扫描，不影响这里。曾经按保留期
 * 自动收起、以及「运行中/待答不许沉」那类护栏都随自动收起一起退场：既然只有用户能把
 * 会话移出活跃区，就不需要再用事实去覆盖它。
 *
 * 判定顺序固定（见 `docs/session-lifecycle.md` §5.2）：归档压过一切，其余看是否手动收起。
 */
import type { SessionTierInfo } from "@facet/protocol";
import type { SessionRecord, SessionStore } from "./session-store.ts";

/** 判定需要的全部输入。 */
export interface TierFacts {
	/** 归档时刻，非空即已归档 */
	archivedAt: number | undefined;
	/** 手动收起的标记与时刻 */
	settledOverride: "settled" | undefined;
	settledAt: number | undefined;
	/** 最后一条内容的时间戳，收起时刻缺失时用它兜底排序 */
	lastActivityAt: number | undefined;
}

/** 由记录里的意图算出层级。 */
export function deriveTier(facts: TierFacts): SessionTierInfo {
	if (facts.archivedAt !== undefined) {
		return { tier: "archived", since: facts.archivedAt };
	}
	if (facts.settledOverride === "settled") {
		return { tier: "settled", since: facts.settledAt ?? facts.lastActivityAt ?? null };
	}
	return { tier: "active", since: null };
}

/**
 * 按会话文件给出层级结论。
 *
 * 清单读取与每一次推送都走这里，保证两条路算出同一份结果：某条会话在列表里显示在哪一档，
 * 与它变化时推的那一条完全一致。
 */
export class SessionTiers {
	private readonly store: SessionStore;

	constructor(store: SessionStore) {
		this.store = store;
	}

	/** 一条记录的层级。记录不存在时按「没有意图的空记录」算。 */
	ofRecord(record: SessionRecord | undefined): SessionTierInfo {
		return deriveTier({
			archivedAt: record?.archivedAt,
			settledOverride: record?.settledOverride,
			settledAt: record?.settledAt,
			lastActivityAt: record?.lastActivityAt,
		});
	}

	/** 按会话文件给出层级；记录里还没有这一条时按路径查。 */
	of(file: string): SessionTierInfo {
		return this.ofRecord(this.store.findByPath(file));
	}
}
