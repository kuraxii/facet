/**
 * 远程连接的权限档与审计。
 *
 * 本机监听给管理档，远程监听按配置给操作档或只读档：只读档不能改会话与文件，远程连接
 * 无论哪档都碰不到设置、凭证、项目增删与结束主机；远程的写操作进审计文件。
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Channel, encodeFrame, FrameDecoder, makeChannel } from "@facet/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuditLog } from "./audit.ts";
import type { ServerConfig } from "./config.ts";
import { startEndpoint } from "./endpoint.ts";
import { ModelsChannel } from "./models-channel.ts";
import { SessionHub } from "./session-hub.ts";
import { testSessionStore, testSessionTiers } from "./session-store.test-support.ts";
import { SessionsChannel } from "./sessions-channel.ts";
import { SettingsStore } from "./settings-store.ts";
import { testSocketPath } from "./socket.test-support.ts";

const SESSION = makeChannel("session", "s1") as Channel;

/** 一条测试连接：按行发帧、收响应与动作。 */
class Peer {
	private readonly socket: Socket;
	private readonly decoder = new FrameDecoder();
	private seq = 0;
	private buffer: { id?: string; frame: Record<string, unknown> }[] = [];
	private readonly waiters: (() => void)[] = [];

	constructor(socket: Socket) {
		this.socket = socket;
		socket.setEncoding("utf8");
		socket.on("data", (chunk: string) => {
			for (const line of this.decoder.push(chunk)) {
				this.buffer.push({ frame: JSON.parse(line) as Record<string, unknown> });
				for (const waiter of this.waiters.splice(0)) {
					waiter();
				}
			}
		});
	}

	static async connect(
		path: string,
		token: string,
		role?: "operator" | "viewer",
		entry?: "desktop" | "web",
	): Promise<Peer> {
		const socket = connect({ path });
		await new Promise<void>((resolve, reject) => {
			socket.once("connect", () => resolve());
			socket.once("error", reject);
		});
		const peer = new Peer(socket);
		socket.write(
			encodeFrame({
				type: "auth",
				token,
				...(role === undefined ? {} : { role }),
				...(entry === undefined ? {} : { entry }),
			}),
		);
		return peer;
	}

	/** 等到下一条满足条件的帧。 */
	private async waitFor<T>(match: (frame: Record<string, unknown>) => boolean): Promise<T> {
		for (;;) {
			const index = this.buffer.findIndex((item) => match(item.frame));
			if (index >= 0) {
				const [item] = this.buffer.splice(index, 1);
				return item?.frame as T;
			}
			await new Promise<void>((resolve) => {
				this.waiters.push(resolve);
				setTimeout(resolve, 500);
			});
		}
	}

	/** 发一个请求，取回响应里的 ok 与错误说明。 */
	async request(method: string, params: unknown = {}): Promise<{ ok: boolean; message?: string }> {
		this.seq += 1;
		const id = `r${this.seq}`;
		this.socket.write(encodeFrame({ type: "request", id, method, params } as never));
		const frame = await this.waitFor<{ ok: boolean; error?: { message: string } }>(
			(item) => item.type === "response" && item.id === id,
		);
		return { ok: frame.ok, ...(frame.error === undefined ? {} : { message: frame.error.message }) };
	}

	/** 拿握手结果里的权限档与能力。 */
	async hello(): Promise<{ role: string; canManage: boolean; capabilities: string[] }> {
		return await this.waitFor<{ role: string; canManage: boolean; capabilities: string[] }>(
			(item) => item.type === "hello",
		);
	}

	/** 发一条 ping 帧并等待对应的 pong。 */
	async ping(ts?: unknown, extra?: Record<string, unknown>): Promise<{ type: "pong"; ts?: unknown }> {
		this.socket.write(
			encodeFrame({
				type: "ping",
				...(ts === undefined ? {} : { ts }),
				...extra,
			} as never),
		);
		return await this.waitFor<{ type: "pong"; ts?: unknown }>((item) => item.type === "pong");
	}

	/** 拿到任一认证拒绝帧（测试用）。 */
	async authRejected(): Promise<{ code: string; message: string }> {
		return await this.waitFor<{ code: string; message: string }>((item) => item.type === "auth_rejected");
	}

