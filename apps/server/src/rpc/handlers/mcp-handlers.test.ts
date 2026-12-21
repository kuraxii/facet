import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PiAgentFactory } from "@facet/agent";
import type { McpConfigState } from "@facet/protocol";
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

describe("MCP 管理与轻量化覆写 RPC", () => {
	let root: string;
	let agentDir: string;
	let projectDir: string;
	let factory: PiAgentFactory;
	let prevAgentDir: string | undefined;

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "facet-mcp-rpc-"));
		agentDir = join(root, "agent");
		projectDir = join(root, "proj");
		await mkdir(agentDir, { recursive: true });
		await mkdir(join(projectDir, ".pi"), { recursive: true });
		await writeFile(
			join(projectDir, ".pi", "mcp.json"),
			JSON.stringify({ mcpServers: { local_tool: { command: "node", args: ["-v"] } } }),
			"utf8",
		);
		prevAgentDir = process.env.PI_CODING_AGENT_DIR;
		process.env.PI_CODING_AGENT_DIR = agentDir;
		factory = await PiAgentFactory.create({ agentDir });
	});

	afterEach(async () => {
		factory.dispose();
		if (prevAgentDir === undefined) {
			delete process.env.PI_CODING_AGENT_DIR;
		} else {
			process.env.PI_CODING_AGENT_DIR = prevAgentDir;
		}
		await rm(root, { recursive: true, force: true });
	});

	it("按管理档鉴权，并支持全局 CRUD 与项目轻量化覆写", async () => {
		const context = {
			config: { hostName: "host", dataDir: root, host: "127.0.0.1", port: 0, remotePermission: "operate" },
			factory,
			audit: { record: () => {} },
		} as unknown as RpcContext;

		await expect(
			handleRequest(context, makeConnection("operator", "web"), "saveMcpServer", {
				name: "docs",
				config: { url: "https://docs.example.com/mcp" },
			}),
		).rejects.toMatchObject({ code: "rejected" });

		await handleRequest(context, makeConnection(), "saveMcpServer", {
			name: "docs",
			config: { url: "https://docs.example.com/mcp", exposure: "deferred" },
		});

		const merged = (await handleRequest(context, makeConnection("operator"), "getMcpConfig", {
			cwd: projectDir,
		})) as McpConfigState;
		expect(merged.servers.map((s) => s.name)).toEqual(["docs", "local_tool"]);

		const overridden = (await handleRequest(context, makeConnection(), "setMcpProjectOverride", {
			cwd: projectDir,
			name: "docs",
			patch: { enabled: false, exposure: "direct" },
		})) as McpConfigState;

		expect(overridden.servers.map((s) => s.name)).toEqual(["docs", "local_tool"]);
		expect(overridden.servers[0]?.config.enabled).toBe(false);
		expect(overridden.servers[0]?.config.exposure).toBe("direct");
	});
});
