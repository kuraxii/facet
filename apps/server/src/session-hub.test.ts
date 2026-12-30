import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import type {
	ActionFrame,
	ContextBreakdown,
	ContextUsage,
	Entry,
	SessionEvent,
	SessionEventListener,
	SessionSnapshot,
	SessionStatus,
	SlashCommand,
} from "@facet/protocol";
import { makeChannel } from "@facet/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	type ActionSink,
	type AgentFactory,
	type HubAgent,
	SessionArchivedError,
	SessionBusyError,
	SessionConflictError,
	SessionHub,
} from "./session-hub.ts";

const IDLE_MS = 1000;

/**
 * 会话文件路径。
 *
 * 用例里的样本写在 `/tmp` 下，主机拿到之后会解析成本平台的绝对路径；这里走同一个规则，
 * Linux 上是 `/tmp/s1.jsonl`，Windows 上是 `D:\tmp\s1.jsonl`。
 */
function at(name: string): string {
	return resolve("/tmp", name);
}

/** 最小可用的消息条目，用例只需要 id 与顺序。 */
function messageEntry(id: string, parentId: string | null): Entry {
	return {
		id,
		parentId,
		kind: "message",
		timestamp: "2026-11-08T00:00:00Z",
		message: {
			role: "assistant",
			content: [{ type: "text", text: id }],
			provider: "p",
			model: "m",
			usage: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				reasoning: 0,
				totalTokens: 0,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason: "stop",
			timestamp: 1,
		},
	};
}

class FakeAgent implements HubAgent {
	readonly id: string;
	readonly file: string | undefined;
	busy = false;
	disposed = false;
	private readonly listeners = new Set<SessionEventListener>();

	constructor(id: string, file?: string) {
		this.id = id;
		this.file = file;
	}

	async initialize(): Promise<void> {}
	respondUi(): boolean {
		return false;
	}
	cancelUi(): void {}

	readonly pendingPromptCount = 0;

	get isBusy(): boolean {
		return this.busy;
	}

	/** 假 agent 不跑压缩，维护动作恒为空。 */
	get currentMaintenance(): undefined {
		return undefined;
	}

	subscribe(listener: SessionEventListener): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	/** 已写盘的条目,用例按需填 */
	readonly stored: Entry[] = [];

	/** 按页取条目，游标为空表示从末尾开始 */
	entryPage(
		cursor: string | undefined,
		limit: number,
		direction: "older" | "newer" = "older",
	): { entries: Entry[]; nextCursor: string | undefined } {
		const size = Math.max(1, limit);
		if (direction === "newer") {
			if (cursor === undefined) {
				throw new Error("cursor is required");
			}
			const index = this.stored.findIndex((entry) => entry.id === cursor);
			if (index < 0) {
				throw new Error(`unknown session entry: ${cursor}`);
			}
			const start = index + 1;
			const end = Math.min(this.stored.length, start + size);
			const window = this.stored.slice(start, end);
			return {
				entries: window,
				nextCursor: end < this.stored.length ? window[window.length - 1]?.id : undefined,
			};
		}
		if (cursor === undefined) {
			const start = Math.max(0, this.stored.length - size);
			return {
				entries: this.stored.slice(start),
				nextCursor: start > 0 ? this.stored[start]?.id : undefined,
			};
		}
		const index = this.stored.findIndex((entry) => entry.id === cursor);
		if (index < 0) {
			throw new Error(`unknown session entry: ${cursor}`);
		}
		const start = Math.max(0, index - size);
		return {
			entries: this.stored.slice(start, index),
			nextCursor: start > 0 ? this.stored[start]?.id : undefined,
		};
	}

	entryWindow(
		anchorEntryId: string,
		before: number,
		after: number,
	): { entries: Entry[]; olderCursor: string | undefined; newerCursor: string | undefined } {
		const index = this.stored.findIndex((entry) => entry.id === anchorEntryId);
		if (index < 0) {
			throw new Error(`unknown session entry: ${anchorEntryId}`);
		}
		const start = Math.max(0, index - before);
		const end = Math.min(this.stored.length, index + after + 1);
		const window = this.stored.slice(start, end);
		return {
			entries: window,
			olderCursor: start > 0 ? window[0]?.id : undefined,
			newerCursor: end < this.stored.length ? window[window.length - 1]?.id : undefined,
		};
	}

	sessionOutline() {
		return [];
	}

	/** 分叉点：取给定条目在 stored 里的前一条 */
	entryBefore(entryId: string): string | null {
		const index = this.stored.findIndex((entry) => entry.id === entryId);
		if (index <= 0) {
			return null;
		}
		return this.stored[index - 1]?.id ?? null;
	}

	/** 取边界之后的条目，用例按 stored 尾部模拟 */
	entriesAfter(afterEntryId: string | null): { entries: Entry[]; leafId: string | null } {
		const index = afterEntryId === null ? -1 : this.stored.findIndex((entry) => entry.id === afterEntryId);
		if (afterEntryId !== null && index < 0) {
			throw new Error(`unknown session entry: ${afterEntryId}`);
		}
		const leaf = this.stored[this.stored.length - 1];
		return { entries: this.stored.slice(index + 1), leafId: leaf?.id ?? null };
	}

	/** 手动压缩：用例里只记下调用次数 */
	compactCalls = 0;

	async compact(): Promise<void> {
		this.compactCalls += 1;
	}

	contextUsage(): ContextUsage | undefined {
		return undefined;
	}

	contextBreakdown(): ContextBreakdown {
		return {
			contextWindow: 0,
			reportedTokens: null,
			reportedPercent: null,
			estimatedTokens: 0,
			categories: [],
			hiddenTools: [],
			compactions: 0,
		};
	}

	stats() {
		return this.snapshot().stats;
	}

	commands(): SlashCommand[] {
		return [{ name: "命令", source: "extension", handler: "pi" }];
	}

	snapshot(): SessionSnapshot {
		return {
			id: this.id,
			file: this.file,
			cwd: "/tmp",
			name: `会话 ${this.id}`,
			phase: this.busy ? "running" : "idle",
			maintenance: undefined,
			model: undefined,
			thinkingLevel: "medium",
			availableThinkingLevels: ["medium"],
			activeToolNames: [],
			queued: { steering: [], followUp: [] },
			contextUsage: undefined,
			stats: {
				sessionId: this.id,
				sessionFile: this.file,
				userMessages: 0,
				assistantMessages: 0,
				toolCalls: 0,
				toolResults: 0,
				totalMessages: 0,
				tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
				cost: 0,
				contextUsage: undefined,
			},
			modelFallbackMessage: undefined,
		};
	}

	/** 用例调用 setName 之后记录下来的名字 */
	renamed: string | undefined;
	/** 回退到过的条目 */
	revertedTo: string | undefined;

	setName(name: string): void {
		this.renamed = name;
	}

	/** 回退：把 stored 截到目标条目之前，模拟分支指针移动 */
	async revertTo(entryId: string): Promise<string | undefined> {
		this.revertedTo = entryId;
		const index = this.stored.findIndex((entry) => entry.id === entryId);
		if (index < 0) {
			throw new Error(`unknown session entry: ${entryId}`);
		}
		this.stored.splice(index);
		return undefined;
	}

