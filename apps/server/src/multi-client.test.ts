/**
 * 两个端接同一台主机的行为。
 *
 * 用真实的端点与 WebSocket 连接，工厂与会话换成假实现：验证多个端订阅同一会话时收到
 * 同一串动作、并发写同一轮时只有一条执行、断线重连按序号补齐。
 */
import { mkdtemp, rm } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	ContextBreakdown,
	ContextUsage,
	Entry,
	SessionEvent,
	SessionEventListener,
	SessionSnapshot,
	SlashCommand,
} from "@facet/protocol";
import { type Channel, encodeFrame, FrameDecoder, makeChannel } from "@facet/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ServerConfig } from "./config.ts";
import { startEndpoint } from "./endpoint.ts";
import { ModelsChannel } from "./models-channel.ts";
import type { HubAgent } from "./session-hub.ts";
import { SessionHub } from "./session-hub.ts";
import { testSessionStore, testSessionTiers } from "./session-store.test-support.ts";
import { SessionsChannel } from "./sessions-channel.ts";
import { SettingsStore } from "./settings-store.ts";
import { testSocketPath } from "./socket.test-support.ts";

const SESSION = makeChannel("session", "s1");
const CHAT = makeChannel("chat", "s1");

/** 只够端点与登记表用的会话。prompt 只改运行标记，不产生真实输出。 */
class FakeAgent implements HubAgent {
	readonly id = "s1";
	readonly file: string;
	readonly cwd: string;
	busy = false;
	streaming = false;
	readonly prompts: string[] = [];
	private readonly listeners = new Set<SessionEventListener>();

	constructor(cwd: string = tmpdir(), file: string = join(cwd, "s1.jsonl")) {
		this.cwd = cwd;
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

	get isStreaming(): boolean {
		return this.streaming;
	}

	subscribe(listener: SessionEventListener): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	async prompt(text: string): Promise<void> {
		this.prompts.push(text);
		this.streaming = true;
		this.busy = true;
	}

	emit(event: SessionEvent): void {
		for (const listener of [...this.listeners]) {
			listener(event);
		}
	}

	entryPage(): { entries: Entry[]; nextCursor: string | undefined } {
		return { entries: [], nextCursor: undefined };
	}

	entryWindow(): { entries: Entry[]; olderCursor: string | undefined; newerCursor: string | undefined } {
		return { entries: [], olderCursor: undefined, newerCursor: undefined };
	}

	sessionOutline() {
		return [];
	}

	entriesAfter(): { entries: Entry[]; leafId: string | null } {
		return { entries: [], leafId: null };
	}

	entryBefore(): string | null {
		return null;
	}

	leafEntryId(): string | null {
		return null;
	}

	setName(): void {}
	async revertTo(): Promise<string | undefined> {
		return undefined;
	}
	dispose(): void {}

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
			cwd: this.cwd,
			name: "会话一",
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
}

/** 一条连接上的测试端：按行发帧、收动作帧。 */
class TestClient {
	private readonly socket: ReturnType<typeof connect>;
	private seq = 0;
	private readonly pending = new Map<string, (result: unknown) => void>();
	readonly frames: { channel: Channel; action: { type: string }; seq: number; rejectionReason?: string }[] =
		[];
	readonly acks: { channel: Channel; actionType: string; clientSeq: number; handled?: boolean }[] = [];
	private readonly decoder = new FrameDecoder();

	constructor(socket: ReturnType<typeof connect>) {
		this.socket = socket;
		socket.setEncoding("utf8");
		socket.on("data", (chunk: string) => {
			for (const line of this.decoder.push(chunk)) {
				this.receive(line);
			}
		});
	}

