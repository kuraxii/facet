/**
 * `createPluginSessionsFacade` 单元测试。
 *
 * 重点覆盖既有会话归属保护、`openSession` 的 `hidden` 缺省语义、`createSession` 默认隐藏与
 * `deleteOwnedSessions` 按插件命名空间隔离删除。
 */
import type { SessionSnapshot } from "@facet/protocol";
import { describe, expect, it, vi } from "vitest";
import { createPluginSessionsFacade, type PluginSessionsFacadeDeps } from "./plugin-sessions-facade.ts";
import { IDLE_STATUS } from "./session-hub/types.ts";
import type { SessionRecord } from "./session-store.ts";

function makeRecord(overrides: Partial<SessionRecord>): SessionRecord {
	return {
		id: "s1",
		path: "/tmp/s1.jsonl",
		cwd: "/work",
		projectPath: undefined,
		created: 1,
		name: undefined,
		firstMessage: "",
		lastActivityAt: undefined,
		parentSessionPath: undefined,
		size: undefined,
		mtimeMs: undefined,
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

function makeDeps(records: SessionRecord[] = []): {
	deps: PluginSessionsFacadeDeps;
	createSession: ReturnType<typeof vi.fn>;
	openSession: ReturnType<typeof vi.fn>;
	ownedSessionFiles: ReturnType<typeof vi.fn>;
	deleteSessionFiles: ReturnType<typeof vi.fn>;
} {
	const createSession = vi.fn(async () => ({}) as SessionSnapshot);
	const openSession = vi.fn(async () => ({}) as SessionSnapshot);
	const ownedSessionFiles = vi.fn(() =>
		records.filter((r) => r.owner?.startsWith("plugin:demo") === true).map((r) => r.path),
	);
	const deleteSessionFiles = vi.fn(async (files: string[]) => files.length);
	const deps: PluginSessionsFacadeDeps = {
		sessionStore: {
			list: () => records,
			listByOwner: () => [],
			findByPath: (path) => records.find((r) => r.path === path),
			ownedSessionFiles,
		},
		hub: {
			statusOf: () => IDLE_STATUS,
			createSession,
			openSession,
			turnTicket: () => ({ cancelled: () => false }),
			withSession: async (_id, fn) =>
				fn({ prompt: async () => {}, setModel: async () => {}, setThinkingLevel: async () => {} } as never),
			cancelPendingTurns: () => {},
			hold: () => ({ release: () => {} }),
			agent: () => ({ abort: async () => {} }) as never,
			subscribe: async () => ({ seq: 0 }) as never,
			unsubscribe: () => {},
			renameSession: async () => {},
		},
		tiers: { of: () => ({ tier: "active", since: null }) },
		factory: { availableModels: async () => [] },
		deleteSessionFiles,
	};
	return { deps, createSession, openSession, ownedSessionFiles, deleteSessionFiles };
}

describe("createPluginSessionsFacade", () => {
	it("createSession 默认 hidden: true 并写入 plugin:<id>[:<scope>] 归属", async () => {
		const { deps, createSession } = makeDeps();
		const facade = createPluginSessionsFacade("demo", deps);
		await facade.createSession({ cwd: "/work", scope: "bot-1" });
		expect(createSession).toHaveBeenCalledWith({
			cwd: "/work",
			ownership: { owner: "plugin:demo:bot-1", hidden: true },
		});
	});

	it("openSession 打开既有非本插件会话时拒绝改写归属", async () => {
		const userSession = makeRecord({ id: "u1", path: "/tmp/user.jsonl", hidden: false, owner: undefined });
		const otherPluginSession = makeRecord({
			id: "o1",
			path: "/tmp/other.jsonl",
			hidden: true,
			owner: "plugin:other",
		});
		const { deps, openSession, deleteSessionFiles } = makeDeps([userSession, otherPluginSession]);
		const facade = createPluginSessionsFacade("demo", deps);

		await facade.openSession("/tmp/user.jsonl", { scope: "bot-1", hidden: true });
		expect(openSession).toHaveBeenCalledWith("/tmp/user.jsonl", undefined, {});

		await facade.openSession("/tmp/other.jsonl", { scope: "bot-1", hidden: true });
		expect(openSession).toHaveBeenCalledWith("/tmp/other.jsonl", undefined, {});

		expect(await facade.deleteOwnedSessions()).toBe(0);
		expect(deleteSessionFiles).toHaveBeenCalledWith([]);
	});

	it("openSession 打开本插件已有可见会话且只传 scope 时保留 hidden: false", async () => {
		const ownVisible = makeRecord({
			id: "p1",
			path: "/tmp/p1.jsonl",
			hidden: false,
			owner: "plugin:demo:old",
		});
		const { deps, openSession } = makeDeps([ownVisible]);
		const facade = createPluginSessionsFacade("demo", deps);

		await facade.openSession("/tmp/p1.jsonl", { scope: "new" });
		expect(openSession).toHaveBeenCalledWith("/tmp/p1.jsonl", undefined, {
			ownership: { owner: "plugin:demo:new", hidden: false },
		});
	});

	it("openSession 打开本插件已有隐藏会话且显式传 hidden: false 时更新为可见", async () => {
		const ownHidden = makeRecord({
			id: "p2",
			path: "/tmp/p2.jsonl",
			hidden: true,
			owner: "plugin:demo",
		});
		const { deps, openSession } = makeDeps([ownHidden]);
		const facade = createPluginSessionsFacade("demo", deps);

		await facade.openSession("/tmp/p2.jsonl", { hidden: false });
		expect(openSession).toHaveBeenCalledWith("/tmp/p2.jsonl", undefined, {
			ownership: { owner: "plugin:demo", hidden: false },
		});
	});

	it("openSession 对尚无记录的新路径只传 scope 时默认 hidden: false", async () => {
		const { deps, openSession } = makeDeps([]);
		const facade = createPluginSessionsFacade("demo", deps);

		await facade.openSession("/tmp/fresh.jsonl", { scope: "s1" });
		expect(openSession).toHaveBeenCalledWith("/tmp/fresh.jsonl", undefined, {
			ownership: { owner: "plugin:demo:s1", hidden: false },
		});
	});

	it("deleteOwnedSessions 仅按本插件命名空间前缀删除", async () => {
		const { deps, ownedSessionFiles, deleteSessionFiles } = makeDeps([
			makeRecord({ id: "d1", path: "/tmp/d1.jsonl", owner: "plugin:demo", hidden: true }),
		]);
		const facade = createPluginSessionsFacade("demo", deps);

		expect(await facade.deleteOwnedSessions()).toBe(1);
		expect(ownedSessionFiles).toHaveBeenCalledWith("plugin:demo", { prefix: true });
		expect(deleteSessionFiles).toHaveBeenCalledWith(["/tmp/d1.jsonl"]);
	});

	it("sendMessage 透传 images 与 streamingBehavior 给 agent.prompt", async () => {
		const prompt = vi.fn(async () => {});
		const { deps } = makeDeps();
		deps.hub.withSession = async (_id, fn) =>
			fn({ prompt, setModel: async () => {}, setThinkingLevel: async () => {} } as never);
		const facade = createPluginSessionsFacade("demo", deps);

		const images = [{ type: "image" as const, data: "AQID", mimeType: "image/png" }];
		await facade.sendMessage("s1", "看看这张图", { images, streamingBehavior: "followUp" });
		expect(prompt).toHaveBeenCalledWith("看看这张图", { images, streamingBehavior: "followUp" });
	});

	it("compactSession 与 getSessionHistory 透传给会话代理", async () => {
		const compact = vi.fn(async () => {});
		const entryPage = vi.fn(() => ({ entries: [{ id: "e1", type: "message" }], nextCursor: undefined }));
		const { deps } = makeDeps();
		deps.hub.withSession = async (_id, fn) =>
			fn({
				compact,
				entryPage,
				prompt: async () => {},
				setModel: async () => {},
				setThinkingLevel: async () => {},
			} as never);
		const facade = createPluginSessionsFacade("demo", deps);

		await facade.compactSession("s1", "保留结论");
		expect(compact).toHaveBeenCalledWith("保留结论");
		const entries = await facade.getSessionHistory("s1", 5);
		expect(entryPage).toHaveBeenCalledWith(undefined, 5, "older");
		expect(entries).toHaveLength(1);
	});
});