	leafEntryId(): string | null {
		return this.stored[this.stored.length - 1]?.id ?? null;
	}

	dispose(): void {
		this.disposed = true;
	}

	emit(event: SessionEvent): void {
		for (const listener of [...this.listeners]) {
			listener(event);
		}
	}
}

/** 假工厂:会话 id 缺省取文件名去掉扩展名,可用 ids 覆盖以模拟复制出来的会话文件。 */
class FakeFactory implements AgentFactory<FakeAgent> {
	readonly ids = new Map<string, string>();
	readonly opened: string[] = [];
	readonly forked: string[] = [];
	created = 0;
	/** 建立会话时等待的闸门,用来让并发请求真正交错 */
	gate: Promise<void> | undefined;

	async peekSessionId(file: string): Promise<string> {
		return this.ids.get(file) ?? basename(file, ".jsonl");
	}

	async create(): Promise<FakeAgent> {
		this.created += 1;
		return new FakeAgent(`new-${this.created}`, resolve(`/tmp/new-${this.created}.jsonl`));
	}

	async fork(options: { sessionFile: string; entryId?: string }): Promise<FakeAgent> {
		this.forked.push(`${options.sessionFile}#${options.entryId ?? "leaf"}`);
		await Promise.resolve();
		return new FakeAgent(`fork-${this.forked.length}`, resolve(`/tmp/fork-${this.forked.length}.jsonl`));
	}

	async open(options: { sessionFile: string }): Promise<FakeAgent> {
		this.opened.push(options.sessionFile);
		if (this.gate) {
			await this.gate;
		}
		await Promise.resolve();
		return new FakeAgent(await this.peekSessionId(options.sessionFile), resolve(options.sessionFile));
	}
}

let factory: FakeFactory;
let hub: SessionHub<FakeAgent>;

beforeEach(() => {
	vi.useFakeTimers();
	factory = new FakeFactory();
	hub = new SessionHub<FakeAgent>({ factory, replayLimit: 8, idleCloseMs: IDLE_MS });
});

afterEach(() => {
	hub.dispose();
	vi.useRealTimers();
});

const sink = (id: string) => ({ id, send: () => {} });

describe("会话清单通知", () => {
	/** 换一个记下清单变化的 hub，覆盖新建、改名、删除与一轮结束。 */
	function hubWithNotes(): { hub: SessionHub<FakeAgent>; notes: [string, string][] } {
		const notes: [string, string][] = [];
		const noted = new SessionHub<FakeAgent>({
			factory,
			replayLimit: 8,
			idleCloseMs: IDLE_MS,
			onSessionChanged: (file, change) => notes.push([file, change]),
		});
		return { hub: noted, notes };
	}

	it("新建、打开、改名与删除都会通知", async () => {
		const { hub: local, notes } = hubWithNotes();
		await local.createSession({ cwd: "/tmp" });
		expect(notes).toContainEqual([at("new-1.jsonl"), "changed"]);

		const dir = await mkdtemp(join(tmpdir(), "facet-notes-"));
		const file = join(dir, "s1.jsonl");
		await writeFile(
			file,
			`${JSON.stringify({ type: "session", id: "s1", cwd: dir })}
`,
		);
		notes.length = 0;
		await local.openSession(file);
		expect(notes).toContainEqual([file, "changed"]);
		notes.length = 0;
		await local.renameSession(file, "新名字");
		expect(notes).toContainEqual([file, "changed"]);
		notes.length = 0;
		await local.deleteSession(file);
		expect(notes).toContainEqual([file, "removed"]);
		await rm(dir, { recursive: true, force: true });
		local.dispose();
	});

	it("一轮结束时通知", async () => {
		const { hub: local, notes } = hubWithNotes();
		const snapshot = await local.openSession(at("s1.jsonl"));
		notes.length = 0;
		local.agent(snapshot.id).emit({ type: "turnFinished", aborted: false, failure: undefined } as never);
		expect(notes).toContainEqual([at("s1.jsonl"), "changed"]);
		local.dispose();
	});
});

describe("会话状态的推送", () => {
	it("一轮跑完后推出去的状态里带着收尾，侧栏才认得出未读", async () => {
		const pushes: [string, SessionStatus][] = [];
		const hub = new SessionHub<FakeAgent>({
			factory,
			replayLimit: 8,
			idleCloseMs: IDLE_MS,
			onStatusChanged: (file, status) => pushes.push([file, status]),
		});
		const snapshot = await hub.openSession(at("unread.jsonl"));
		const agent = hub.agent(snapshot.id) as unknown as FakeAgent;
		agent.busy = true;
		agent.emit({ type: "phase", phase: "running", maintenance: undefined } as never);
		// agent 侧的顺序：先把轮次收回 idle，再发 turnFinished
		agent.busy = false;
		agent.emit({ type: "phase", phase: "idle", maintenance: undefined } as never);
		agent.emit({ type: "turnFinished", aborted: false, failure: undefined } as never);

		const last = pushes[pushes.length - 1]?.[1];
		expect(last?.activity).toBe("idle");
		expect(last?.turnOutcome?.outcome).toBe("completed");
		expect(hub.statusOf(at("unread.jsonl")).turnOutcome).toBeDefined();
		hub.dispose();
	});
});