	/** 处理一帧：响应交给等待者，动作记下来。 */
	private receive(raw: string): void {
		const frame = JSON.parse(raw) as {
			type: string;
			id?: string;
			data?: unknown;
			channel?: Channel;
			action?: { type: string };
			actionType?: string;
			origin?: { clientId: string; clientSeq: number };
			handled?: boolean;
			serverSeq?: number;
			rejectionReason?: string;
		};
		if (frame.type === "response" && frame.id !== undefined) {
			this.pending.get(frame.id)?.(frame.data);
			this.pending.delete(frame.id);
			return;
		}
		if (frame.type === "dispatch_ack" && frame.channel !== undefined && frame.actionType !== undefined) {
			this.acks.push({
				channel: frame.channel,
				actionType: frame.actionType,
				clientSeq: frame.origin?.clientSeq ?? 0,
				...(frame.handled === undefined ? {} : { handled: frame.handled }),
			});
			return;
		}
		if (frame.type === "action" && frame.channel !== undefined && frame.action !== undefined) {
			this.frames.push({
				channel: frame.channel,
				action: frame.action,
				seq: frame.serverSeq ?? 0,
				...(frame.rejectionReason === undefined ? {} : { rejectionReason: frame.rejectionReason }),
			});
		}
	}

	static async connect(port: number, token = ""): Promise<TestClient> {
		const socket = connect({ host: "127.0.0.1", port });
		await new Promise<void>((resolve, reject) => {
			socket.once("connect", () => resolve());
			socket.once("error", reject);
		});
		const client = new TestClient(socket);
		// 首帧是令牌，主机校验通过才回 hello
		socket.write(encodeFrame({ type: "auth", token }));
		return client;
	}

	request<M extends string>(method: M, params: unknown): Promise<unknown> {
		this.seq += 1;
		const id = `r${this.seq}`;
		return new Promise((resolve) => {
			this.pending.set(id, resolve);
			this.socket.write(encodeFrame({ type: "request", id, method, params } as never));
		});
	}

	async subscribe(channel: Channel, since?: number): Promise<{ seq: number; resync: boolean }> {
		return (await this.request("subscribe", since === undefined ? { channel } : { channel, since })) as {
			seq: number;
			resync: boolean;
		};
	}

	dispatch(channel: Channel, action: unknown, clientSeq?: number): void {
		this.socket.write(
			encodeFrame(
				(clientSeq === undefined
					? { type: "dispatch", channel, action }
					: { type: "dispatch", channel, action, clientSeq }) as never,
			),
		);
	}

	close(): void {
		this.socket.end();
		this.socket.destroy();
	}
}

let dir: string;
let agent: FakeAgent;
let endpoint: { port: number; socketPath?: string; close(): Promise<void> };
let clients: TestClient[] = [];

function config(dataDir: string, overrides: Partial<ServerConfig> = {}): ServerConfig {
	return {
		host: "127.0.0.1",
		port: 0,
		socketPath: undefined,
		token: undefined,
		remotePermission: "view",
		webPort: undefined,
		webRoot: undefined,
		agentDir: dataDir,
		sessionDir: undefined,
		dataDir,
		configDir: dataDir,
		acpDir: dataDir,
		scratchDir: `${dataDir}/scratch`,
		worktreeDir: `${dataDir}/worktrees`,
		replayLimit: 32,
		sessionIdleMs: 60_000,
		hostName: "测试主机",
		debug: false,
		...overrides,
	};
}

/** 端点用得上的工厂入口，全部指向同一个假会话。 */
function fakeFactory(dataDir: string) {
	return {
		create: async () => agent,
		open: async () => agent,
		fork: async () => agent,
		peekSessionId: async () => "s1",
		listSessions: async () => [
			{
				id: "s1",
				path: agent.file,
				cwd: agent.cwd,
				name: "会话一",
				parentSessionPath: undefined,
				created: 1,
				modified: 2,
				firstMessage: "",
			},
		],
		agentDir: dataDir,
		sessionDir: dataDir,
	} as never;
}

/** 一个已打开会话的登记表。 */
function fakeHub(): SessionHub<FakeAgent> {
	return new SessionHub<FakeAgent>({
		factory: {
			create: async () => agent,
			open: async () => agent,
			fork: async () => agent,
			peekSessionId: async () => "s1",
		},
		replayLimit: 32,
		idleCloseMs: 60_000,
	});
}

/** 用测试目录建一个端点，用例里改令牌或监听方式时用。 */
async function startTestEndpoint(overrides: Partial<ServerConfig> = {}) {
	const hub = fakeHub();
	await hub.openSession(agent.file);
	return await startEndpoint({
		config: config(dir, overrides),
		factory: fakeFactory(dir),
		// 假会话只实现端点用到的那部分接口，泛型对不上，测试里按 never 收窄
		hub: hub as never,
		sessionStore: testSessionStore(),
		tiers: testSessionTiers(),
		settingsStore: await SettingsStore.open({
			file: join(dir, `settings-${Math.random().toString(36).slice(2)}.json`),
		}),
		hostId: "h",
		sessions: new SessionsChannel(32),
		modelLog: new ModelsChannel(32),
	});
}

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "facet-multi-"));
	agent = new FakeAgent(dir, join(dir, "s1.jsonl"));
	endpoint = await startTestEndpoint();
});

