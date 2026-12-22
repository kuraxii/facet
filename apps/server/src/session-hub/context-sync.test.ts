import { describe, expect, it, vi } from "vitest";
import { SessionContextSync } from "./context-sync.ts";
import { SessionBusyError } from "./errors.ts";
import type { HubAgent, SessionState } from "./types.ts";

interface MockAgentState {
	cwd: string;
	isBusy: boolean;
	pendingPromptCount: number;
	hasReload: boolean;
}

function makeRow(sessionId: string, state: MockAgentState, file?: string): SessionState<HubAgent> {
	const agent = {
		id: sessionId,
		file,
		get isBusy() {
			return state.isBusy;
		},
		get pendingPromptCount() {
			return state.pendingPromptCount;
		},
		snapshot: () => ({ cwd: state.cwd }),
		...(state.hasReload ? { reload: async () => {} } : {}),
	} as unknown as HubAgent;

	return {
		sessionId,
		file,
		agent,
		phase: "open",
		holders: new Set(),
		holds: 0,
		pendingRelease: false,
		tail: Promise.resolve(),
		opening: undefined,
		closeTimer: undefined,
		cancelEpoch: 0,
		wasCompacting: false,
		turnOutcome: undefined,
		seenAt: 0,
		lastStatus: { activity: "idle", turnOutcome: undefined, pendingInput: 0, seenAt: 0 },
		lastUsedAt: 0,
		channels: new Map(),
		unsubscribe: undefined,
		inheritFrom: undefined,
		automation: false,
		automationId: undefined,
	} as unknown as SessionState<HubAgent>;
}