describe("会话记录", () => {
	/** 一个记下写入的会话记录桩，只保留最后一次合并后的字段。 */
	function recordsWith() {
		const patches: Record<string, Record<string, unknown>> = {};
		const removed: string[] = [];
		const revived: string[] = [];
		const claimed: { path: string; owner: string; hidden: boolean }[] = [];
		const records = {
			noteEvent: (patch: { id: string } & Record<string, unknown>) => {
				patches[patch.id] = { ...(patches[patch.id] ?? {}), ...patch };
			},
			remove: (id: string) => void removed.push(id),
			revive: (id: string) => void revived.push(id),
			claimSessionOwner: (_recordId: string, path: string, ownership: { owner: string; hidden: boolean }) =>
				void claimed.push({ path, owner: ownership.owner, hidden: ownership.hidden }),
			claimAutomationSession: (_recordId: string, path: string, automationId: string) =>
				void claimed.push({ path, owner: `automation:${automationId}`, hidden: true }),
		};
		return { records, patches, removed, revived, claimed };
	}

	it("自动化新建会话把归属写进记录，普通会话不写；通用 ownership 可独立于自动化工具隔离", async () => {
		const { records, claimed } = recordsWith();
		const local = new SessionHub<FakeAgent>({ factory, replayLimit: 8, idleCloseMs: IDLE_MS, records });
		const created = await local.createSession({ automation: true, automationId: "auto-1" });
		expect(claimed).toContainEqual({ path: created.file, owner: "automation:auto-1", hidden: true });
		local.dispose();

		const pluginRecords = recordsWith();
		const pluginHub = new SessionHub<FakeAgent>({
			factory,
			replayLimit: 8,
			idleCloseMs: IDLE_MS,
			records: pluginRecords.records,
		});
		const pluginSession = await pluginHub.createSession({
			ownership: { owner: "plugin:facet-im:bot-1", hidden: true },
		});
		expect(pluginRecords.claimed).toContainEqual({
			path: pluginSession.file,
			owner: "plugin:facet-im:bot-1",
			hidden: true,
		});
		pluginHub.dispose();

		const plain = recordsWith();
		const other = new SessionHub<FakeAgent>({
			factory,
			replayLimit: 8,
			idleCloseMs: IDLE_MS,
			records: plain.records,
		});
		await other.createSession({});
		expect(plain.claimed).toEqual([]);
		other.dispose();
	});

	it("新建会话记下路径、目录与最后活动时刻，打开旧会话不推进最后活动时刻", async () => {
		const { records, patches } = recordsWith();
		const local = new SessionHub<FakeAgent>({ factory, replayLimit: 8, idleCloseMs: IDLE_MS, records });
		const created = await local.createSession({});
		expect(patches[created.id]?.path).toBe(created.file);
		expect(patches[created.id]?.cwd).toBe("/tmp");
		expect(typeof patches[created.id]?.lastActivityAt).toBe("number");

		const opened = await local.openSession(at("rec.jsonl"));
		expect(patches[opened.id]?.path).toBe(at("rec.jsonl"));
		expect(patches[opened.id]?.cwd).toBe("/tmp");
		expect(patches[opened.id]?.lastActivityAt).toBeUndefined();
		local.dispose();
	});

	it("改名、中间条目与回合收尾不推进最后活动时刻，只有用户消息推进", async () => {
		const { records, patches } = recordsWith();
		const local = new SessionHub<FakeAgent>({ factory, replayLimit: 8, idleCloseMs: IDLE_MS, records });
		const snapshot = await local.openSession(at("rec.jsonl"));
		const agent = local.agent(snapshot.id) as unknown as FakeAgent;
		expect(patches[snapshot.id]?.lastActivityAt).toBeUndefined();

		agent.emit({ type: "name", name: "新名字" } as never);
		expect(patches[snapshot.id]?.name).toBe("新名字");
		expect(patches[snapshot.id]?.lastActivityAt).toBeUndefined();

		agent.emit({ type: "entry_committed" } as never);
		agent.emit({ type: "turn_end" } as never);
		agent.busy = false;
		agent.emit({ type: "turnFinished", aborted: false, failure: undefined } as never);
		expect(patches[snapshot.id]?.lastActivityAt).toBeUndefined();

		agent.emit({
			type: "message_end",
			message: { role: "user", content: [{ type: "text", text: "继续" }], timestamp: 2 },
		} as never);
		expect(typeof patches[snapshot.id]?.lastActivityAt).toBe("number");
		local.dispose();
	});

	it("首条用户消息落进记录，图片不算内容", async () => {
		const { records, patches } = recordsWith();
		const local = new SessionHub<FakeAgent>({ factory, replayLimit: 8, idleCloseMs: IDLE_MS, records });
		const snapshot = await local.openSession(at("rec.jsonl"));
		const agent = local.agent(snapshot.id) as unknown as FakeAgent;
		agent.emit({
			type: "message_end",
			message: {
				role: "user",
				content: [
					{ type: "text", text: "  看下这个项目  " },
					{ type: "image", data: "x", mimeType: "image/png" },
				],
				timestamp: 1,
			},
		} as never);
		expect(patches[snapshot.id]?.firstMessage).toBe("看下这个项目");
		local.dispose();
	});

	it("删除会话时把记录整行移除", async () => {
		const dir = await mkdtemp(join(tmpdir(), "facet-rec-"));
		const file = join(dir, "s1.jsonl");
		await writeFile(
			file,
			`${JSON.stringify({ type: "session", id: "s1", cwd: dir })}
`,
		);
		const { records, removed } = recordsWith();
		const local = new SessionHub<FakeAgent>({ factory, replayLimit: 8, idleCloseMs: IDLE_MS, records });
		const snapshot = await local.openSession(file);
		await local.deleteSession(file);
		expect(removed).toContain(snapshot.id);
		local.dispose();
	});
});

describe("已读水位", () => {
	// ACP 会话的意图行按定位符建，行主键不是外部会话标识；水位写错键就永远读不回来
	it("ACP 会话的水位写到定位符上", async () => {
		const locator = "acp://antigravity/ee9290f2";
		const seen = new Map<string, number>();
		const acp = new SessionHub<FakeAgent>({
			factory,
			replayLimit: 8,
			idleCloseMs: IDLE_MS,
			seenWatermarks: { read: (id) => seen.get(id), write: (id, at) => void seen.set(id, at) },
			acpRuntime: {
				index: {
					summaryOf: () => ({ path: locator, id: "ee9290f2", agentId: "antigravity" }),
					get: () => ({ id: "ee9290f2" }),
				},
				open: () => new FakeAgent("ee9290f2"),
			} as never,
		});
		await acp.openSession(locator);
		acp.markSeen(locator);
		expect([...seen.keys()]).toEqual([locator]);
		acp.dispose();
	});

	it("标记已读写穿到记录，新建行按记录回填", async () => {
		const seen = new Map<string, number>();
		const watermarks = {
			read: (id: string) => seen.get(id),
			write: (id: string, at: number) => void seen.set(id, at),
		};
		const hub = new SessionHub<FakeAgent>({
			factory,
			replayLimit: 8,
			idleCloseMs: IDLE_MS,
			seenWatermarks: watermarks,
		});
		const first = await hub.openSession(at("seen.jsonl"));
		hub.markSeen(at("seen.jsonl"));
		expect(seen.get(first.id)).toBeGreaterThan(0);

		// 重启：新建行时按记录回填，未读提示不会重新冒出来
		const reopened = new SessionHub<FakeAgent>({
			factory,
			replayLimit: 8,
			idleCloseMs: IDLE_MS,
			seenWatermarks: watermarks,
		});
		const again = await reopened.openSession(at("seen.jsonl"));
		expect(reopened.statusOf(at("seen.jsonl")).seenAt).toBe(seen.get(again.id));
		hub.dispose();
		reopened.dispose();
	});
});

