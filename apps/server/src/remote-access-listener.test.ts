/**
 * 远程接入（Token 配对直连）端到端集成测试。
 *
 * 覆盖热启停动态 TCP 监听、一次性配对码换取设备 Token、设备 Token 认证授予 admin 权限、
 * 在线态统计、单设备吊销即时踢线与停用后拒绝连接。
 */
import { mkdtemp, rm } from "node:fs/promises";
import { connect, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeFrame, FrameDecoder, type PairResultFrame, type RemoteAccessStatus } from "@facet/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ServerConfig } from "./config.ts";
import { startEndpoint } from "./endpoint.ts";
import { ModelsChannel } from "./models-channel.ts";
import { RemoteAccessStore } from "./remote-access.ts";
import { SessionHub } from "./session-hub.ts";
import { testSessionStore, testSessionTiers } from "./session-store.test-support.ts";
import { SessionsChannel } from "./sessions-channel.ts";
import { SettingsStore } from "./settings-store.ts";
import { testSocketPath } from "./socket.test-support.ts";

/** 临时申请一个空闲本地 TCP 端口并立即释放，供动态远程监听测试绑定。 */
async function reserveFreePort(): Promise<number> {
	const probe = createServer();
	await new Promise<void>((resolve, reject) => {
		probe.once("error", reject);
		probe.listen(0, "127.0.0.1", () => resolve());
	});
	const address = probe.address();
	const port = typeof address === "object" && address !== null ? address.port : 0;
	await new Promise<void>((resolve) => probe.close(() => resolve()));
	return port;
}

/** 轻量按行测试客户端，支持 unix socket 与 TCP。 */
class TestClient {
	private readonly socket: Socket;
	private readonly decoder = new FrameDecoder();
	private seq = 0;
	private readonly frames: Record<string, unknown>[] = [];
	private readonly waiters: (() => void)[] = [];
	readonly closed: Promise<void>;

	constructor(socket: Socket) {
		this.socket = socket;
		socket.setEncoding("utf8");
		socket.on("data", (chunk: string) => {
			for (const line of this.decoder.push(chunk)) {
				this.frames.push(JSON.parse(line) as Record<string, unknown>);
				for (const waiter of this.waiters.splice(0)) {
					waiter();
				}
			}
		});
		this.closed = new Promise<void>((resolve) => {
			socket.once("close", () => resolve());
		});
	}

	static async connectPath(path: string): Promise<TestClient> {
		const socket = connect({ path });
		await new Promise<void>((resolve, reject) => {
			socket.once("connect", () => resolve());
			socket.once("error", reject);
		});
		return new TestClient(socket);
	}

	static async connectTcp(host: string, port: number): Promise<TestClient> {
		const socket = connect({ host, port });
		await new Promise<void>((resolve, reject) => {
			socket.once("connect", () => resolve());
			socket.once("error", reject);
		});
		return new TestClient(socket);
	}

	sendRaw(frame: Record<string, unknown>): void {
		this.socket.write(`${JSON.stringify(frame)}\n`);
	}

	async waitFor<T>(match: (frame: Record<string, unknown>) => boolean, timeoutMs = 3_000): Promise<T> {
		const deadline = Date.now() + timeoutMs;
		for (;;) {
			const idx = this.frames.findIndex(match);
			if (idx >= 0) {
				const [frame] = this.frames.splice(idx, 1);
				return frame as T;
			}
			const left = deadline - Date.now();
			if (left <= 0) {
				throw new Error("Timed out waiting for frame");
			}
			await new Promise<void>((resolve) => {
				const timer = setTimeout(resolve, Math.min(left, 200));
				this.waiters.push(() => {
					clearTimeout(timer);
					resolve();
				});
			});
		}
	}

	async request<T>(method: string, params: unknown = {}): Promise<T> {
		this.seq += 1;
		const id = `req-${this.seq}`;
		this.socket.write(encodeFrame({ type: "request", id, method, params } as never));
		const frame = await this.waitFor<{ ok: boolean; data?: T; error?: { message: string } }>(
			(item) => item.type === "response" && item.id === id,
		);
		if (!frame.ok) {
			throw new Error(frame.error?.message ?? "Request failed");
		}
		return frame.data as T;
	}

	close(): void {
		this.socket.destroy();
	}
}

let dir: string;
let endpoint: Awaited<ReturnType<typeof startEndpoint>> | undefined;
let clients: TestClient[] = [];

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "facet-remote-tcp-"));
	clients = [];
});

afterEach(async () => {
	for (const client of clients) {
		client.close();
	}
	await endpoint?.close();
	endpoint = undefined;
	await rm(dir, { recursive: true, force: true });
});