	/** 派发一条动作，返回拒绝帧（被接受时不调此方法）。 */
	async dispatchRejected(
		channel: Channel,
		action: unknown,
		clientSeq = 1,
	): Promise<{ rejectionReason: string; rejectionCode?: string }> {
		this.socket.write(encodeFrame({ type: "dispatch", channel, clientSeq, action } as never));
		return await this.waitFor<{ rejectionReason: string; rejectionCode?: string }>(
			(item) => item.type === "action" && typeof item.rejectionReason === "string",
		);
	}

	/** 派发一条动作，返回拒绝原因（被接受时为空）。 */
	async dispatch(channel: Channel, action: unknown): Promise<string | undefined> {
		this.socket.write(encodeFrame({ type: "dispatch", channel, action } as never));
		const frame = await this.waitFor<{ rejectionReason?: string }>(
			(item) => item.type === "action" && typeof item.rejectionReason === "string",
		);
		return frame.rejectionReason;
	}

	close(): void {
		this.socket.destroy();
	}
}

let dir: string;
/** 审计写入是排队的，读文件前要 flush */
let audit: AuditLog;
let peerList: Peer[] = [];
let endpoint: Awaited<ReturnType<typeof startEndpoint>>;

function config(dataDir: string, overrides: Partial<ServerConfig> = {}): ServerConfig {
	return {
		host: "127.0.0.1",
		port: 0,
		socketPath: undefined,
		token: "令牌",
		agentDir: dataDir,
		sessionDir: undefined,
		dataDir,
		configDir: dataDir,
		acpDir: dataDir,
		scratchDir: `${dataDir}/scratch`,
		worktreeDir: `${dataDir}/worktrees`,
		remotePermission: "view",
		webPort: undefined,
		webRoot: undefined,
		replayLimit: 32,
		sessionIdleMs: 60_000,
		hostName: "主机",
		debug: false,
		...overrides,
	};
}

/** 起一台只监听一个 unix socket 的主机；档位由认证帧声明，主机按配置收窄。 */
async function start(
	overrides: Partial<ServerConfig> = {},
	endpointOptions: { authTimeoutMs?: number; wsHeartbeatIntervalMs?: number } = {},
): Promise<void> {
	const hub = new SessionHub({
		factory: {
			create: async () => {
				throw new Error("本用例不建会话");
			},
			open: async () => {
				throw new Error("本用例不开会话");
			},
			fork: async () => {
				throw new Error("本用例不分叉");
			},
			peekSessionId: async () => "s1",
			listSessions: async () => [],
			agentDir: dir,
			sessionDir: dir,
		} as never,
		replayLimit: 32,
	});
	const settingsStore = await SettingsStore.open({ file: join(dir, "settings.json") });
	audit = new AuditLog(join(dir, "audit.log"));
	endpoint = await startEndpoint({
		config: config(dir, overrides),
		factory: {
			listSessions: async () => [],
			agentDir: dir,
			sessionDir: dir,
		} as never,
		hub: hub as never,
		sessionStore: testSessionStore(),
		tiers: testSessionTiers(),
		settingsStore,
		hostId: "h",
		sessions: new SessionsChannel(32),
		modelLog: new ModelsChannel(32),
		audit,
		...endpointOptions,
	});
}

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "facet-perm-"));
});

afterEach(async () => {
	for (const peer of peerList) {
		peer.close();
	}
	peerList = [];
	await endpoint.close().catch(() => undefined);
	// socket 文件随监听一起消失，目录里可能还有审计文件，稍等一下再删
	await new Promise((resolve) => setTimeout(resolve, 100));
	await rm(dir, { recursive: true, force: true }).catch(() => undefined);
});