describe("会话建立与复用", () => {
	it("打开同一文件复用同一份运行态", async () => {
		const first = await hub.openSession(at("s1.jsonl"));
		const second = await hub.openSession(at("s1.jsonl"));
		expect(factory.opened).toEqual([at("s1.jsonl")]);
		expect(second.id).toBe(first.id);
	});

	it("并发打开同一文件共用一次建立", async () => {
		let open: () => void = () => {};
		factory.gate = new Promise<void>((resolveGate) => {
			open = resolveGate;
		});
		const first = hub.openSession(at("s1.jsonl"));
		const second = hub.openSession(at("s1.jsonl"));
		await Promise.resolve();
		open();
		const [a, b] = await Promise.all([first, second]);
		expect(factory.opened).toHaveLength(1);
		expect(a.id).toBe(b.id);
	});

	it("同一文件的不同写法落到同一个键", async () => {
		await hub.openSession("./s1.jsonl");
		await hub.openSession(resolve("./s1.jsonl"));
		expect(factory.opened).toHaveLength(1);
	});

	it("不同文件各自建立", async () => {
		await hub.openSession(at("s1.jsonl"));
		await hub.openSession(at("s2.jsonl"));
		expect(factory.opened).toHaveLength(2);
		expect(hub.sessionIds()).toHaveLength(2);
	});

	it("同一个会话 id 出现在两个文件时报冲突", async () => {
		factory.ids.set(resolve(at("a.jsonl")), "same");
		factory.ids.set(resolve(at("b.jsonl")), "same");
		await hub.openSession(at("a.jsonl"));
		await expect(hub.openSession(at("b.jsonl"))).rejects.toBeInstanceOf(SessionConflictError);
	});

	it("新建会话经工厂并登记", async () => {
		const snapshot = await hub.createSession({ cwd: "/tmp" });
		expect(factory.created).toBe(1);
		expect(hub.has(snapshot.id)).toBe(true);
	});

	it("分叉出新会话并登记", async () => {
		const source = await hub.openSession(at("s1.jsonl"));
		const agent = hub.agent(source.id);
		for (const id of ["e1", "e2", "e3"]) {
			agent.stored.push({
				id,
				parentId: id === "e1" ? null : `e${Number(id.slice(1)) - 1}`,
				kind: "message",
				timestamp: "2026-11-08T00:00:00Z",
				message: {
					role: "assistant",
					content: [{ type: "text", text: id }],
					provider: "p",
					model: "m",
					usage: {
						input: 0,
						output: 0,
						cacheRead: 0,
						cacheWrite: 0,
						reasoning: 0,
						totalTokens: 0,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
					},
					stopReason: "stop",
					timestamp: 1,
				},
			});
		}
		const forked = await hub.forkSession({ sessionFile: at("s1.jsonl"), beforeEntryId: "e3" });
		// 分叉点是下一轮开始处的前一条
		expect(factory.forked).toEqual([at("s1.jsonl#e2")]);
		expect(forked.id).not.toBe(source.id);
		expect(hub.has(forked.id)).toBe(true);
		expect(hub.has(source.id)).toBe(true);
	});

	it("缺省分叉点取活动分支的叶子", async () => {
		await hub.openSession(at("s1.jsonl"));
		await hub.forkSession({ sessionFile: at("s1.jsonl") });
		expect(factory.forked).toEqual([at("s1.jsonl#leaf")]);
	});

	it("运行中不允许分叉", async () => {
		const source = await hub.openSession(at("s1.jsonl"));
		hub.agent(source.id).busy = true;
		await expect(hub.forkSession({ sessionFile: at("s1.jsonl"), beforeEntryId: "e1" })).rejects.toThrow(
			"this operation is unavailable",
		);
	});

	it("分叉点不在分支上时报错", async () => {
		await hub.openSession(at("s1.jsonl"));
		await expect(hub.forkSession({ sessionFile: at("s1.jsonl"), beforeEntryId: "e99" })).rejects.toThrow(
			"Cannot find the session entry",
		);
	});

	it("同一会话已有另一份状态时保留先登记的", () => {
		const first = new FakeAgent("s1", at("s1.jsonl"));
		const second = new FakeAgent("s1", at("s1.jsonl"));
		hub.attach(first);
		hub.attach(second);
		expect(hub.agent("s1")).toBe(first);
		expect(first.disposed).toBe(false);
		expect(second.disposed).toBe(true);
	});
});

