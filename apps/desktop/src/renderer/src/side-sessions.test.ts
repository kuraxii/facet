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
	it("同一主会话重复 ensure 复用既有实例，切走再切回不销毁", async () => {
		const transport = new FakePoolTransport();
		let created = 0;
		const pool = new SideSessionPool({
			transport,
			createSideSession: async () => {
				created += 1;
				return fakeSnapshot(`side-${created}`);
			},
		});

		pool.ensure("/tmp/a.jsonl", "main-a");
		pool.ensure("/tmp/a.jsonl", "main-a");
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(created).toBe(1);
		const entryA = pool.get("/tmp/a.jsonl");
		expect(entryA?.status).toBe("ready");
		expect(entryA?.openedSessionId).toBe("side-1");

		// 切到 B 建一个独立的旁路，A 仍然保留
		pool.ensure("/tmp/b.jsonl", "main-b");
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(pool.get("/tmp/a.jsonl")).toBe(entryA);
		expect(pool.get("/tmp/b.jsonl")?.openedSessionId).toBe("side-2");

		// 关掉 B 不影响 A
		await pool.close("/tmp/b.jsonl");
		expect(pool.get("/tmp/b.jsonl")).toBeUndefined();
		expect(pool.get("/tmp/a.jsonl")).toBe(entryA);
		expect(transport.calls.filter((c) => c.method === "releaseSession").map((c) => c.params)).toEqual([
			{ sessionId: "side-2" },
		]);
	});

	it("createSideSession 还在途时 close 会在返回后立即释放服务端会话", async () => {
		const transport = new FakePoolTransport();
		let resolveCreate!: (snapshot: SessionSnapshot) => void;
		const pool = new SideSessionPool({
			transport,
			createSideSession: () =>
				new Promise<SessionSnapshot>((resolve) => {
					resolveCreate = resolve;
				}),
		});

		pool.ensure("/tmp/a.jsonl", "main-a");
		expect(pool.get("/tmp/a.jsonl")?.status).toBe("opening");

		await pool.close("/tmp/a.jsonl");
		expect(pool.get("/tmp/a.jsonl")).toBeUndefined();

		resolveCreate(fakeSnapshot("side-leaked"));
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(transport.calls.filter((c) => c.method === "releaseSession").map((c) => c.params)).toEqual([
			{ sessionId: "side-leaked" },
		]);
		expect(pool.get("/tmp/a.jsonl")).toBeUndefined();
	});

	it("建连失败落到 error 状态，retry 后重新建立；disposeAll 销毁全部", async () => {
		const transport = new FakePoolTransport();
		let attempt = 0;
		const pool = new SideSessionPool({
			transport,
			createSideSession: async () => {
				attempt += 1;
				if (attempt === 1) {
					throw new Error("boom");
				}
				return fakeSnapshot("side-recovered");
			},
		});

		pool.ensure("/tmp/a.jsonl", "main-a");
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(pool.get("/tmp/a.jsonl")?.status).toBe("error");
		expect(pool.get("/tmp/a.jsonl")?.error).toBe("boom");

		// 重复 ensure 不自动重试，防止渲染循环
		pool.ensure("/tmp/a.jsonl", "main-a");
		expect(attempt).toBe(1);

		pool.retry("/tmp/a.jsonl", "main-a");
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(pool.get("/tmp/a.jsonl")?.status).toBe("ready");
		expect(pool.get("/tmp/a.jsonl")?.openedSessionId).toBe("side-recovered");

		await pool.disposeAll();
		expect(pool.get("/tmp/a.jsonl")).toBeUndefined();
		expect(transport.calls.filter((c) => c.method === "releaseSession").map((c) => c.params)).toEqual([
			{ sessionId: "side-recovered" },
		]);
	});
});
