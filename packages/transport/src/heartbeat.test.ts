/**
 * 客户端两阶段空闲心跳单测（基于假时钟）。
 */

import { PROTOCOL_VERSION } from "@facet/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StreamTransport } from "./stream.ts";
import type { ConnectionState, SocketLike, StreamLike } from "./types.ts";
import { WsTransport } from "./ws.ts";

class FakeSocket implements SocketLike {
	readyState = 1;
	readonly sent: Record<string, unknown>[] = [];
	onopen: (() => void) | null = null;
	onmessage: ((event: { data: unknown }) => void) | null = null;
	onclose: ((event: { code: number; reason?: string }) => void) | null = null;
	onerror: ((event: unknown) => void) | null = null;
	closedCalls = 0;

	send(data: string): void {
		this.sent.push(JSON.parse(data) as Record<string, unknown>);
	}

	close(): void {
		this.closedCalls += 1;
		this.readyState = 3;
	}

	push(frame: unknown): void {
		this.onmessage?.({ data: JSON.stringify(frame) });
	}
}

function makeHello(capabilities: string[]) {
	return {
		type: "hello",
		protocolVersion: PROTOCOL_VERSION,
		hostId: "host-1",
		hostName: "测试主机",
		clientId: "client-1",
		role: "admin",
		canManage: true,
		agentDir: "/tmp/agent",
		capabilities,
	};
}

describe("TransportCore 两阶段空闲心跳", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("主机未声明 heartbeat 能力时不发送 ping", async () => {
		const socket = new FakeSocket();
		const ws = new WsTransport({
			url: "ws://127.0.0.1:1/endpoint",
			createSocket: () => socket,
			heartbeatIntervalMs: 20_000,
			heartbeatTimeoutMs: 10_000,
		});
		const connecting = ws.connect();
		socket.onopen?.();
		socket.push(makeHello(["dispatch", "tools"]));
		await connecting;

		vi.advanceTimersByTime(120_000);
		expect(socket.sent.filter((item) => item.type === "ping")).toEqual([]);
		expect(ws.state).toBe("ready");
		ws.close();
	});

	it("入站仅更新时间并在到期时惰性重调度，收到 pong 回到第一阶段，看门狗超时则断开", async () => {
		const socket = new FakeSocket();
		const ws = new WsTransport({
			url: "ws://127.0.0.1:1/endpoint",
			createSocket: () => socket,
			heartbeatIntervalMs: 20_000,
			heartbeatTimeoutMs: 10_000,
		});
		const states: ConnectionState[] = [];
		ws.onStateChange((state) => states.push(state));

		const connecting = ws.connect();
		socket.onopen?.();
		socket.push(makeHello(["dispatch", "heartbeat"]));
		await connecting;

		// t=12s 收到业务帧：只记入站时间，不到 20s+12s=32s 不应发出 ping
		vi.advanceTimersByTime(12_000);
		socket.push({
			type: "action",
			channel: "chat:/s1",
			serverSeq: 1,
			origin: undefined,
			action: { type: "chat/turnCancelled" },
		});

		vi.advanceTimersByTime(8_000); // t=20s：首次调度触发，惰性延后 12s
		expect(socket.sent.filter((item) => item.type === "ping")).toEqual([]);

		vi.advanceTimersByTime(11_999); // t=31.999s
		expect(socket.sent.filter((item) => item.type === "ping")).toEqual([]);

		vi.advanceTimersByTime(1); // t=32s：确认空闲满 20s，进入第二阶段发 ping
		const firstPings = socket.sent.filter((item) => item.type === "ping");
		expect(firstPings).toHaveLength(1);
		const firstTs = firstPings[0]?.ts as number;
		expect(typeof firstTs).toBe("number");

		// t=35s 回 pong：撤销 10s 看门狗并重新起 20s 第一阶段等待
		vi.advanceTimersByTime(3_000);
		socket.push({ type: "pong", ts: firstTs });

		vi.advanceTimersByTime(19_999); // t=54.999s：仍未满下一轮 20s
		expect(socket.sent.filter((item) => item.type === "ping")).toHaveLength(1);

		vi.advanceTimersByTime(1); // t=55s：发出第二次 ping
		expect(socket.sent.filter((item) => item.type === "ping")).toHaveLength(2);

		// 10s 看门狗期间无任何合法入站帧，主动关闭连接以便上层执行退避重连
		vi.advanceTimersByTime(9_999);
		expect(ws.state).toBe("ready");
		vi.advanceTimersByTime(1);
		expect(ws.state).toBe("closed");
		expect(socket.closedCalls).toBe(1);
		expect(states).toContain("closed");
	});

	it("StreamTransport 看门狗超时时关闭底层流并拒绝在途请求", async () => {
		let onData: ((chunk: string) => void) | undefined;
		const sent: Record<string, unknown>[] = [];
		let closeCalls = 0;
		const streamObj: StreamLike = {
			write: (text) => {
				for (const line of text.split("\n")) {
					if (line.trim().length > 0) sent.push(JSON.parse(line) as Record<string, unknown>);
				}
			},
			onData: (listener) => {
				onData = listener;
				return () => {
					onData = undefined;
				};
			},
			onClose: () => () => {},
			close: () => {
				closeCalls += 1;
			},
		};
		const transport = new StreamTransport({
			createStream: async () => streamObj,
			heartbeatIntervalMs: 20_000,
			heartbeatTimeoutMs: 10_000,
		});
		const connecting = transport.connect();
		await Promise.resolve();
		onData?.(`${JSON.stringify(makeHello(["heartbeat"]))}\n`);
		await connecting;

		const inflight = transport.request("listSessions", {});
		vi.advanceTimersByTime(20_000);
		expect(sent.filter((item) => item.type === "ping")).toHaveLength(1);

		await expect(
			Promise.all([
				inflight.catch((err: unknown) => err),
				(async () => {
					vi.advanceTimersByTime(10_000);
				})(),
			]).then(([err]) => Promise.reject(err)),
		).rejects.toMatchObject({ message: "Heartbeat timed out" });
		expect(closeCalls).toBe(1);
		expect(transport.state).toBe("closed");
	});
});