describe("空闲回收", () => {
	it("没有订阅者且不在运行时到点回收", async () => {
		const snapshot = await hub.createSession();
		const agent = hub.agent(snapshot.id);
		expect(hub.has(snapshot.id)).toBe(true);
		await vi.advanceTimersByTimeAsync(IDLE_MS + 1);
		expect(hub.has(snapshot.id)).toBe(false);
		expect(agent.disposed).toBe(true);
	});

	it("有订阅者时不回收", async () => {
		const snapshot = await hub.openSession(at("s1.jsonl"));
		await hub.subscribe(`chat:/${snapshot.id}`, undefined, sink("a"));
		await vi.advanceTimersByTimeAsync(IDLE_MS * 3);
		expect(hub.has(snapshot.id)).toBe(true);
	});

	it("退订后归零再回收", async () => {
		const snapshot = await hub.openSession(at("s1.jsonl"));
		const listener = sink("a");
		await hub.subscribe(`chat:/${snapshot.id}`, undefined, listener);
		await vi.advanceTimersByTimeAsync(IDLE_MS * 3);
		hub.unsubscribe(`chat:/${snapshot.id}`, listener);
		await vi.advanceTimersByTimeAsync(IDLE_MS + 1);
		expect(hub.has(snapshot.id)).toBe(false);
	});

	it("订阅两条通道的同一个端只算一个持有者", async () => {
		const snapshot = await hub.openSession(at("s1.jsonl"));
		const listener = sink("a");
		await hub.subscribe(`chat:/${snapshot.id}`, undefined, listener);
		await hub.subscribe(`session:/${snapshot.id}`, undefined, listener);
		hub.unsubscribe(`chat:/${snapshot.id}`, listener);
		await vi.advanceTimersByTimeAsync(IDLE_MS * 3);
		expect(hub.has(snapshot.id)).toBe(true);
		hub.unsubscribe(`session:/${snapshot.id}`, listener);
		await vi.advanceTimersByTimeAsync(IDLE_MS + 1);
		expect(hub.has(snapshot.id)).toBe(false);
	});

	it("倒计时期间重新订阅则取消回收", async () => {
		const snapshot = await hub.openSession(at("s1.jsonl"));
		await vi.advanceTimersByTimeAsync(IDLE_MS - 200);
		await hub.subscribe(`chat:/${snapshot.id}`, undefined, sink("a"));
		await vi.advanceTimersByTimeAsync(IDLE_MS * 2);
		expect(hub.has(snapshot.id)).toBe(true);
	});

	it("运行中不回收,停下后进入倒计时", async () => {
		const snapshot = await hub.openSession(at("s1.jsonl"));
		const agent = hub.agent(snapshot.id);
		agent.busy = true;
		await vi.advanceTimersByTimeAsync(IDLE_MS * 3);
		expect(hub.has(snapshot.id)).toBe(true);
		agent.busy = false;
		agent.emit({ type: "turnFinished", aborted: false, failure: undefined });
		await vi.advanceTimersByTimeAsync(IDLE_MS + 1);
		expect(hub.has(snapshot.id)).toBe(false);
	});

	it("历史分页从末尾往更早取，游标缺失时报错", async () => {
		const snapshot = await hub.openSession(at("s1.jsonl"));
		const agent = hub.agent(snapshot.id);
		for (const id of ["e1", "e2", "e3", "e4", "e5"]) {
			agent.stored.push(messageEntry(id, id === "e1" ? null : `e${Number(id.slice(1)) - 1}`));
		}
		const first = await hub.entries(snapshot.id, undefined, 2);
		expect(first.entries.map((entry) => entry.id)).toEqual(["e4", "e5"]);
		expect(first.nextCursor).toBe("e4");
		const second = await hub.entries(snapshot.id, first.nextCursor, 2);
		expect(second.entries.map((entry) => entry.id)).toEqual(["e2", "e3"]);
		expect(second.nextCursor).toBe("e2");
		const last = await hub.entries(snapshot.id, second.nextCursor, 2);
		expect(last.entries.map((entry) => entry.id)).toEqual(["e1"]);
		expect(last.nextCursor).toBeUndefined();
		await expect(hub.entries(snapshot.id, "nope", 2)).rejects.toThrow("Cannot find the session entry");
	});

	it("取边界之后的条目只返回这一段", async () => {
		const snapshot = await hub.openSession(at("s1.jsonl"));
		const agent = hub.agent(snapshot.id);
		for (const id of ["e1", "e2", "e3"]) {
			agent.stored.push({
				id,
				parentId: id === "e1" ? null : `e${Number(id.slice(1)) - 1}`,
				kind: "message",
				timestamp: "2026-11-08T00:00:00Z",
				message: {
					role: "assistant",
					content: [{ type: "text", text: id }],
					provider: "p",
					model: "m",
					usage: {
						input: 0,
						output: 0,
						cacheRead: 0,
						cacheWrite: 0,
						reasoning: 0,
						totalTokens: 0,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
					},
					stopReason: "stop",
					timestamp: 1,
				},
			});
		}
		const result = await hub.entriesAfter(snapshot.id, "e1");
		expect(result.entries.map((entry) => entry.id)).toEqual(["e2", "e3"]);
		expect(result.leafId).toBe("e3");
		await expect(hub.entriesAfter(snapshot.id, "e9")).rejects.toThrow("Entry is not on the active branch");
	});

	it("持有期间到点也不回收,归还后才回收", async () => {
		const snapshot = await hub.createSession();
		const agent = hub.agent(snapshot.id);
		const lease = hub.hold(snapshot.id);
		await vi.advanceTimersByTimeAsync(IDLE_MS * 3);
		expect(hub.has(snapshot.id)).toBe(true);
		expect(agent.disposed).toBe(false);
		lease.release();
		await vi.advanceTimersByTimeAsync(IDLE_MS + 1);
		expect(hub.has(snapshot.id)).toBe(false);
		expect(agent.disposed).toBe(true);
	});

	it("持有期间的显式释放等归还后再执行", async () => {
		const snapshot = await hub.createSession();
		const agent = hub.agent(snapshot.id);
		const lease = hub.hold(snapshot.id);
		hub.release(snapshot.id);
		expect(hub.has(snapshot.id)).toBe(true);
		expect(agent.disposed).toBe(false);
		lease.release();
		expect(hub.has(snapshot.id)).toBe(false);
		expect(agent.disposed).toBe(true);
	});

	it("读历史或取快照会续期", async () => {
		const snapshot = await hub.openSession(at("s1.jsonl"));
		await vi.advanceTimersByTimeAsync(IDLE_MS - 400);
		await hub.entries(snapshot.id, undefined, 5);
		await vi.advanceTimersByTimeAsync(IDLE_MS - 400);
		expect(hub.has(snapshot.id)).toBe(true);
		await hub.snapshot(snapshot.id);
		await vi.advanceTimersByTimeAsync(IDLE_MS + 1);
		expect(hub.has(snapshot.id)).toBe(false);
	});
});

describe("按数量回收", () => {
	it("超过上限时从最久没被用过的开始回收", async () => {
		const first = await hub.openSession(at("s1.jsonl"));
		vi.advanceTimersByTime(5);
		const second = await hub.openSession(at("s2.jsonl"));
		vi.advanceTimersByTime(5);
		const third = await hub.openSession(at("s3.jsonl"));
		expect(hub.stats().loaded).toBe(3);
		const removed = hub.enforceLimits({ maxSessions: 2 });
		expect(removed).toEqual([first.id]);
		expect(hub.has(second.id)).toBe(true);
		expect(hub.has(third.id)).toBe(true);
	});

	it("有订阅、在跑或者被 keep 的都不回收", async () => {
		const watched = await hub.openSession(at("s1.jsonl"));
		const running = await hub.openSession(at("s2.jsonl"));
		const kept = await hub.openSession(at("s3.jsonl"));
		hub.agent(running.id).busy = true;
		await hub.subscribe(makeChannel("session", watched.id), undefined, sink("端一"));
		const removed = hub.enforceLimits({ maxSessions: 1, keep: [kept.id] });
		// 三个都在保护里，一个都不回收
		expect(removed).toEqual([]);
		expect(hub.stats()).toMatchObject({ loaded: 3, busy: 1 });
	});
});

describe("多端", () => {
	/** 记账用的订阅者：收下的帧按顺序存起来。 */
	function recorder(id: string) {
		const frames: ActionFrame[] = [];
		return { frames, sink: { id, send: (frame: ActionFrame) => frames.push(frame) } };
	}

	it("两个端订阅同一会话时收到同一串动作", async () => {
		const snapshot = await hub.openSession(at("s1.jsonl"));
		const first = recorder("端一");
		const second = recorder("端二");
		for (const { sink } of [first, second]) {
			await hub.subscribe(makeChannel("session", snapshot.id), undefined, sink);
			await hub.subscribe(makeChannel("chat", snapshot.id), undefined, sink);
		}
		const agent = hub.agent(snapshot.id);
		agent.emit({ type: "queue", steering: ["排队一句"], followUp: [] } as never);
		agent.emit({ type: "turnFinished", aborted: false, failure: undefined } as never);
		expect(first.frames.length).toBeGreaterThan(0);
		expect(first.frames).toEqual(second.frames);
	});

	it("两个端同时写同一会话时按到达顺序执行，后一个看到前一个的结果", async () => {
		const snapshot = await hub.createSession();
		const order: string[] = [];
		let running = 0;
		await Promise.all([
			hub.withSession(snapshot.id, async () => {
				running += 1;
				order.push(`端一 ${running}`);
				await Promise.resolve();
			}),
			hub.withSession(snapshot.id, async () => {
				running += 1;
				order.push(`端二 ${running}`);
			}),
		]);
		// 同一时刻只有一个动作在跑，第二个看到的 running 已经是 2
		expect(order).toEqual(["端一 1", "端二 2"]);
	});

	it("排队变化推给所有订阅者", async () => {
		const snapshot = await hub.openSession(at("s1.jsonl"));
		const first = recorder("端一");
		const second = recorder("端二");
		const channel = makeChannel("session", snapshot.id);
		await hub.subscribe(channel, undefined, first.sink);
		await hub.subscribe(channel, undefined, second.sink);
		hub.agent(snapshot.id).emit({ type: "queue", steering: ["补充"], followUp: ["收尾"] } as never);
		const actions = first.frames.map((frame) => frame.action);
		expect(actions).toContainEqual({ type: "session/queueChanged", steering: ["补充"], followUp: ["收尾"] });
		expect(second.frames.map((frame) => frame.action)).toEqual(actions);
	});

	it("退订之后不再收到，另一个端照常", async () => {
		const snapshot = await hub.openSession(at("s1.jsonl"));
		const first = recorder("端一");
		const second = recorder("端二");
		const channel = makeChannel("session", snapshot.id);
		await hub.subscribe(channel, undefined, first.sink);
		await hub.subscribe(channel, undefined, second.sink);
		hub.unsubscribe(channel, first.sink);
		hub.agent(snapshot.id).emit({ type: "queue", steering: ["再说一句"], followUp: [] } as never);
		expect(first.frames).toEqual([]);
		expect(second.frames).toHaveLength(1);
	});
});