async function startTestHost() {
	const socketPath = testSocketPath("remote-tcp");
	const config: ServerConfig = {
		host: "127.0.0.1",
		port: 0,
		socketPath,
		token: "host-secret",
		agentDir: dir,
		sessionDir: undefined,
		dataDir: dir,
		configDir: dir,
		acpDir: dir,
		scratchDir: join(dir, "scratch"),
		worktreeDir: join(dir, "worktrees"),
		remotePermission: "view",
		webPort: undefined,
		webRoot: undefined,
		replayLimit: 32,
		sessionIdleMs: 60_000,
		hostName: "Workstation",
		debug: false,
	};
	const factory = {
		create: async () => {
			throw new Error("unused");
		},
		open: async () => {
			throw new Error("unused");
		},
		fork: async () => {
			throw new Error("unused");
		},
		peekSessionId: async () => "s1",
		listSessions: async () => [],
		agentDir: dir,
		sessionDir: dir,
	} as never;
	const hub = new SessionHub({ factory, replayLimit: 32 });
	const settingsStore = await SettingsStore.open({ file: join(dir, "settings.json") });
	const remoteAccessStore = new RemoteAccessStore({ file: join(dir, "remote-access.json") });
	await remoteAccessStore.load();
	endpoint = await startEndpoint({
		config,
		factory,
		hub,
		sessionStore: testSessionStore(),
		tiers: testSessionTiers(),
		settingsStore,
		hostId: "host-1",
		sessions: new SessionsChannel(32),
		modelLog: new ModelsChannel(32),
		remoteAccessStore,
		remoteAccessBindHost: "127.0.0.1",
	});
	return { socketPath };
}

describe("remote TCP pairing & auth", () => {
	it("supports hot enable, pairing code redemption, admin auth, online status, revoke kick, and disable", async () => {
		const { socketPath } = await startTestHost();

		const local = await TestClient.connectPath(socketPath);
		clients.push(local);
		local.sendRaw({ type: "auth" });
		const localHello = await local.waitFor<{ type: "hello"; role: string; canManage: boolean }>(
			(frame) => frame.type === "hello",
		);
		expect(localHello.role).toBe("admin");
		expect(localHello.canManage).toBe(true);

		const initial = await local.request<RemoteAccessStatus>("getRemoteAccess");
		expect(initial.enabled).toBe(false);
		expect(initial.listeningPort).toBeUndefined();

		const freePort = await reserveFreePort();
		const enabled = await local.request<RemoteAccessStatus>("setRemoteAccess", {
			enabled: true,
			port: freePort,
		});
		expect(enabled.enabled).toBe(true);
		expect(enabled.listeningPort).toBe(freePort);
		expect(enabled.listenError).toBeUndefined();

		const pairing = await local.request<{ code: string; expiresAt: number; port: number }>(
			"createPairingCode",
		);
		expect(pairing.port).toBe(freePort);

		// 使用一次性配对码换取设备 Token
		const pairClient = await TestClient.connectTcp("127.0.0.1", freePort);
		clients.push(pairClient);
		pairClient.sendRaw({ type: "pair", code: pairing.code, deviceName: "MacBook Pro" });
		const pairResult = await pairClient.waitFor<PairResultFrame>((frame) => frame.type === "pair_result");
		expect(pairResult.ok).toBe(true);
		if (!pairResult.ok) {
			throw new Error("Expected pairing to succeed");
		}
		expect(pairResult.hostName).toBe("Workstation");
		expect(pairResult.deviceToken.length).toBeGreaterThan(20);
		await pairClient.closed;

		// 重复消费同一个配对码应被拒绝
		const replayClient = await TestClient.connectTcp("127.0.0.1", freePort);
		clients.push(replayClient);
		replayClient.sendRaw({ type: "pair", code: pairing.code, deviceName: "Attacker" });
		const replayResult = await replayClient.waitFor<PairResultFrame>((frame) => frame.type === "pair_result");
		expect(replayResult.ok).toBe(false);
		await replayClient.closed;

		// 远端设备凭设备 Token 直连并拿到 admin 权限
		const remote = await TestClient.connectTcp("127.0.0.1", freePort);
		clients.push(remote);
		remote.sendRaw({ type: "auth", token: pairResult.deviceToken });
		const remoteHello = await remote.waitFor<{ type: "hello"; role: string; canManage: boolean }>(
			(frame) => frame.type === "hello",
		);
		expect(remoteHello.role).toBe("admin");
		expect(remoteHello.canManage).toBe(true);

		const withOnline = await local.request<RemoteAccessStatus>("getRemoteAccess");
		expect(withOnline.devices).toHaveLength(1);
		expect(withOnline.devices[0]?.name).toBe("MacBook Pro");
		expect(withOnline.devices[0]?.online).toBe(true);

		// 吊销设备后应立即踢下在线连接，且后续重连报 token_mismatch
		const afterRevoke = await local.request<RemoteAccessStatus>("revokePairedDevice", {
			deviceId: pairResult.deviceId,
		});
		expect(afterRevoke.devices).toHaveLength(0);
		await remote.closed;

		const rejected = await TestClient.connectTcp("127.0.0.1", freePort);
		clients.push(rejected);
		rejected.sendRaw({ type: "auth", token: pairResult.deviceToken });
		const authRejected = await rejected.waitFor<{ type: "auth_rejected"; code: string }>(
			(frame) => frame.type === "auth_rejected",
		);
		expect(authRejected.code).toBe("token_mismatch");
		await rejected.closed;

		// 关闭远程接入后应停止监听端口
		const disabled = await local.request<RemoteAccessStatus>("setRemoteAccess", { enabled: false });
		expect(disabled.enabled).toBe(false);
		expect(disabled.listeningPort).toBeUndefined();
		await expect(TestClient.connectTcp("127.0.0.1", freePort)).rejects.toThrow();
	});
});
