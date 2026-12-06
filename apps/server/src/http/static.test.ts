/**
 * Web 接入的测试。
 *
 * 页面服务：找不到文件时回首页、越界路径拒绝、没配目录时说明；连接：WebSocket 上跑同一套
 * 帧，令牌不对断开，令牌正确按远程档位握手，只读档不能建会话。
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeFrame } from "@facet/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { AuditLog } from "../audit.ts";
import type { ServerConfig } from "../config.ts";
import { startEndpoint } from "../endpoint.ts";
import { ModelsChannel } from "../models-channel.ts";
import { SessionHub } from "../session-hub.ts";
import { testSessionStore, testSessionTiers } from "../session-store.test-support.ts";
import { SessionsChannel } from "../sessions-channel.ts";
import { SettingsStore } from "../settings-store.ts";
import { testSocketPath } from "../socket.test-support.ts";
import { serveWebRequest } from "./static.ts";

let dir: string;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "facet-web-"));
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true }).catch(() => undefined);
});

/** 一个最小的假响应对象，够断言状态码与内容。 */
function fakeResponse() {
	const state: { status?: number; headers?: Record<string, string>; body?: string | Buffer } = {};
	return {
		state,
		writeHead(status: number, headers?: Record<string, string>) {
			state.status = status;
			state.headers = headers;
		},
		end(body?: string | Buffer) {
			state.body = body;
		},
	};
}

describe("页面服务", () => {
	it("给出目录时发首页，未知路径退回首页", async () => {
		const root = join(dir, "web");
		await mkdir(root, { recursive: true });
		await writeFile(join(root, "index.html"), "<html>首页</html>");
		const first = fakeResponse();
		await serveWebRequest(root, { url: "/" } as never, first as never);
		expect(first.state.status).toBe(200);
		expect(String(first.state.body)).toBe("<html>首页</html>");
		expect(first.state.headers?.["content-type"]).toContain("text/html");

		const fallback = fakeResponse();
		await serveWebRequest(root, { url: "/some/route" } as never, fallback as never);
		expect(String(fallback.state.body)).toBe("<html>首页</html>");
	});

	it("静态资源按扩展名给类型", async () => {
		const root = join(dir, "web");
		await mkdir(join(root, "assets"), { recursive: true });
		await writeFile(join(root, "assets", "app.js"), "console.log(1)");
		const response = fakeResponse();
		await serveWebRequest(root, { url: "/assets/app.js" } as never, response as never);
		expect(response.state.headers?.["content-type"]).toContain("text/javascript");
	});

	it("指到目录之外的一律拒绝", async () => {
		const root = join(dir, "web");
		await mkdir(root, { recursive: true });
		const response = fakeResponse();
		await serveWebRequest(root, { url: "/../../etc/passwd" } as never, response as never);
		expect(response.state.status).toBe(403);
	});

	it("没有配置目录时说明原因", async () => {
		const response = fakeResponse();
		await serveWebRequest(undefined, { url: "/" } as never, response as never);
		expect(response.state.status).toBe(503);
	});
});