describe("动作的持有与串行", () => {
	it("同一会话的动作依次执行", async () => {
		const snapshot = await hub.createSession();
		const order: string[] = [];
		let releaseFirst!: () => void;
		const firstGate = new Promise<void>((resolve) => {
			releaseFirst = resolve;
		});
		const first = hub.withSession(snapshot.id, async () => {
			order.push("第一个开始");
			await firstGate;
			order.push("第一个结束");
		});
		const second = hub.withSession(snapshot.id, async () => {
			order.push("第二个开始");
		});
		await vi.advanceTimersByTimeAsync(0);
		expect(order).toEqual(["第一个开始"]);
		releaseFirst();
		await Promise.all([first, second]);
		expect(order).toEqual(["第一个开始", "第一个结束", "第二个开始"]);
	});

	it("排队期间被取消的回合，票会告诉它别启动", async () => {
		const snapshot = await hub.createSession();
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		// 先把队列占住，让后面那一轮排在里面
		const blocking = hub.withSession(snapshot.id, async () => {
			await gate;
		});
		let started = false;
		const ticket = hub.turnTicket(snapshot.id);
		const queued = hub.withSession(snapshot.id, async () => {
			if (ticket.cancelled()) {
				return;
			}
			started = true;
		});
		// 出队之前取消
		hub.cancelPendingTurns(snapshot.id);
		expect(ticket.cancelled()).toBe(true);
		release();
		await Promise.all([blocking, queued]);
		expect(started).toBe(false);
	});

	it("执行期间持有会话,到点也不回收", async () => {
		const snapshot = await hub.createSession();
		const agent = hub.agent(snapshot.id);
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const running = hub.withSession(snapshot.id, async () => {
			await gate;
		});
		await vi.advanceTimersByTimeAsync(IDLE_MS * 3);
		expect(hub.has(snapshot.id)).toBe(true);
		expect(agent.disposed).toBe(false);
		release();
		await running;
		await vi.advanceTimersByTimeAsync(IDLE_MS + 1);
		expect(hub.has(snapshot.id)).toBe(false);
	});

	it("动作抛错时归还持有并继续处理后面的动作", async () => {
		const snapshot = await hub.createSession();
		const order: string[] = [];
		await expect(
			hub.withSession(snapshot.id, async () => {
				order.push("失败的动作");
				throw new Error("boom");
			}),
		).rejects.toThrow("boom");
		await hub.withSession(snapshot.id, async () => {
			order.push("后面的动作");
		});
		expect(order).toEqual(["失败的动作", "后面的动作"]);
		await vi.advanceTimersByTimeAsync(IDLE_MS + 1);
		expect(hub.has(snapshot.id)).toBe(false);
	});

	it("会话不存在时报错", async () => {
		await expect(hub.withSession("nope", async () => {})).rejects.toThrow("Session does not exist");
	});
});

describe("通道与动作", () => {
	it("订阅时补发缓冲并对齐序号", async () => {
		const snapshot = await hub.openSession(at("s1.jsonl"));
		const agent = hub.agent(snapshot.id);
		const received: number[] = [];
		const first: ActionSink = {
			id: "a",
			send: (frame) => {
				received.push(frame.serverSeq);
			},
		};
		await hub.subscribe(`chat:/${snapshot.id}`, undefined, first);
		agent.emit({ type: "turn_start" });
		agent.emit({ type: "notice", level: "info", message: "hi" });

		const replay: number[] = [];
		const second: ActionSink = {
			id: "b",
			send: (frame) => {
				replay.push(frame.serverSeq);
			},
		};
		const subscription = await hub.subscribe(`chat:/${snapshot.id}`, 0, second);
		expect(replay).toHaveLength(received.length);
		expect(subscription.seq).toBe(hub.lastSeq(`chat:/${snapshot.id}`));
	});

	it("事件按通道分流", async () => {
		const snapshot = await hub.openSession(at("s1.jsonl"));
		const agent = hub.agent(snapshot.id);
		const sessionFrames: string[] = [];
		const chatFrames: string[] = [];
		await hub.subscribe(`session:/${snapshot.id}`, undefined, {
			id: "a",
			send: (frame) => sessionFrames.push(frame.action.type),
		});
		await hub.subscribe(`chat:/${snapshot.id}`, undefined, {
			id: "b",
			send: (frame) => chatFrames.push(frame.action.type),
		});
		agent.emit({ type: "phase", phase: "running", maintenance: undefined });
		agent.emit({ type: "notice", level: "info", message: "hello" });
		expect(sessionFrames).toEqual(["session/phase"]);
		expect(chatFrames.includes("chat/notice")).toBe(true);
	});
});

describe("查询", () => {
	it("会话文件能查到对应的会话 id", async () => {
		const snapshot = await hub.openSession(at("s1.jsonl"));
		expect(hub.sessionIdByFile(at("s1.jsonl"))).toBe(snapshot.id);
		expect(hub.sessionIdByFile(at("other.jsonl"))).toBeUndefined();
	});

	it("未登记的会话取快照报不存在", async () => {
		await expect(hub.snapshot("nope")).rejects.toThrow("Session does not exist");
	});
});

