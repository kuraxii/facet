import { createServer, type Server } from "node:http";
import { PROTOCOL_VERSION } from "@facet/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WebSocketServer, WebSocket as WsSocket } from "ws";
import { StreamTransport } from "./stream.ts";
import { WsTransport } from "./ws.ts";

interface Harness {
	url: string;
	server: Server;
	wss: WebSocketServer;
	received: string[];
	/** 服务端主动推一条动作帧 */
	push(frame: unknown): void;
}

let harness: Harness | undefined;
let transport: WsTransport | undefined;
let nextHelloOverride: ((socket: WsSocket) => void) | undefined;

async function startHarness(): Promise<Harness> {
	const received: string[] = [];
	const server = createServer();
	const wss = new WebSocketServer({ server, path: "/endpoint" });
	wss.on("connection", (socket) => {
		if (nextHelloOverride !== undefined) {
			const override = nextHelloOverride;
			nextHelloOverride = undefined;
			override(socket);
		} else {
			socket.send(
				JSON.stringify({
					type: "hello",
					protocolVersion: PROTOCOL_VERSION,
					hostId: "host-1",
					hostName: "测试主机",
					clientId: "client-1",
					role: "admin",
					canManage: true,
					agentDir: "/tmp/agent",
					capabilities: ["dispatch", "approval"],
				}),
			);
		}
		socket.on("message", (raw) => {
			received.push(raw.toString());
			const frame = JSON.parse(raw.toString()) as { type: string; id: string; method: string };
			if (frame.type !== "request") {
				return;
			}
			if (frame.method === "listSessions") {
				socket.send(JSON.stringify({ type: "response", id: frame.id, ok: true, data: { sessions: [] } }));
				return;
			}
			socket.send(
				JSON.stringify({
					type: "response",
					id: frame.id,
					ok: false,
					error: { code: "unknown_method", message: "no such method" },
				}),
			);
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	const port = typeof address === "object" && address !== null ? address.port : 0;
	return {
		url: `ws://127.0.0.1:${port}/endpoint`,
		server,
		wss,
		received,
		push: (frame) => {
			for (const client of wss.clients) {
				client.send(JSON.stringify(frame));
			}
		},
	};
}

beforeEach(async () => {
	harness = await startHarness();
});

afterEach(async () => {
	transport?.close();
	transport = undefined;
	const current = harness;
	harness = undefined;
	if (current) {
		for (const client of current.wss.clients) {
			client.terminate();
		}
		await new Promise<void>((resolve) => current.wss.close(() => resolve()));
		await new Promise<void>((resolve) => current.server.close(() => resolve()));
	}
});

function open(): WsTransport {
	const created = new WsTransport({
		url: harness?.url ?? "",
		createSocket: (url) => new WsSocket(url) as never,
	});
	transport = created;
	return created;
}

describe("WsTransport", () => {
	it("握手后进入就绪状态并带回主机信息", async () => {
		const connection = open();
		const states: string[] = [];
		connection.onStateChange((state) => states.push(state));
		const handshake = await connection.connect();
		expect(handshake).toEqual({
			protocolVersion: PROTOCOL_VERSION,
			hostId: "host-1",
			hostName: "测试主机",
			clientId: "client-1",
			role: "admin",
			canManage: true,
			agentDir: "/tmp/agent",
			capabilities: ["dispatch", "approval"],
		});
		expect(connection.state).toBe("ready");
		expect(states).toEqual(["connecting", "ready"]);
	});

	it("请求按 id 对应响应", async () => {
		const connection = open();
		await connection.connect();
		const result = await connection.request("listSessions", {});
		expect(result).toEqual({ sessions: [] });
	});

	it("失败响应转成带错误分类的异常", async () => {
		const connection = open();
		await connection.connect();
		await expect(connection.request("providers", {})).rejects.toMatchObject({
			name: "TransportError",
			code: "unknown_method",
			message: "no such method",
		});
	});

	it("派发动作不等待响应并递增端内序号", async () => {
		const connection = open();
		await connection.connect();
		const first = connection.dispatch("chat:/s1", { type: "chat/turnCancelled" });
		const second = connection.dispatch("chat:/s1", { type: "chat/turnCancelled" });
		expect([first, second]).toEqual([1, 2]);
		await new Promise((resolve) => setTimeout(resolve, 50));
		const frames =
			harness?.received.map(
				(raw) =>
					JSON.parse(raw) as {
						type: string;
						clientSeq: number;
						minProtocolVersion?: number;
						maxProtocolVersion?: number;
					},
			) ?? [];
		// 首帧是令牌与版本区间，之后才是派发的动作
		expect(frames.map((frame) => frame.type)).toEqual(["auth", "dispatch", "dispatch"]);
		expect(frames[0]?.minProtocolVersion).toBe(PROTOCOL_VERSION);
		expect(frames[0]?.maxProtocolVersion).toBe(PROTOCOL_VERSION);
		expect(frames.slice(1).map((frame) => frame.clientSeq)).toEqual([1, 2]);
	});

	it("收到动作帧时通知订阅者", async () => {
		const connection = open();
		await connection.connect();
		const seen: number[] = [];
		const stop = connection.onAction((frame) => seen.push(frame.serverSeq));
		harness?.push({
			type: "action",
			channel: "chat:/s1",
			serverSeq: 7,
			origin: undefined,
			action: { type: "chat/turnCancelled" },
		});
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(seen).toEqual([7]);
		stop();
	});

	it("收到 dispatch_ack 帧时通知订阅者", async () => {
		const connection = open();
		await connection.connect();
		const acks: unknown[] = [];
		const stop = connection.onDispatchAck((frame) => acks.push(frame));
		harness?.push({
			type: "dispatch_ack",
			channel: "chat:/s1",
			actionType: "chat/turnStarted",
			origin: { clientId: "client-1", clientSeq: 3 },
			handled: true,
		});
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(acks).toEqual([
			{
				type: "dispatch_ack",
				channel: "chat:/s1",
				actionType: "chat/turnStarted",
				origin: { clientId: "client-1", clientSeq: 3 },
				handled: true,
			},
		]);
		stop();
	});

	it("hello 协议版本不在支持区间时以 incompatible_protocol 拒绝握手", async () => {
		nextHelloOverride = (socket) => {
			socket.send(
				JSON.stringify({
					type: "hello",
					protocolVersion: 99,
					hostId: "host-1",
					hostName: "测试主机",
					clientId: "client-1",
					role: "admin",
					canManage: true,
					agentDir: "/tmp/agent",
					capabilities: ["dispatch"],
				}),
			);
		};
		const connection = open();
		await expect(connection.connect()).rejects.toMatchObject({
			name: "TransportError",
			code: "incompatible_protocol",
		});
		expect(connection.state).toBe("closed");
	});

	it("收到 auth_rejected(incompatible_protocol) 时保留错误码拒绝握手", async () => {
		nextHelloOverride = (socket) => {
			socket.send(
				JSON.stringify({
					type: "auth_rejected",
					code: "incompatible_protocol",
					message: "Host does not support protocol version 3",
				}),
			);
			socket.close(4002, "Incompatible protocol version");
		};
		const connection = open();
		await expect(connection.connect()).rejects.toMatchObject({
			name: "TransportError",
			code: "incompatible_protocol",
		});
	});

	it("StreamTransport 收到 auth_rejected 或 incompatible_protocol 关闭原因时透传错误码", async () => {
		let closeListener: ((reason: string) => void) | undefined;
		const stream = new StreamTransport({
			createStream: async () => ({
				write: () => {},
				onData: () => () => {},
				onClose: (listener) => {
					closeListener = listener;
					return () => {
						closeListener = undefined;
					};
				},
				close: () => {},
			}),
		});
		const pending = stream.connect();
		await Promise.resolve();
		closeListener?.("incompatible_protocol: version mismatch");
		await expect(pending).rejects.toMatchObject({
			name: "TransportError",
			code: "incompatible_protocol",
			message: "version mismatch",
		});
	});

	it("连接关闭后请求被拒绝且状态变为关闭", async () => {
		const connection = open();
		await connection.connect();
		connection.close();
		expect(connection.state).toBe("closed");
		await expect(connection.request("listSessions", {})).rejects.toThrow("Connection is not ready");
		expect(() => connection.dispatch("chat:/s1", { type: "chat/turnCancelled" })).toThrow(
			"Connection is not ready",
		);
	});
});
