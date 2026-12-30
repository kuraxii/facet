/**
 * 会话级 MCP 状态观测：传输层旁听的状态机与监视器的配置同步。
 */
import { type JsonRpcMessage, McpAuthRequiredError, type McpTransport } from "@earendil-works/pi-mcp";
import { describe, expect, it } from "vitest";
import {
	McpSessionMonitor,
	type McpTransportObservation,
	observeMcpTransport,
} from "./mcp-session-status.ts";

class FakeTransport implements McpTransport {
	readonly sent: JsonRpcMessage[] = [];
	sendImpl: (message: JsonRpcMessage) => Promise<void> = async () => undefined;
	private readonly messageListeners = new Set<(message: JsonRpcMessage) => void>();
	private readonly errorListeners = new Set<(error: Error) => void>();
	private readonly closeListeners = new Set<() => void>();

	async start(): Promise<void> {}

	async send(message: JsonRpcMessage): Promise<void> {
		this.sent.push(message);
		await this.sendImpl(message);
	}

	async close(): Promise<void> {}

	onMessage(listener: (message: JsonRpcMessage) => void): () => void {
		this.messageListeners.add(listener);
		return () => this.messageListeners.delete(listener);
	}

	onError(listener: (error: Error) => void): () => void {
		this.errorListeners.add(listener);
		return () => this.errorListeners.delete(listener);
	}

	onClose(listener: () => void): () => void {
		this.closeListeners.add(listener);
		return () => this.closeListeners.delete(listener);
	}

	emitMessage(message: JsonRpcMessage): void {
		for (const listener of this.messageListeners) {
			listener(message);
		}
	}

	emitError(error: Error): void {
		for (const listener of this.errorListeners) {
			listener(error);
		}
	}

	emitClose(): void {
		for (const listener of this.closeListeners) {
			listener();
		}
	}
}

describe("MCP 传输层状态旁听", () => {
	it("初始化成功、工具列表与断开分别给出对应状态", async () => {
		const inner = new FakeTransport();
		const observations: McpTransportObservation[] = [];
		const transport = observeMcpTransport(inner, (obs) => observations.push(obs));
		await transport.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} } as JsonRpcMessage);
		inner.emitMessage({
			jsonrpc: "2.0",
			id: 1,
			result: { capabilities: { resources: {} } },
		} as JsonRpcMessage);
		await transport.send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} } as JsonRpcMessage);
		inner.emitMessage({
			jsonrpc: "2.0",
			id: 2,
			result: { tools: [{ name: "a" }, { name: "b" }] },
		} as JsonRpcMessage);
		inner.emitClose();

		expect(observations).toEqual([
			{ kind: "connected", hasResources: true },
			{ kind: "tools", count: 2 },
			{ kind: "disconnected" },
		]);
	});

	it("鉴权失败归入 needs_auth，关闭时不再报失败", async () => {
		const inner = new FakeTransport();
		inner.sendImpl = async () => {
			throw new McpAuthRequiredError(new Response(null, { status: 401 }));
		};
		const observations: McpTransportObservation[] = [];
		const transport = observeMcpTransport(inner, (obs) => observations.push(obs));
		await expect(
			transport.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} } as JsonRpcMessage),
		).rejects.toBeInstanceOf(McpAuthRequiredError);
		inner.emitClose();
		expect(observations).toEqual([{ kind: "needs_auth" }]);
	});

	it("连接阶段的普通错误归入 failed 并带上错误事实，重复关闭不覆盖", async () => {
		const inner = new FakeTransport();
		inner.emitError(new Error("spawn failed"));
		inner.sendImpl = async () => {
			throw new Error("boom");
		};
		const observations: McpTransportObservation[] = [];
		const transport = observeMcpTransport(inner, (obs) => observations.push(obs));
		await expect(
			transport.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} } as JsonRpcMessage),
		).rejects.toThrow("boom");
		inner.emitClose();
		expect(observations).toEqual([{ kind: "failed", error: "boom" }]);
	});

	it("客户端主动 close 时不误报 disconnected", async () => {
		const inner = new FakeTransport();
		const observations: McpTransportObservation[] = [];
		const transport = observeMcpTransport(inner, (obs) => observations.push(obs));
		await transport.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} } as JsonRpcMessage);
		inner.emitMessage({ jsonrpc: "2.0", id: 1, result: { capabilities: {} } } as JsonRpcMessage);
		await transport.close();
		inner.emitClose();
		expect(observations).toEqual([{ kind: "connected", hasResources: false }]);
	});
});

describe("MCP 会话状态监视器", () => {
	it("启动时列出配置里的禁用与启用项", () => {
		const monitor = new McpSessionMonitor([
			{ name: "off", enabled: false },
			{ name: "docs", enabled: true, exposure: "direct" },
		]);
		expect(monitor.snapshot()).toEqual([
			{ name: "off", state: "disabled", toolCount: 0, hasResources: false },
			{ name: "docs", state: "connecting", toolCount: 0, hasResources: false, exposure: "direct" },
		]);
	});

	it("重载配置时同步新增、删除、启停与暴露策略，并通知订阅方", () => {
		const monitor = new McpSessionMonitor([
			{ name: "docs", enabled: true, exposure: "codemode" },
			{ name: "legacy", enabled: true },
		]);
		let notifications = 0;
		const stop = monitor.subscribe(() => {
			notifications += 1;
		});
		monitor.reconcileSeed([
			{ name: "docs", enabled: false, exposure: "deferred" },
			{ name: "fresh", enabled: true, exposure: "hidden" },
		]);
		stop();

		expect(monitor.snapshot()).toEqual([
			{
				name: "docs",
				state: "disabled",
				toolCount: 0,
				hasResources: false,
				exposure: "deferred",
			},
			{ name: "fresh", state: "connecting", toolCount: 0, hasResources: false, exposure: "hidden" },
		]);
		expect(notifications).toBe(1);
	});
});