describe("会话改名与删除", () => {
	it("已打开的会话改名走运行态", async () => {
		const root = await mkdtemp(join(tmpdir(), "facet-hub-rename-"));
		const file = join(root, "s1.jsonl");
		await writeFile(file, '{"type":"session","id":"s1"}\n', "utf8");
		factory.ids.set(resolve(file), "s1");
		const snapshot = await hub.openSession(file);
		const agent = hub.agent(snapshot.id);

		await hub.renameSession(file, "  新名字  ");
		expect(agent.renamed).toBe("新名字");
		await rm(root, { recursive: true, force: true });
	});

	it("会话文件不在盘上时未打开的会话改名与删除都报错，已打开的会话仍可改名", async () => {
		await expect(hub.renameSession(at("missing.jsonl"), "x")).rejects.toThrow("Session file does not exist");
		await expect(hub.deleteSession(at("missing.jsonl"))).rejects.toThrow("Session file does not exist");

		const snapshot = await hub.createSession();
		const agent = hub.agent(snapshot.id);
		const file = snapshot.file;
		expect(file).toBeDefined();
		if (file !== undefined) {
			await hub.renameSession(file, "  未落盘先改名  ");
			expect(agent.renamed).toBe("未落盘先改名");
		}
	});

	it("收到用户消息事件时触发 onUserMessage 回调", async () => {
		const received: Array<{ file: string; text: string }> = [];
		const localHub = new SessionHub({
			factory,
			onUserMessage: (file, text) => received.push({ file, text }),
		});
		const snapshot = await localHub.createSession();
		const agent = localHub.agent(snapshot.id);
		agent.emit({
			type: "message_end",
			message: {
				role: "user",
				content: [{ type: "text", text: "  帮我看下日志  " }],
				timestamp: Date.now(),
			},
		});
		expect(received).toEqual([{ file: snapshot.file ?? "", text: "帮我看下日志" }]);
		localHub.dispose();
	});

	it("删除已打开的会话先释放再删文件", async () => {
		const root = await mkdtemp(join(tmpdir(), "facet-hub-delete-"));
		const file = join(root, "s1.jsonl");
		await writeFile(file, '{"type":"session","id":"s1"}\n', "utf8");
		factory.ids.set(resolve(file), "s1");
		const snapshot = await hub.openSession(file);
		const agent = hub.agent(snapshot.id);

		await hub.deleteSession(file);
		expect(agent.disposed).toBe(true);
		expect(hub.sessionIdByFile(file)).toBeUndefined();
		await expect(readFile(file, "utf8")).rejects.toThrow();
		await rm(root, { recursive: true, force: true });
	});
});

describe("退出前的检查", () => {
	it("列出还在跑的会话文件", async () => {
		const first = await hub.openSession(at("s1.jsonl"));
		await hub.openSession(at("s2.jsonl"));
		expect(hub.busyFiles()).toEqual([]);

		hub.agent(first.id).busy = true;
		expect(hub.busyFiles()).toEqual([resolve(at("s1.jsonl"))]);
	});
});

describe("会话回退", () => {
	it("挪分支指针并广播 chat/branchMoved", async () => {
		const snapshot = await hub.openSession(at("s1.jsonl"));
		const agent = hub.agent(snapshot.id);
		agent.stored.push(
			{
				id: "e1",
				parentId: null,
				kind: "message",
				timestamp: "2026-11-08T00:00:00Z",
				message: { role: "user", content: [{ type: "text", text: "一" }], timestamp: 1 },
			},
			{
				id: "e2",
				parentId: "e1",
				kind: "message",
				timestamp: "2026-11-08T00:00:01Z",
				message: {
					role: "assistant",
					content: [{ type: "text", text: "二" }],
					provider: "p",
					model: "m",
					usage: {
						input: 0,
						output: 0,
						cacheRead: 0,
						cacheWrite: 0,
						reasoning: 0,
						totalTokens: 0,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
					},
					stopReason: "stop",
					timestamp: 2,
				},
			},
		);
		const frames: { type: string; leafId?: string | null }[] = [];
		await hub.subscribe(`chat:/${snapshot.id}`, undefined, {
			id: "a",
			send: (frame) => frames.push(frame.action as never),
		});

		await hub.revertTo(snapshot.id, "e1");
		expect(agent.revertedTo).toBe("e1");
		expect(frames.at(-1)).toEqual({ type: "chat/branchMoved", leafId: null });
	});

	it("运行中不允许回退", async () => {
		const snapshot = await hub.openSession(at("s1.jsonl"));
		hub.agent(snapshot.id).busy = true;
		await expect(hub.revertTo(snapshot.id, "e1")).rejects.toBeInstanceOf(SessionBusyError);
	});

	it("reclaimQueue 向对话通道广播带目标客户端的队列回收动作", async () => {
		const snapshot = await hub.openSession(at("s1.jsonl"));
		const frames: unknown[] = [];
		await hub.subscribe(`chat:/${snapshot.id}`, undefined, {
			id: "a",
			send: (frame) => frames.push(frame.action),
		});

		hub.reclaimQueue(snapshot.id, "client-1", [
			{ text: "一" },
			{ text: "二", refs: [{ kind: "file", path: "src/a.ts", start: 1, end: 4 }] },
		]);
		expect(frames.at(-1)).toEqual({
			type: "chat/queueReclaimed",
			targetClientId: "client-1",
			items: [{ text: "一" }, { text: "二", refs: [{ kind: "file", path: "src/a.ts", start: 1, end: 4 }] }],
		});
	});
});

describe("归档写入拦截", () => {
	/** 把「哪些文件已归档」写死的 hub：只关心守卫是否生效。 */
	function archivedHub(archived: readonly string[]): SessionHub<FakeAgent> {
		const files = new Set(archived);
		return new SessionHub<FakeAgent>({
			factory,
			replayLimit: 8,
			idleCloseMs: IDLE_MS,
			archivedOf: (file) => files.has(file),
		});
	}

	it("归档的会话不给装载", async () => {
		const guarded = archivedHub([at("a.jsonl")]);
		await expect(guarded.openSession(at("a.jsonl"))).rejects.toBeInstanceOf(SessionArchivedError);
		guarded.dispose();
	});

	it("归档的会话不给分叉", async () => {
		const guarded = archivedHub([at("a.jsonl")]);
		await expect(guarded.forkSession({ sessionFile: at("a.jsonl") })).rejects.toBeInstanceOf(
			SessionArchivedError,
		);
		guarded.dispose();
	});

	it("归档发生在装载之后，写入口照样拦住", async () => {
		// 归档时刻是动态的：先装载，再把它标成已归档，写入必须立刻被拒
		const files = new Set<string>();
		const guarded = new SessionHub<FakeAgent>({
			factory,
			replayLimit: 8,
			idleCloseMs: IDLE_MS,
			archivedOf: (file) => files.has(file),
		});
		const snapshot = await guarded.openSession(at("a.jsonl"));
		files.add(at("a.jsonl"));
		await expect(guarded.withSession(snapshot.id, async () => {})).rejects.toBeInstanceOf(
			SessionArchivedError,
		);
		await expect(guarded.revertTo(snapshot.id, "e1")).rejects.toBeInstanceOf(SessionArchivedError);
		guarded.dispose();
	});
});

