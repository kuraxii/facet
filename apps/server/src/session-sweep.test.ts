import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionRecord } from "./session-store.ts";
import { retentionMsOf, SessionSweep } from "./session-sweep.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;

/** 一条记录样本，只留扫描用到的字段。 */
function record(overrides: Partial<SessionRecord> = {}): SessionRecord {
	return {
		id: "s1",
		path: "/tmp/s1.jsonl",
		cwd: "/work/a",
		projectPath: undefined,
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
		automationId: undefined,
		owner: undefined,
		hidden: false,
		...overrides,
	};
}

/** 造一个扫描器，记录它归档了哪些文件。 */
function sweepOf(
	records: readonly SessionRecord[],
	overrides: { days?: number; now?: number; isBusy?: (path: string) => boolean } = {},
) {
	const archived: Array<{ file: string; at: number }> = [];
	const sweep = new SessionSweep({
		store: { list: () => [...records] } as never,
		retentionMs: () => retentionMsOf(overrides.days ?? 7),
		isBusy: overrides.isBusy,
		archive: (item, at) => void archived.push({ file: item.path, at }),
		now: () => overrides.now ?? NOW,
	});
	return { sweep, archived };
}

describe("超期归档扫描", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("已收起且超过保留期的会话被归档", () => {
		const { sweep, archived } = sweepOf([record({ settledOverride: "settled", settledAt: NOW - 8 * DAY })]);
		expect(sweep.run()).toBe(1);
		expect(archived).toEqual([{ file: "/tmp/s1.jsonl", at: NOW }]);
	});

	it("还没到期的收起会话不动", () => {
		const { sweep, archived } = sweepOf([record({ settledOverride: "settled", settledAt: NOW - 6 * DAY })]);
		expect(sweep.run()).toBe(0);
		expect(archived).toEqual([]);
	});

	it("活跃区的会话永不自动归档，无论放了多久", () => {
		const { sweep } = sweepOf([record({ lastActivityAt: NOW - 300 * DAY })]);
		expect(sweep.run()).toBe(0);
	});

	it("置顶的收起会话超期也不归档", () => {
		const { sweep } = sweepOf([
			record({ settledOverride: "settled", settledAt: NOW - 30 * DAY, pinnedAt: NOW - 40 * DAY }),
		]);
		expect(sweep.run()).toBe(0);
	});

	it("还在跑的会话即便超期也不归档", () => {
		const { sweep } = sweepOf([record({ settledOverride: "settled", settledAt: NOW - 30 * DAY })], {
			isBusy: (path) => path === "/tmp/s1.jsonl",
		});
		expect(sweep.run()).toBe(0);
	});

	it("已经归档的不再处理", () => {
		const { sweep } = sweepOf([
			record({ settledOverride: "settled", settledAt: NOW - 30 * DAY, archivedAt: NOW - 1 * DAY }),
		]);
		expect(sweep.run()).toBe(0);
	});

	it("收起时刻缺失时按最后活动时刻算", () => {
		const { sweep } = sweepOf([record({ settledOverride: "settled", lastActivityAt: NOW - 9 * DAY })]);
		expect(sweep.run()).toBe(1);
	});

	it("保留期改小之后立刻命中原本还差的会话", () => {
		const records = [record({ settledOverride: "settled", settledAt: NOW - 2 * DAY })];
		expect(sweepOf(records).sweep.run()).toBe(0);
		expect(sweepOf(records, { days: 1 }).sweep.run()).toBe(1);
	});

	it("启动时立刻扫一次，之后按间隔扫；stop 之后不再扫", () => {
		vi.useFakeTimers();
		const calls: number[] = [];
		const sweep = new SessionSweep({
			store: { list: () => [] } as never,
			retentionMs: () => retentionMsOf(7),
			archive: () => {},
			intervalMs: DAY,
			now: () => {
				calls.push(NOW);
				return NOW;
			},
		});
		sweep.start();
		sweep.start();
		expect(calls).toHaveLength(1);
		vi.advanceTimersByTime(DAY);
		expect(calls).toHaveLength(2);
		sweep.stop();
		vi.advanceTimersByTime(3 * DAY);
		expect(calls).toHaveLength(2);
	});
});