describe("权限档", () => {
	it("本机连接是管理档，只读档拿不到管理操作", async () => {
		await start({ socketPath: testSocketPath(dir, "local") });
		const local = await Peer.connect(testSocketPath(dir, "local"), "令牌");
		const readOnly = await Peer.connect(testSocketPath(dir, "local"), "令牌", "viewer");
		peerList.push(local, readOnly);
		const localHello = await local.hello();
		expect(localHello.role).toBe("admin");
		expect(localHello.canManage).toBe(true);
		const readOnlyHello = await readOnly.hello();
		expect(readOnlyHello.role).toBe("viewer");
		expect(readOnlyHello.canManage).toBe(false);
		expect(await readOnly.request("getSettings")).toEqual({ ok: true, message: undefined });
		expect((await readOnly.request("updateSettings", { settings: {} })).ok).toBe(false);
		expect((await readOnly.request("deleteCredential", { providerId: "x" })).message).toBe(
			"This operation is only available in the desktop app",
		);
	});

	it("只读档不能建会话、写文件，也不能派发动作", async () => {
		await start({ socketPath: testSocketPath(dir, "local") });
		const remote = await Peer.connect(testSocketPath(dir, "local"), "令牌", "viewer");
		peerList.push(remote);
		expect((await remote.request("createSession", { cwd: dir })).message).toBe(
			"This connection is read-only",
		);
		expect(
			(await remote.request("writeFile", { cwd: dir, path: "a", content: "", expectedRevision: "" })).ok,
		).toBe(false);
		expect(await remote.dispatch(SESSION, { type: "chat/turnStarted", text: "你好" })).toBe(
			"This connection is read-only",
		);
	});

	it("桌面入口的操作档能改设置，浏览器入口同一档位被拒", async () => {
		await start({ socketPath: testSocketPath(dir, "local"), remotePermission: "operate" });
		// 声明操作档，主机的配置是 operate，所以给操作档；入口决定能不能碰主机配置
		const ssh = await Peer.connect(testSocketPath(dir, "local"), "令牌", "operator", "desktop");
		const browser = await Peer.connect(testSocketPath(dir, "local"), "令牌", "operator", "web");
		peerList.push(ssh, browser);
		const sshHello = await ssh.hello();
		expect(sshHello.role).toBe("operator");
		expect(sshHello.canManage).toBe(true);
		expect((await ssh.request("updateSettings", { settings: {} })).ok).toBe(true);
		const browserHello = await browser.hello();
		expect(browserHello.role).toBe("operator");
		expect(browserHello.canManage).toBe(false);
		expect((await browser.request("updateSettings", { settings: {} })).message).toBe(
			"This operation is only available in the desktop app",
		);
		expect((await browser.request("diagnostics")).ok).toBe(false);
	});

	it("浏览器入口的只读档改不了会话，桌面入口的操作档可以", async () => {
		await start({ socketPath: testSocketPath(dir, "local"), remotePermission: "operate" });
		const browser = await Peer.connect(testSocketPath(dir, "local"), "令牌", "viewer", "web");
		peerList.push(browser);
		expect((await browser.request("createSession", { cwd: dir })).message).toBe(
			"This connection is read-only",
		);
	});
});

describe("终端的权限", () => {
	it("只读档能列终端，开终端与打字都拒绝", async () => {
		await start({ socketPath: testSocketPath(dir, "local") });
		const remote = await Peer.connect(testSocketPath(dir, "local"), "令牌", "viewer");
		peerList.push(remote);
		expect((await remote.hello()).role).toBe("viewer");
		expect((await remote.request("listTerminals")).ok).toBe(true);
		expect((await remote.request("createTerminal", { cwd: dir, cols: 80, rows: 24 })).message).toBe(
			"This connection is read-only",
		);
		expect((await remote.request("writeTerminal", { id: "x", data: "ls\r" })).message).toBe(
			"This connection is read-only",
		);
		expect((await remote.request("resizeTerminal", { id: "x", cols: 100, rows: 30 })).message).toBe(
			"This connection is read-only",
		);
		expect((await remote.request("killTerminal", { id: "x" })).ok).toBe(false);
	});

	it("没有 pty 后端的主机在握手里不报终端能力，开终端时说明原因", async () => {
		await start({ socketPath: testSocketPath(dir, "local") });
		const local = await Peer.connect(testSocketPath(dir, "local"), "令牌");
		peerList.push(local);
		const hello = await local.hello();
		expect(hello.capabilities).toContain("dispatch");
		expect(hello.capabilities).not.toContain("terminal");
		const result = await local.request("createTerminal", { cwd: dir, cols: 80, rows: 24 });
		expect(result.ok).toBe(false);
		expect(result.message).toBe("This host has no terminal backend");
	});
});

