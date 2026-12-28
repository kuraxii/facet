import { describe, expect, it } from "vitest";
import { SessionStatusReporter } from "./status-reporter.ts";
import type { HubAgent, SessionState } from "./types.ts";

function makeRow(overrides: {
	initializing?: boolean;
	isBusy: boolean;
	pendingPromptCount?: number;
	phase?: "idle" | "starting" | "running" | "stopping";
	maintenance?: "compaction" | "retry";
}): SessionState<HubAgent> {
	const agent = {
		isBusy: overrides.isBusy,
		pendingPromptCount: overrides.pendingPromptCount ?? 0,
		currentMaintenance: overrides.maintenance === undefined ? undefined : { kind: overrides.maintenance },
		snapshot: () => ({ phase: overrides.phase ?? "idle" }),
	} as unknown as HubAgent;
	return {
		sessionId: "s1",
		file: "/tmp/s1.jsonl",
		initializing: overrides.initializing,
		agent,
		turnOutcome: undefined,
		seenAt: 0,
		lastStatus: { activity: "idle", turnOutcome: undefined, pendingInput: 0, seenAt: 0 },
	} as unknown as SessionState<HubAgent>;
}

describe("SessionStatusReporter.activityOf", () => {
	const reporter = new SessionStatusReporter();

	it("冷打开静默初始化期间上报 idle，避免侧栏会话临时置顶闪烁", () => {
		const row = makeRow({ initializing: true, isBusy: true, phase: "idle", pendingPromptCount: 0 });
		expect(reporter.activityOf(row)).toBe("idle");
	});

	it("初始化期间出现扩展交互或开始跑轮次时上报 running", () => {
		expect(
			reporter.activityOf(
				makeRow({ initializing: true, isBusy: true, phase: "idle", pendingPromptCount: 1 }),
			),
		).toBe("running");
		expect(
			reporter.activityOf(
				makeRow({ initializing: true, isBusy: true, phase: "running", pendingPromptCount: 0 }),
			),
		).toBe("running");
	});

	it("初始化结束后按 isBusy 正常推导活动态", () => {
		expect(reporter.activityOf(makeRow({ initializing: false, isBusy: true, phase: "idle" }))).toBe(
			"running",
		);
		expect(reporter.activityOf(makeRow({ initializing: false, isBusy: false, phase: "idle" }))).toBe("idle");
	});

	it("压缩中优先于运行中", () => {
		expect(
			reporter.activityOf(makeRow({ initializing: true, isBusy: true, maintenance: "compaction" })),
		).toBe("compacting");
	});
});