afterEach(async () => {
	for (const client of clients) {
		client.close();
	}
	clients = [];
	await endpoint.close();
	await rm(dir, { recursive: true, force: true });
});

async function openClient(token?: string): Promise<TestClient> {
	const client = await TestClient.connect(endpoint.port, token);
	clients.push(client);
	return client;
}

/** 等一会儿，让广播帧到达。 */
async function settle(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 60));
}

describe("令牌与 unix socket", () => {
	it("令牌不对时断开，拿不到 hello", async () => {
		await endpoint.close();
		endpoint = await startTestEndpoint({ token: "正确的令牌" });
		const client = await TestClient.connect(endpoint.port, "错的令牌");
		clients.push(client);
		await settle();
		// 主机直接断开，没有 hello 也没有任何请求的应答
		expect(client.frames).toEqual([]);
	});

	it("不带令牌时连不上", async () => {
		await endpoint.close();
		endpoint = await startTestEndpoint({ token: "正确的令牌" });
		const client = await TestClient.connect(endpoint.port, "");
		clients.push(client);
		await settle();
		expect(client.frames).toEqual([]);
	});

	it("令牌正确时正常握手", async () => {
		await endpoint.close();
		endpoint = await startTestEndpoint({ token: "正确的令牌" });
		const client = await TestClient.connect(endpoint.port, "正确的令牌");
		clients.push(client);
		await client.subscribe(SESSION);
		expect(client.frames.length).toBeGreaterThanOrEqual(0);
	});

	it("unix socket 上同样能连", async () => {
		await endpoint.close();
		const socketPath = testSocketPath(dir);
		endpoint = await startTestEndpoint({ socketPath, token: "令牌" });
		expect(endpoint.socketPath).toBe(socketPath);
		const socket = connect({ path: socketPath });
		const client = new TestClient(socket);
		clients.push(client);
		await new Promise<void>((resolve) => socket.once("connect", () => resolve()));
		socket.write(encodeFrame({ type: "auth", token: "令牌" }));
		await settle();
		const response = (await client.request("listSessions", {})) as { sessions: unknown[] };
		expect(Array.isArray(response.sessions)).toBe(true);
	});
});

