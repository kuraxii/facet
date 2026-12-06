import type { SessionTransport } from "@facet/client-core";
import type {
	ActionFrame,
	Channel,
	RequestMethod,
	RequestParams,
	RequestResults,
	SessionSnapshot,
} from "@facet/protocol";
import { describe, expect, it } from "vitest";
import { SideSessionPool } from "./side-sessions.ts";

function fakeSnapshot(id: string): SessionSnapshot {
	return {
		id,
		file: undefined,
		cwd: "/tmp/project",
		createdAt: "2026-12-06T00:00:00Z",
		agentId: "pi",
		capabilities: {
			configStyle: "pi",
			supportsThinking: true,
			supportsSteering: true,
			supportsFollowUp: true,
			supportsImages: true,
			canFork: true,
			canRevert: true,
		},
		phase: "idle",
		activity: "idle",
		thinkingLevel: "off",
		queued: { steering: [], followUp: [] },
		maintenance: "none",
		initialization: { kind: "ready" },
		extensionUi: { prompts: [] },
		isCompacting: false,
		hasPendingSend: false,
		notices: [],
		inheritFrom: { sessionId: "main-1", leafId: "leaf-1" },
	} as unknown as SessionSnapshot;
}

class FakePoolTransport implements SessionTransport {
	readonly calls: { method: string; params: unknown }[] = [];
	private stateListener:
		| ((state: "connecting" | "ready" | "reconnecting" | "disconnected") => void)
		| undefined;
	private seq = 0;

	async request<M extends RequestMethod>(method: M, params?: RequestParams[M]): Promise<RequestResults[M]> {
		this.calls.push({ method, params });
		const result = (() => {
			switch (method) {
				case "subscribe": {
					const channel = (params as { channel: Channel }).channel;
					return {
						seq: this.seq,
						resync: false,
						session: channel.startsWith("session:") ? fakeSnapshot(channel.slice(9)) : undefined,
					};
				}
				case "entriesAfter":
					return { entries: [], leafId: "leaf-1" };
				case "listCommands":
					return { commands: [] };
				default:
					return {};
			}
		})();
		return result as unknown as RequestResults[M];
	}

	dispatch(): number {
		this.seq += 1;
		return this.seq;
	}

	onAction(_listener: (frame: ActionFrame) => void): () => void {
		return () => undefined;
	}

	onStateChange(
		listener: (state: "connecting" | "ready" | "reconnecting" | "disconnected") => void,
	): () => void {
		this.stateListener = listener;
		return () => {
			this.stateListener = undefined;
		};
	}

	emitReady(): void {
		this.stateListener?.("ready");
	}
}

describe("SideSessionPool", () => {
	it("同一主会话重复 ensure 复用既有本地接入；显式 destroy 才释放服务端", async () => {
		const transport = new FakePoolTransport();
		let created = 0;
		const pool = new SideSessionPool({
			transport,
			createSideSession: async () => {
				created += 1;
				return fakeSnapshot(`side-${created}`);
			},
		});

		pool.ensure("main-a");
		pool.ensure("main-a");
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(created).toBe(1);
		const entryA = pool.get("main-a");
		expect(entryA?.status).toBe("ready");
		expect(entryA?.openedSessionId).toBe("side-1");

		pool.ensure("main-b");
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(pool.get("main-a")).toBe(entryA);
		expect(pool.get("main-b")?.openedSessionId).toBe("side-2");

		// 显式 destroy B 才发 releaseSession，A 原样保留
		await pool.destroy("main-b");
		expect(pool.get("main-b")).toBeUndefined();
		expect(pool.get("main-a")).toBe(entryA);
		expect(transport.calls.filter((c) => c.method === "releaseSession").map((c) => c.params)).toEqual([
			{ sessionId: "side-2" },
		]);
	});

	it("createSideSession 还在途时 destroy 会回收，而 detach 只退订不杀服务端", async () => {
		const transport = new FakePoolTransport();
		let resolveCreate!: (snapshot: SessionSnapshot) => void;
		const pool = new SideSessionPool({
			transport,
			createSideSession: () =>
				new Promise<SessionSnapshot>((resolve) => {
					resolveCreate = resolve;
				}),
		});

		pool.ensure("main-a");
		expect(pool.get("main-a")?.status).toBe("opening");

		await pool.destroy("main-a");
		expect(pool.get("main-a")).toBeUndefined();

		resolveCreate(fakeSnapshot("side-leaked"));
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(transport.calls.filter((c) => c.method === "releaseSession").map((c) => c.params)).toEqual([
			{ sessionId: "side-leaked" },
		]);

		// detach 在途时不发 releaseSession
		let resolveCreate2!: (snapshot: SessionSnapshot) => void;
		const pool2 = new SideSessionPool({
			transport: new FakePoolTransport(),
			createSideSession: () =>
				new Promise<SessionSnapshot>((resolve) => {
					resolveCreate2 = resolve;
				}),
		});
		const transport2 = (pool2 as unknown as { deps: { transport: FakePoolTransport } }).deps.transport;
		pool2.ensure("main-b");
		await pool2.detach("main-b");
		resolveCreate2(fakeSnapshot("side-kept"));
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(transport2.calls.filter((c) => c.method === "releaseSession")).toEqual([]);
	});

	it("syncFromParent 在服务端清除或更换旁路时只做本地对齐；detachAll 不杀服务端会话", async () => {
		const transport = new FakePoolTransport();
		let attempt = 0;
		const pool = new SideSessionPool({
			transport,
			createSideSession: async () => {
				attempt += 1;
				if (attempt === 1) {
					throw new Error("boom");
				}
				return fakeSnapshot(`side-${attempt}`);
			},
		});

		pool.ensure("main-a");
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(pool.get("main-a")?.status).toBe("error");

		pool.retry("main-a");
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(pool.get("main-a")?.openedSessionId).toBe("side-2");

		// 另一端换了旁路 id：本地卸载旧句柄但不发 releaseSession
		pool.syncFromParent("main-a", "side-other");
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(pool.get("main-a")).toBeUndefined();
		expect(transport.calls.filter((c) => c.method === "releaseSession")).toEqual([]);

		pool.ensure("main-a", "side-other");
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(pool.get("main-a")?.openedSessionId).toBe("side-3");

		// detachAll 只退订，绝不发 releaseSession
		await pool.detachAll();
		expect(pool.get("main-a")).toBeUndefined();
		expect(transport.calls.filter((c) => c.method === "releaseSession")).toEqual([]);
	});
});