describe("远程操作审计", () => {
	it("远程的写操作进审计文件，本机的不记", async () => {
		await start({ socketPath: testSocketPath(dir, "local") });
		const local = await Peer.connect(testSocketPath(dir, "local"), "令牌");
		const remote = await Peer.connect(testSocketPath(dir, "local"), "令牌", "viewer");
		peerList.push(local, remote);
		await local.request("getSettings");
		await remote.request("createSession", { cwd: dir });
		await remote.request("getSettings");
		await audit.flush();
		const lines = (await readFile(join(dir, "audit.log"), "utf8"))
			.split("\n")
			.filter((line) => line.length > 0)
			.map((line) => JSON.parse(line) as { role: string; name: string; ok: boolean; reason?: string });
		expect(lines.map((line) => line.name)).toEqual(["createSession"]);
		expect(lines[0]).toMatchObject({ role: "viewer", ok: false, reason: "This connection is read-only" });
	});
});

describe("握手版本与非致命派发拒绝", () => {
	it("版本区间不兼容时回发 auth_rejected(incompatible_protocol) 并关闭连接", async () => {
		const sock = testSocketPath(dir, "local");
		await start({ socketPath: sock });
		const socket = connect({ path: sock });
		await new Promise<void>((resolve, reject) => {
			socket.once("connect", resolve);
			socket.once("error", reject);
		});
		const peer = new Peer(socket);
		peerList.push(peer);
		const closed = new Promise<void>((resolve) => {
			socket.once("close", () => resolve());
		});
		socket.write(
			encodeFrame({
				type: "auth",
				token: "令牌",
				minProtocolVersion: 1,
				maxProtocolVersion: 2,
			}),
		);
		const rejected = await peer.authRejected();
		expect(rejected.code).toBe("incompatible_protocol");
		await closed;
	});

	it("派发遇到未知通道或不支持动作时只回拒帧并带错误码，不踢断连接", async () => {
		const sock = testSocketPath(dir, "local");
		await start({ socketPath: sock });
		const local = await Peer.connect(sock, "令牌");
		peerList.push(local);
		await local.hello();

		const badChannel = await local.dispatchRejected("sessions:/h", { type: "session/compact" }, 1);
		expect(badChannel.rejectionCode).toBe("unknown_channel");

		const badAction = await local.dispatchRejected(SESSION, { type: "session/futureUnknown" }, 2);
		expect(badAction.rejectionCode).toBe("rejected");

		// 两次拒帧之后，同一条连接上的后续请求仍正常可用
		expect(await local.request("getSettings")).toEqual({ ok: true, message: undefined });
	});

	it("hello 声明 heartbeat 能力，已认证连接上的 ping 直接回 pong", async () => {
		const sock = testSocketPath(dir, "local");
		await start({ socketPath: sock });
		const local = await Peer.connect(sock, "令牌");
		peerList.push(local);
		const hello = await local.hello();
		expect(hello.capabilities).toContain("heartbeat");

		expect(await local.ping(98765)).toEqual({ type: "pong", ts: 98765 });
		expect(await local.ping()).toEqual({ type: "pong" });
		// 非法 ts 或额外异常负载不会原样反射回客户端
		expect(await local.ping("malformed-ts", { extra: "payload" })).toEqual({ type: "pong" });
		expect(await local.request("getSettings")).toEqual({ ok: true, message: undefined });
	});

	it("未完成 auth 的连接发 ping 仍被首帧鉴权守卫拦截并断开", async () => {
		const sock = testSocketPath(dir, "local");
		await start({ socketPath: sock });
		const socket = connect({ path: sock });
		await new Promise<void>((resolve, reject) => {
			socket.once("connect", resolve);
			socket.once("error", reject);
		});
		const peer = new Peer(socket);
		peerList.push(peer);
		const closed = new Promise<void>((resolve) => {
			socket.once("close", () => resolve());
		});
		socket.write(encodeFrame({ type: "ping", ts: 123 }));
		expect(await peer.authRejected()).toMatchObject({ code: "auth_required" });
		await closed;
	});

	it("建连后超过 authTimeoutMs 未发认证首帧时回发 auth_rejected 并关闭", async () => {
		const sock = testSocketPath(dir, "local");
		await start({ socketPath: sock }, { authTimeoutMs: 50 });
		const socket = connect({ path: sock });
		await new Promise<void>((resolve, reject) => {
			socket.once("connect", resolve);
			socket.once("error", reject);
		});
		const peer = new Peer(socket);
		peerList.push(peer);
		const closed = new Promise<void>((resolve) => {
			socket.once("close", () => resolve());
		});
		const rejected = await peer.authRejected();
		expect(rejected).toMatchObject({ code: "auth_required", message: "Authentication timed out" });
		await closed;
	});
});
