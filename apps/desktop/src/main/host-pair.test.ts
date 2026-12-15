import { createServer, type Server } from "node:net";
import { FrameDecoder } from "@facet/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { pairTcpHost, parseTcpEndpoint } from "./host-pair.ts";

let server: Server | undefined;

afterEach(async () => {
	const active = server;
	server = undefined;
	if (active !== undefined) {
		await new Promise<void>((resolve) => active.close(() => resolve()));
	}
});

async function startMockPairServer(
	handler: (frame: Record<string, unknown>) => Record<string, unknown>,
): Promise<number> {
	server = createServer((socket) => {
		const decoder = new FrameDecoder();
		socket.setEncoding("utf8");
		socket.on("data", (chunk: string) => {
			for (const line of decoder.push(chunk)) {
				const frame = JSON.parse(line) as Record<string, unknown>;
				const reply = handler(frame);
				socket.write(`${JSON.stringify(reply)}\n`);
				socket.end();
			}
		});
	});
	await new Promise<void>((resolve, reject) => {
		server?.once("error", reject);
		server?.listen(0, "127.0.0.1", () => resolve());
	});
	const address = server.address();
	return typeof address === "object" && address !== null ? address.port : 0;
}

describe("parseTcpEndpoint", () => {
	it("parses IPv4, hostname, and bracketed IPv6 endpoints", () => {
		expect(parseTcpEndpoint("192.168.1.5:6767")).toEqual({
			host: "192.168.1.5",
			port: 6767,
			endpoint: "192.168.1.5:6767",
		});
		expect(parseTcpEndpoint(" [::1]:6767 ")).toEqual({
			host: "::1",
			port: 6767,
			endpoint: "[::1]:6767",
		});
		expect(parseTcpEndpoint("192.168.1.5:0")).toBeUndefined();
		expect(parseTcpEndpoint("192.168.1.5:70000")).toBeUndefined();
		expect(parseTcpEndpoint("ssh://root@host")).toBeUndefined();
	});
});

describe("pairTcpHost", () => {
	it("exchanges pairing code for device token and host name", async () => {
		const port = await startMockPairServer((frame) => {
			expect(frame).toEqual({ type: "pair", code: "abc-123", deviceName: "My Mac" });
			return {
				type: "pair_result",
				ok: true,
				deviceId: "dev-1",
				deviceToken: "token-xyz",
				hostName: "Linux Desk",
			};
		});

		const result = await pairTcpHost({
			host: "127.0.0.1",
			port,
			code: "abc-123",
			deviceName: "My Mac",
		});
		expect(result).toEqual({
			ok: true,
			deviceId: "dev-1",
			deviceToken: "token-xyz",
			hostName: "Linux Desk",
		});
	});

	it("returns failure message when server rejects pairing", async () => {
		const port = await startMockPairServer(() => ({
			type: "pair_result",
			ok: false,
			message: "Invalid or expired pairing code",
		}));

		const result = await pairTcpHost({
			host: "127.0.0.1",
			port,
			code: "expired",
			deviceName: "My Mac",
		});
		expect(result).toEqual({
			ok: false,
			message: "Invalid or expired pairing code",
		});
	});
});