describe("WebSocket 接入", () => {
	let endpoint: Awaited<ReturnType<typeof startEndpoint>>;

	function config(dataDir: string, webPort: number, webRoot: string): ServerConfig {
		return {
			host: "127.0.0.1",
			port: 0,
			socketPath: testSocketPath(dataDir),
			token: "令牌",
			agentDir: dataDir,
			sessionDir: undefined,
			dataDir,
			configDir: dataDir,
			acpDir: dataDir,
			scratchDir: join(dataDir, "scratch"),
			worktreeDir: join(dataDir, "worktrees"),
			remotePermission: "view",
			webPort,
			webRoot,
			replayLimit: 32,
			sessionIdleMs: 60_000,
			hostName: "主机",
			debug: false,
		};
	}

	beforeEach(async () => {
		const root = join(dir, "web");
		await mkdir(root, { recursive: true });
		await writeFile(join(root, "index.html"), "<html>首页</html>");
		const hub = new SessionHub({
			factory: {
				create: async () => {
					throw new Error("只读档不该建会话");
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
		endpoint = await startEndpoint({
			config: config(dir, 0, join(dir, "web")),
			factory: { listSessions: async () => [], agentDir: dir, sessionDir: dir } as never,
			hub: hub as never,
			sessionStore: testSessionStore(),
			tiers: testSessionTiers(),
			settingsStore: await SettingsStore.open({ file: join(dir, "settings.json") }),
			hostId: "h",
			sessions: new SessionsChannel(32),
			modelLog: new ModelsChannel(32),
			audit: new AuditLog(join(dir, "audit.log")),
		});
	});

	const opened: WebSocket[] = [];

	afterEach(async () => {
		for (const ws of opened.splice(0)) {
			ws.terminate();
		}
		await endpoint.close().catch(() => undefined);
	});

	/** 连上之后等一帧。 */
	async function connect(token: string): Promise<{ ws: WebSocket; frames: Record<string, unknown>[] }> {
		const port = endpoint.webPort as number;
		const ws = new WebSocket(`ws://127.0.0.1:${port}/endpoint`);
		opened.push(ws);
		const frames: Record<string, unknown>[] = [];
		ws.on("message", (raw) => {
			for (const line of raw.toString().split("\n")) {
				if (line.trim().length > 0) {
					frames.push(JSON.parse(line) as Record<string, unknown>);
				}
			}
		});
		await new Promise<void>((resolve, reject) => {
			ws.once("open", () => resolve());
			ws.once("error", reject);
		});
		ws.send(encodeFrame({ type: "auth", token }));
		await new Promise((resolve) => setTimeout(resolve, 200));
		return { ws, frames };
	}

	it("令牌不对时回发 auth_rejected 并断开", async () => {
		const { ws, frames } = await connect("错的");
		expect(frames).toEqual([{ type: "auth_rejected", code: "token_mismatch", message: "Token mismatch" }]);
		expect(ws.readyState === WebSocket.OPEN).toBe(false);
	});

	it("WebSocket 版本区间不兼容时回发 auth_rejected 并以 4002 断开", async () => {
		const port = endpoint.webPort as number;
		const ws = new WebSocket(`ws://127.0.0.1:${port}/endpoint`);
		opened.push(ws);
		const frames: Record<string, unknown>[] = [];
		ws.on("message", (raw) => {
			for (const line of raw.toString().split("\n")) {
				if (line.trim().length > 0) {
					frames.push(JSON.parse(line) as Record<string, unknown>);
				}
			}
		});
		const closed = new Promise<{ code: number; reason: string }>((resolve) => {
			ws.once("close", (code, reason) => resolve({ code, reason: reason.toString() }));
		});
		await new Promise<void>((resolve, reject) => {
			ws.once("open", () => resolve());
			ws.once("error", reject);
		});
		ws.send(encodeFrame({ type: "auth", token: "令牌", minProtocolVersion: 1, maxProtocolVersion: 2 }));
		const event = await closed;
		expect(event.code).toBe(4002);
		expect(frames).toMatchObject([{ type: "auth_rejected", code: "incompatible_protocol" }]);
	});

	it("令牌正确时按远程档位握手，只读档不能建会话", async () => {
		const { ws, frames } = await connect("令牌");
		const hello = frames.find((frame) => frame.type === "hello");
		expect(hello?.role).toBe("viewer");
		ws.send(
			encodeFrame({ type: "request", id: "r1", method: "createSession", params: { cwd: dir } } as never),
		);
		await new Promise((resolve) => setTimeout(resolve, 200));
		const response = frames.find((frame) => frame.type === "response");
		expect(response).toMatchObject({ ok: false, error: { message: "This connection is read-only" } });
		ws.close();
	});

	it("建连后长期不发 auth 首帧时按 authTimeoutMs 拒绝并关闭", async () => {
		await endpoint.close();
		endpoint = await startEndpoint({
			config: config(dir, 0, join(dir, "web")),
			factory: { listSessions: async () => [], agentDir: dir, sessionDir: dir } as never,
			hub: new SessionHub({
				factory: { listSessions: async () => [], agentDir: dir, sessionDir: dir } as never,
				replayLimit: 32,
			}) as never,
			sessionStore: testSessionStore(),
			tiers: testSessionTiers(),
			settingsStore: await SettingsStore.open({ file: join(dir, "settings-timeout.json") }),
			hostId: "h",
			sessions: new SessionsChannel(32),
			modelLog: new ModelsChannel(32),
			audit: new AuditLog(join(dir, "audit-timeout.log")),
			authTimeoutMs: 50,
			wsHeartbeatIntervalMs: 0,
		});
		const ws = new WebSocket(`ws://127.0.0.1:${endpoint.webPort as number}/endpoint`);
		opened.push(ws);
		const frames: Record<string, unknown>[] = [];
		ws.on("message", (raw) => {
			for (const line of raw.toString().split("\n")) {
				if (line.trim().length > 0) frames.push(JSON.parse(line) as Record<string, unknown>);
			}
		});
		const closed = new Promise<number>((resolve) => {
			ws.once("close", (code) => resolve(code));
		});
		const code = await closed;
		expect(code).toBe(1008);
		expect(frames).toEqual([
			{ type: "auth_rejected", code: "auth_required", message: "Authentication timed out" },
		]);
	});

	it("WebSocket 原生 ping 定时探测，未回 pong 时清理僵尸连接且 close 时停掉定时器", async () => {
		await endpoint.close();
		endpoint = await startEndpoint({
			config: config(dir, 0, join(dir, "web")),
			factory: { listSessions: async () => [], agentDir: dir, sessionDir: dir } as never,
			hub: new SessionHub({
				factory: { listSessions: async () => [], agentDir: dir, sessionDir: dir } as never,
				replayLimit: 32,
			}) as never,
			sessionStore: testSessionStore(),
			tiers: testSessionTiers(),
			settingsStore: await SettingsStore.open({ file: join(dir, "settings-ws-hb.json") }),
			hostId: "h",
			sessions: new SessionsChannel(32),
			modelLog: new ModelsChannel(32),
			audit: new AuditLog(join(dir, "audit-ws-hb.log")),
			authTimeoutMs: 0,
			wsHeartbeatIntervalMs: 40,
		});
		const ws = new WebSocket(`ws://127.0.0.1:${endpoint.webPort as number}/endpoint`);
		opened.push(ws);
		let pings = 0;
		const sawPing = new Promise<void>((resolve) => {
			ws.on("ping", () => {
				pings += 1;
				resolve();
			});
		});
		await new Promise<void>((resolve, reject) => {
			ws.once("open", () => resolve());
			ws.once("error", reject);
		});
		ws.send(encodeFrame({ type: "auth", token: "令牌" }));
		await sawPing;
		expect(pings).toBeGreaterThanOrEqual(1);

		// 抑制客户端自动回 pong，下两轮检测应终结该僵尸连接
		const closed = new Promise<number>((resolve) => {
			ws.once("close", (code) => resolve(code));
		});
		(ws as unknown as { pong: () => void }).pong = () => {};
		expect(await closed).toBe(1006);
		await endpoint.close();
	});
});