describe("内存会话登记", () => {
	it("记下继承段，重取快照仍带着它", async () => {
		const agent = new FakeAgent("side-1");
		const snapshot = hub.attachInherited(agent, { sessionId: "s1", leafId: "e9" });
		expect(snapshot.file).toBeUndefined();
		expect(snapshot.inheritFrom).toEqual({ sessionId: "s1", leafId: "e9" });

		// 重连之后端会再取一次快照：显示水位不能因此丢掉
		expect((await hub.snapshot("side-1")).inheritFrom).toEqual({ sessionId: "s1", leafId: "e9" });
	});

	it("没有会话文件时不推清单，释放后行消失", async () => {
		const notes: [string, string][] = [];
		const local = new SessionHub<FakeAgent>({
			factory,
			replayLimit: 8,
			idleCloseMs: IDLE_MS,
			onSessionChanged: (file, change) => notes.push([file, change]),
		});
		local.attachInherited(new FakeAgent("side-2"), { sessionId: "s1", leafId: "e9" });
		expect(notes).toEqual([]);

		local.release("side-2");
		expect(local.has("side-2")).toBe(false);
		expect(() => local.agent("side-2")).toThrow();
		local.dispose();
	});

	it("releaseInMemory 只释放无文件内存会话，拒绝释放持久化会话", async () => {
		const side = new FakeAgent("side-3");
		hub.attachInherited(side, { sessionId: "s1", leafId: "e9" });
		expect(hub.releaseInMemory("side-3")).toBe(true);
		expect(hub.has("side-3")).toBe(false);
		// 幂等：不存在的会话返回 true
		expect(hub.releaseInMemory("side-3")).toBe(true);

		const created = await hub.createSession({ cwd: "/work/a" });
		expect(hub.releaseInMemory(created.id)).toBe(false);
		expect(hub.has(created.id)).toBe(true);
	});

	it("ensureSideSession 并发幂等复用、推送主会话变更并支持 forceNew 替换", async () => {
		const parent = await hub.openSession(at("parent.jsonl"));
		const frames: unknown[] = [];
		await hub.subscribe(`session:/${parent.id}`, undefined, {
			id: "parent-listener",
			send: (frame) => frames.push(frame.action),
		});

		let createCount = 0;
		let resolveCreate!: () => void;
		const gate = new Promise<void>((resolve) => {
			resolveCreate = resolve;
		});
		const p1 = hub.ensureSideSession({
			fromSessionId: parent.id,
			create: async () => {
				createCount += 1;
				await gate;
				return { agent: new FakeAgent(`side-a-${createCount}`), leafId: "e5" };
			},
		});
		const p2 = hub.ensureSideSession({
			fromSessionId: parent.id,
			create: async () => {
				createCount += 1;
				return { agent: new FakeAgent(`side-b-${createCount}`), leafId: "e5" };
			},
		});
		resolveCreate();
		const [s1, s2] = await Promise.all([p1, p2]);
		expect(createCount).toBe(1);
		expect(s1.id).toBe("side-a-1");
		expect(s2.id).toBe("side-a-1");
		expect((await hub.snapshot(parent.id)).sideSessionId).toBe("side-a-1");
		expect(frames).toContainEqual({ type: "session/sideSessionChanged", sideSessionId: "side-a-1" });

		// forceNew 会先回收旧旁路再新建并再次通知主会话
		const s3 = await hub.ensureSideSession({
			fromSessionId: parent.id,
			forceNew: true,
			create: async () => {
				createCount += 1;
				return { agent: new FakeAgent(`side-c-${createCount}`), leafId: "e8" };
			},
		});
		expect(s3.id).toBe("side-c-2");
		expect(hub.has("side-a-1")).toBe(false);
		expect((await hub.snapshot(parent.id)).sideSessionId).toBe("side-c-2");
	});

	it("主会话空闲卸载不牵连旁路，归档或删除主会话才级联清理旁路", async () => {
		const dir = await mkdtemp(join(tmpdir(), "facet-side-cascade-"));
		const file = join(dir, "cascade.jsonl");
		await writeFile(file, `${JSON.stringify({ type: "session", id: "cascade", cwd: dir })}\n`);
		try {
			const parent = await hub.openSession(file);
			const side = await hub.ensureSideSession({
				fromSessionId: parent.id,
				create: async () => ({ agent: new FakeAgent("side-keep"), leafId: "e1" }),
			});

			// 模拟主会话空闲卸载（release）：旁路保持存活；主会话重新打开时依然能读到 sideSessionId
			hub.release(parent.id);
			expect(hub.has(parent.id)).toBe(false);
			expect(hub.has(side.id)).toBe(true);
			const reopened = await hub.openSession(file);
			expect(reopened.sideSessionId).toBe(side.id);

			// 归档驱逐（即使主会话已先不在内存）会连带释放旁路
			hub.release(parent.id);
			hub.archiveEvict(file, parent.id);
			expect(hub.has(side.id)).toBe(false);

			// 再次建出旁路并在删除主会话文件时验证级联销毁
			const reopened2 = await hub.openSession(file);
			const side2 = await hub.ensureSideSession({
				fromSessionId: reopened2.id,
				create: async () => ({ agent: new FakeAgent("side-del"), leafId: "e2" }),
			});
			await hub.deleteSession(file);
			expect(hub.has(side2.id)).toBe(false);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});

describe("工具状态推送与会话重载", () => {
	it("reloadSession 拒绝运行中的会话，空闲时执行 reload 并返回最新快照", async () => {
		let reloads = 0;
		const snap = await hub.openSession(at("reload.jsonl"));
		const agent = hub.agent(snap.id) as unknown as FakeAgent & { reload?: () => Promise<void> };
		agent.reload = async () => {
			reloads += 1;
		};
		const frames: ActionFrame[] = [];
		await hub.subscribe(makeChannel("session", snap.id), undefined, {
			id: "c1",
			send: (frame: ActionFrame) => void frames.push(frame),
		});

		agent.emit({
			type: "tools",
			tools: [{ name: "read", description: "Read", active: true }],
			activeToolNames: ["read"],
			extensionIssues: ["ext.ts: warn"],
		});
		expect(frames.at(-1)?.action).toEqual({
			type: "session/toolsChanged",
			tools: [{ name: "read", description: "Read", active: true }],
			activeToolNames: ["read"],
			extensionIssues: ["ext.ts: warn"],
		});

		agent.busy = true;
		await expect(hub.reloadSession(snap.id)).rejects.toBeInstanceOf(SessionBusyError);
		expect(reloads).toBe(0);

		agent.busy = false;
		const after = await hub.reloadSession(snap.id);
		expect(reloads).toBe(1);
		expect(after.id).toBe(snap.id);
	});

	it("invalidateSystemContext 对空闲会话立即重载并广播 session/reloaded，忙碌会话空闲后补齐", async () => {
		let reloads = 0;
		const snap = await hub.openSession(at("auto-reload.jsonl"));
		const agent = hub.agent(snap.id) as unknown as FakeAgent & { reload?: () => Promise<void> };
		agent.reload = async () => {
			reloads += 1;
			agent.emit({ type: "reloaded" });
		};
		const frames: ActionFrame[] = [];
		await hub.subscribe(makeChannel("session", snap.id), undefined, {
			id: "c1",
			send: (frame: ActionFrame) => void frames.push(frame),
		});

		hub.invalidateSystemContext({ kind: "global" });
		await hub.waitForContextSync();
		expect(reloads).toBe(1);
		expect(frames.some((frame) => frame.action.type === "session/reloaded")).toBe(true);
		expect(frames.some((frame) => frame.action.type === "session/usageChanged")).toBe(true);

		agent.busy = true;
		hub.invalidateSystemContext({ kind: "global" });
		await hub.waitForContextSync();
		expect(reloads).toBe(1);

		agent.busy = false;
		agent.emit({ type: "phase", phase: "idle", maintenance: undefined });
		await hub.waitForContextSync();
		expect(reloads).toBe(2);
	});
});