describe("两个端接同一台主机", () => {
	it("订阅同一会话时收到同一串动作", async () => {
		const first = await openClient();
		const second = await openClient();
		for (const client of [first, second]) {
			await client.subscribe(SESSION);
			await client.subscribe(CHAT);
		}
		agent.emit({ type: "queue", steering: ["补充"], followUp: [] } as never);
		agent.emit({ type: "turnFinished", aborted: false, failure: undefined } as never);
		await settle();
		expect(first.frames.length).toBeGreaterThan(0);
		expect(first.frames.map((frame) => [frame.channel, frame.action, frame.seq])).toEqual(
			second.frames.map((frame) => [frame.channel, frame.action, frame.seq]),
		);
	});

	it("一个端发消息，另一个端收到同一条广播", async () => {
		const first = await openClient();
		const second = await openClient();
		await first.subscribe(SESSION);
		await second.subscribe(SESSION);
		first.dispatch(CHAT, { type: "chat/turnStarted", text: "你好" }, 1);
		await settle();
		expect(agent.prompts).toEqual(["你好"]);
		// 受理回执只通过顶层 dispatch_ack 回给发起方，不进通道动作流
		expect(first.acks).toEqual([
			{ channel: CHAT, actionType: "chat/turnStarted", clientSeq: 1, handled: true },
		]);
		expect(second.acks).toEqual([]);
		// 通道上的动作两端一致
		const broadcast = (frames: { channel: string; action: unknown; seq: number }[]) =>
			frames.map((frame) => [frame.channel, frame.action, frame.seq]);
		expect(broadcast(second.frames)).toEqual(broadcast(first.frames));
	});

	it("并发写同一轮时只有一条执行，另一条被明确拒绝", async () => {
		const first = await openClient();
		const second = await openClient();
		await first.subscribe(SESSION);
		await second.subscribe(SESSION);
		first.dispatch(CHAT, { type: "chat/turnStarted", text: "第一条" });
		second.dispatch(CHAT, { type: "chat/turnStarted", text: "第二条" });
		await settle();
		expect(agent.prompts).toEqual(["第一条"]);
		const rejected = [...first.frames, ...second.frames].filter(
			(frame) => frame.rejectionReason !== undefined,
		);
		expect(rejected).toHaveLength(1);
		expect(rejected[0]?.rejectionReason).toContain("streamingBehavior");
	});

	it("手动压缩走会话通道，运行中被拒绝", async () => {
		const peer = await openClient();
		await peer.subscribe(SESSION);
		peer.dispatch(SESSION, { type: "session/compact" });
		await settle();
		expect(agent.compactCalls).toBe(1);

		agent.busy = true;
		peer.dispatch(SESSION, { type: "session/compact" });
		await settle();
		expect(agent.compactCalls).toBe(1);
		const rejected = peer.frames.filter((frame) => frame.rejectionReason !== undefined);
		expect(rejected.at(-1)?.rejectionReason).toContain("wait for it to stop");
	});

	it("同一个 clientSeq 重复投递只执行一次", async () => {
		const peer = await openClient();
		await peer.subscribe(CHAT);
		// 界面重试时会把同一条动作再发一遍，主机按 (clientId, clientSeq) 认出来
		peer.dispatch(CHAT, { type: "chat/turnStarted", text: "只发一次" }, 1);
		await settle();
		peer.dispatch(CHAT, { type: "chat/turnStarted", text: "只发一次" }, 1);
		await settle();
		expect(agent.prompts).toEqual(["只发一次"]);
	});

	it("断线重连按序号补齐中间的动作", async () => {
		const first = await openClient();
		const second = await openClient();
		await first.subscribe(SESSION);
		await second.subscribe(SESSION);
		agent.emit({ type: "queue", steering: ["断线前"], followUp: [] } as never);
		await settle();
		const seen = first.frames.at(-1)?.seq ?? 0;
		first.close();
		agent.emit({ type: "queue", steering: ["断线中"], followUp: [] } as never);
		await settle();

		const again = await openClient();
		const resumed = await again.subscribe(SESSION, seen);
		await settle();
		expect(resumed.resync).toBe(false);
		const texts = again.frames
			.filter((frame) => frame.action.type === "session/queueChanged")
			.map((frame) => (frame.action as unknown as { steering: string[] }).steering[0]);
		expect(texts).toEqual(["断线中"]);
	});
});