describe("SessionContextSync", () => {
	it("global 变更立即重载全部空闲会话，project 变更仅重载匹配目录", async () => {
		const rows = new Map<string, SessionState<HubAgent>>();
		const reloads: string[] = [];
		const sync = new SessionContextSync<HubAgent>({
			getRow: (id) => rows.get(id),
			listRows: () => rows.values(),
			isArchived: () => false,
			reloadRow: async (id) => {
				reloads.push(id);
				return true;
			},
		});

		const a = makeRow("a", { cwd: "/repo/a", isBusy: false, pendingPromptCount: 0, hasReload: true });
		const b = makeRow("b", { cwd: "/repo/b", isBusy: false, pendingPromptCount: 0, hasReload: true });
		rows.set("a", a);
		rows.set("b", b);
		sync.track(a, 0);
		sync.track(b, 0);

		sync.invalidate({ kind: "project", cwd: "/repo/a/" });
		await sync.waitUntilSettled();
		expect(reloads).toEqual(["a"]);

		sync.invalidate({ kind: "global" });
		await sync.waitUntilSettled();
		expect(reloads).toEqual(["a", "a", "b"]);
	});

	it("忙碌或有排队消息的会话延后重载，回到空闲后自动补齐", async () => {
		const rows = new Map<string, SessionState<HubAgent>>();
		const state: MockAgentState = { cwd: "/repo/a", isBusy: true, pendingPromptCount: 0, hasReload: true };
		const reloads: string[] = [];
		const sync = new SessionContextSync<HubAgent>({
			getRow: (id) => rows.get(id),
			listRows: () => rows.values(),
			isArchived: () => false,
			reloadRow: async (id) => {
				reloads.push(id);
				return true;
			},
		});

		const row = makeRow("s1", state);
		rows.set("s1", row);
		sync.track(row, 0);

		sync.invalidate({ kind: "global" });
		await sync.waitUntilSettled();
		expect(reloads).toEqual([]);

		// 仍有排队消息时也不提前重载
		state.isBusy = false;
		state.pendingPromptCount = 1;
		sync.maybeReload(row);
		await sync.waitUntilSettled();
		expect(reloads).toEqual([]);

		state.pendingPromptCount = 0;
		sync.maybeReload(row);
		await sync.waitUntilSettled();
		expect(reloads).toEqual(["s1"]);
	});

	it("重载在途时连续变更会合并补跑一次，不并发也不丢失", async () => {
		const rows = new Map<string, SessionState<HubAgent>>();
		let active = 0;
		let maxConcurrent = 0;
		let calls = 0;
		let releaseFirst!: () => void;
		const firstGate = new Promise<void>((resolve) => {
			releaseFirst = resolve;
		});

		const sync = new SessionContextSync<HubAgent>({
			getRow: (id) => rows.get(id),
			listRows: () => rows.values(),
			isArchived: () => false,
			reloadRow: async () => {
				calls += 1;
				active += 1;
				maxConcurrent = Math.max(maxConcurrent, active);
				try {
					if (calls === 1) {
						await firstGate;
					}
					return true;
				} finally {
					active -= 1;
				}
			},
		});

		const row = makeRow("s1", { cwd: "/repo/a", isBusy: false, pendingPromptCount: 0, hasReload: true });
		rows.set("s1", row);
		sync.track(row, 0);

		sync.invalidate({ kind: "global" });
		await Promise.resolve();
		sync.invalidate({ kind: "global" });
		sync.invalidate({ kind: "global" });
		releaseFirst();
		await sync.waitUntilSettled();

		expect(calls).toBe(2);
		expect(maxConcurrent).toBe(1);
	});

	it("跳过已归档与无 reload 的 ACP 会话，非忙失败不死循环且下次变更可重试", async () => {
		const rows = new Map<string, SessionState<HubAgent>>();
		const reloadRow = vi
			.fn<(id: string) => Promise<boolean>>()
			.mockRejectedValueOnce(new Error("broken config"))
			.mockResolvedValueOnce(true);

		const sync = new SessionContextSync<HubAgent>({
			getRow: (id) => rows.get(id),
			listRows: () => rows.values(),
			isArchived: (file) => file === "/archived.jsonl",
			reloadRow,
		});

		const archived = makeRow(
			"arch",
			{ cwd: "/repo/a", isBusy: false, pendingPromptCount: 0, hasReload: true },
			"/archived.jsonl",
		);
		const acp = makeRow("acp", { cwd: "/repo/a", isBusy: false, pendingPromptCount: 0, hasReload: false });
		const live = makeRow("live", { cwd: "/repo/a", isBusy: false, pendingPromptCount: 0, hasReload: true });
		rows.set("arch", archived);
		rows.set("acp", acp);
		rows.set("live", live);
		sync.track(archived, 0);
		sync.track(acp, 0);
		sync.track(live, 0);

		sync.invalidate({ kind: "global" });
		await sync.waitUntilSettled();
		expect(reloadRow).toHaveBeenCalledTimes(1);
		expect(reloadRow).toHaveBeenCalledWith("live");

		// 同代次再次触发 maybeReload 不会死循环重试
		sync.maybeReload(live);
		await sync.waitUntilSettled();
		expect(reloadRow).toHaveBeenCalledTimes(1);

		// 新变更推进代次后会重新尝试
		sync.invalidate({ kind: "global" });
		await sync.waitUntilSettled();
		expect(reloadRow).toHaveBeenCalledTimes(2);
	});

	it("SessionBusyError 不推进已应用水位，等空闲后补齐", async () => {
		const rows = new Map<string, SessionState<HubAgent>>();
		const reloadRow = vi
			.fn<(id: string) => Promise<boolean>>()
			.mockRejectedValueOnce(new SessionBusyError("s1"))
			.mockResolvedValueOnce(true);

		const sync = new SessionContextSync<HubAgent>({
			getRow: (id) => rows.get(id),
			listRows: () => rows.values(),
			isArchived: () => false,
			reloadRow,
		});

		const row = makeRow("s1", { cwd: "/repo/a", isBusy: false, pendingPromptCount: 0, hasReload: true });
		rows.set("s1", row);
		sync.track(row, 0);

		sync.invalidate({ kind: "global" });
		await sync.waitUntilSettled();
		expect(reloadRow).toHaveBeenCalledTimes(1);

		sync.maybeReload(row);
		await sync.waitUntilSettled();
		expect(reloadRow).toHaveBeenCalledTimes(2);
	});

	it("构造窗口期内发生的变更会在 track 时立即补齐", async () => {
		const rows = new Map<string, SessionState<HubAgent>>();
		const reloads: string[] = [];
		const sync = new SessionContextSync<HubAgent>({
			getRow: (id) => rows.get(id),
			listRows: () => rows.values(),
			isArchived: () => false,
			reloadRow: async (id) => {
				reloads.push(id);
				return true;
			},
		});

		const startEpoch = sync.currentEpoch();
		sync.invalidate({ kind: "project", cwd: "/repo/a" });
		const row = makeRow("late", { cwd: "/repo/a", isBusy: false, pendingPromptCount: 0, hasReload: true });
		rows.set("late", row);
		sync.track(row, startEpoch);
		await sync.waitUntilSettled();
		expect(reloads).toEqual(["late"]);
	});
});
