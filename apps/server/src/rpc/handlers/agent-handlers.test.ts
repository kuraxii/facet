import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AcpAgentRuntime } from "@facet/agent";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Connection, RpcContext } from "../context.ts";
import { handleRequest } from "../gateway.ts";

function makeConnection(
	role: Connection["role"] = "admin",
	entry: Connection["entry"] = "desktop",
): Connection {
	return {
		clientId: "c1",
		remoteAddress: "127.0.0.1",
		subscriptions: new Map(),
		authenticated: true,
		trusted: true,
		role,
		entry,
		send: () => {},
		close: () => {},
	};
}

describe("ACP 后端管理 RPC", () => {
	let dir: string;

	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), "facet-agent-rpc-"));
	});

	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	it("支持 listAgents 并按管理档鉴权 ACP 登录", async () => {
		const acpRuntime = new AcpAgentRuntime({
			agentDir: dir,
			probeEnv: {
				pathEnv: "/bin",
				platform: "linux",
				isExecutable: (candidate) => candidate === "/bin/sample-acp",
			},
		});
		acpRuntime.registerAgent({
			profile: {
				id: "sample-acp",
				name: "Sample ACP",
				icon: "sparkles",
				command: "sample-acp",
				args: ["acp"],
				enabled: true,
			},
		});
		const context = {
			config: { hostName: "host", dataDir: dir, host: "127.0.0.1", port: 0, remotePermission: "operate" },
			acpRuntime,
			audit: { record: () => {} },
		} as unknown as RpcContext;

		const listed = (await handleRequest(context, makeConnection("operator"), "listAgents", {})) as {
			agents: Array<{ id: string; available: boolean; icon?: string }>;
		};
		expect(listed.agents.map((b) => [b.id, b.available, b.icon])).toEqual([
			["pi", true, undefined],
			["sample-acp", true, "sparkles"],
		]);

		// 非管理员无法发起 ACP 登录
		await expect(
			handleRequest(context, makeConnection("operator", "web"), "acpLoginStart", {
				agentId: "sample-acp",
			}),
		).rejects.toMatchObject({ code: "rejected" });
	});
});
