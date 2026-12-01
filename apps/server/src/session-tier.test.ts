import { describe, expect, it } from "vitest";
import { deriveTier, SessionTiers, type TierFacts } from "./session-tier.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;

/** 一份「刚刚活动过、没有任何意图」的事实。 */
function facts(overrides: Partial<TierFacts> = {}): TierFacts {
	return {
		archivedAt: undefined,
		settledOverride: undefined,
		settledAt: undefined,
		lastActivityAt: NOW - 1_000,
		...overrides,
	};
}

describe("层级判定", () => {
	it("归档压过一切：手动收起的标记也被归档盖住", () => {
		const tier = deriveTier(facts({ archivedAt: NOW - 100, settledOverride: "settled", settledAt: NOW }));
		expect(tier).toEqual({ tier: "archived", since: NOW - 100 });
	});

	it("手动收起算已收起，进入时刻取收起时刻", () => {
		expect(deriveTier(facts({ settledOverride: "settled", settledAt: NOW - 5 * DAY }))).toEqual({
			tier: "settled",
			since: NOW - 5 * DAY,
		});
	});

	it("收起时刻缺失时按最后活动时刻兜底排序", () => {
		expect(deriveTier(facts({ settledOverride: "settled", lastActivityAt: NOW - 3 * DAY }))).toEqual({
			tier: "settled",
			since: NOW - 3 * DAY,
		});
	});

	it("活动再久也不会自己变成已收起：时间不参与判定", () => {
		expect(deriveTier(facts({ lastActivityAt: NOW - 90 * DAY }))).toEqual({ tier: "active", since: null });
	});

	it("没有任何记录时算活跃", () => {
		expect(
			deriveTier({
				archivedAt: undefined,
				settledOverride: undefined,
				settledAt: undefined,
				lastActivityAt: undefined,
			}),
		).toEqual({
			tier: "active",
			since: null,
		});
	});
});

describe("SessionTiers 与记录的配合", () => {
	/** 一份最小的记录样本，只留判定用到的字段。 */
	function record(overrides: Partial<Record<string, unknown>> = {}) {
		return {
			id: "s1",
			path: "/tmp/s1.jsonl",
			cwd: "/work/a",
			created: NOW - 90 * DAY,
			name: undefined,
			firstMessage: "",
			lastActivityAt: NOW - 30 * DAY,
			parentSessionPath: undefined,
			size: 1,
			mtimeMs: 1,
			pinnedAt: undefined,
			settledOverride: undefined,
			settledAt: undefined,
			archivedAt: undefined,
			seenAt: 0,
			...overrides,
		};
	}

	it("归档压过收起：解档之后回到活跃区", () => {
		const archived = new SessionTiers({ findByPath: () => record({ archivedAt: NOW - 100 }) } as never);
		expect(archived.of("/tmp/s1.jsonl")).toEqual({ tier: "archived", since: NOW - 100 });

		// 解档清掉归档时刻；收起标记在归档时就没了，所以直接落回活跃区
		const restored = new SessionTiers({ findByPath: () => record() } as never);
		expect(restored.of("/tmp/s1.jsonl")).toEqual({ tier: "active", since: null });
	});

	it("记录里没有这一条时算活跃", () => {
		const tiers = new SessionTiers({ findByPath: () => undefined } as never);
		expect(tiers.of("/tmp/missing.jsonl")).toEqual({ tier: "active", since: null });
	});
});
