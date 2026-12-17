import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { McpAuthFileStore } from "./mcp-auth-store.ts";
import {
	importMcpServersFromJson,
	loadFacetMcpConfig,
	removeMcpServerConfig,
	resolveAcpMcpServers,
	resolveMcpToolExposure,
	saveMcpServerConfig,
	setMcpProjectOverrideConfig,
} from "./mcp-config.ts";
import { probeMcpServer } from "./mcp-probe.ts";

let root: string;
let agentDir: string;
let projectDir: string;

beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "facet-mcp-config-"));
	agentDir = join(root, "agent");
	projectDir = join(root, "project");
	await mkdir(agentDir, { recursive: true });
	await mkdir(projectDir, { recursive: true });
});

afterEach(async () => {
	await rm(root, { recursive: true, force: true });
});

describe("MCP 配置与项目覆写", () => {
	it("支持全局保存、项目轻量化覆写与移除，并保留无关配置字段", async () => {
		await writeFile(join(agentDir, "mcp.json"), JSON.stringify({ autoEnableCodemode: false }), "utf8");
		await saveMcpServerConfig({
			agentDir,
			scope: "global",
			name: "docs",
			config: {
				url: "https://docs.example.com/mcp",
				headers: { Authorization: "Bearer $" + "{DOCS_TOKEN}" },
				exposure: "deferred",
				toolExposure: { "read_*": "direct", delete_doc: "hidden" },
			},
		});

		await setMcpProjectOverrideConfig({
			agentDir,
			cwd: projectDir,
			name: "docs",
			patch: { enabled: false, exposure: "direct" },
		});

		const untrusted = loadFacetMcpConfig({
			agentDir,
			cwd: projectDir,
			projectTrusted: false,
			trustDecision: "unset",
			requiresTrust: true,
		});
		expect(untrusted.hasProjectMcpFile).toBe(true);
		expect(untrusted.servers[0]?.isOverride).toBe(false);
		expect(untrusted.servers[0]?.config.enabled).toBeUndefined();

		const trusted = loadFacetMcpConfig({
			agentDir,
			cwd: projectDir,
			projectTrusted: true,
			trustDecision: "trusted",
			requiresTrust: true,
		});
		expect(trusted.autoEnableCodemode).toBe(false);
		expect(trusted.servers).toHaveLength(1);
		expect(trusted.servers[0]?.isOverride).toBe(true);
		expect(trusted.servers[0]?.config.enabled).toBe(false);
		expect(trusted.servers[0]?.config.exposure).toBe("direct");
		expect(trusted.servers[0]?.config.url).toBe("https://docs.example.com/mcp");

		// 清除项目覆写后回到全局默认值
		await setMcpProjectOverrideConfig({ agentDir, cwd: projectDir, name: "docs", patch: null });
		const cleared = loadFacetMcpConfig({
			agentDir,
			cwd: projectDir,
			projectTrusted: true,
			trustDecision: "trusted",
			requiresTrust: true,
		});
		expect(cleared.servers[0]?.isOverride).toBe(false);
		expect(cleared.servers[0]?.config.exposure).toBe("deferred");

		expect(await removeMcpServerConfig({ agentDir, scope: "global", name: "docs" })).toBe(true);
		expect(existsSync(join(agentDir, "mcp.json"))).toBe(true);
		const raw = JSON.parse(await readFile(join(agentDir, "mcp.json"), "utf8")) as {
			autoEnableCodemode?: boolean;
			mcpServers?: Record<string, unknown>;
		};
		expect(raw.autoEnableCodemode).toBe(false);
		expect(raw.mcpServers).toEqual({});
	});

	it("支持批量导入 mcpServers / VS Code servers 并检测命名空间冲突", async () => {
		const imported = await importMcpServersFromJson({
			agentDir,
			scope: "global",
			jsonText: JSON.stringify({
				servers: {
					filesystem: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "."] },
					search: { url: "https://search.example.com/mcp" },
				},
			}),
		});
		expect(imported.imported).toEqual(["filesystem", "search"]);
		expect(imported.skipped).toEqual([]);

		// 默认不覆盖同名项
		const second = await importMcpServersFromJson({
			agentDir,
			scope: "global",
			jsonText: JSON.stringify({ mcpServers: { search: { url: "https://other.example.com/mcp" } } }),
		});
		expect(second.skipped).toEqual(["search"]);
	});

	it("解析单工具生效暴露策略与 ACP mcpServers 转换", async () => {
		const config = {
			exposure: "deferred" as const,
			toolExposure: { ping: "direct" as const, "secret_*": "hidden" as const },
		};
		expect(resolveMcpToolExposure(config, "ping")).toBe("direct");
		expect(resolveMcpToolExposure(config, "secret_read")).toBe("hidden");
		expect(resolveMcpToolExposure(config, "other")).toBe("deferred");

		await saveMcpServerConfig({
			agentDir,
			scope: "global",
			name: "local-cli",
			config: { command: "node", args: ["server.js"], env: { API_KEY: "abc" } },
		});
		await saveMcpServerConfig({
			agentDir,
			scope: "global",
			name: "remote-http",
			config: { url: "https://mcp.example.com/mcp" },
		});
		await saveMcpServerConfig({
			agentDir,
			scope: "global",
			name: "hidden-srv",
			config: { command: "node", args: ["hidden.js"], exposure: "hidden" },
		});

		const authStore = new McpAuthFileStore(agentDir);
		await authStore.forServer("remote-http", "https://mcp.example.com/mcp").save({
			serverUrl: "https://mcp.example.com/mcp",
			tokens: { access_token: "tok-123", token_type: "bearer" },
		});

		const withoutHttp = resolveAcpMcpServers({
			agentDir,
			cwd: projectDir,
			projectTrusted: true,
			supportsHttp: false,
			authStore,
		});
		expect(withoutHttp).toEqual([
			{ name: "local-cli", command: "node", args: ["server.js"], env: [{ name: "API_KEY", value: "abc" }] },
		]);

		const withHttp = resolveAcpMcpServers({
			agentDir,
			cwd: projectDir,
			projectTrusted: true,
			supportsHttp: true,
			authStore,
		});
		expect(withHttp).toHaveLength(2);
		expect(withHttp[1]).toEqual({
			type: "http",
			name: "remote-http",
			url: "https://mcp.example.com/mcp",
			headers: [{ name: "Authorization", value: "Bearer tok-123" }],
		});
	});

	it("可对禁用或真实 stdio MCP 服务器执行连接探测", async () => {
		const authStore = new McpAuthFileStore(agentDir);
		const disabled = await probeMcpServer({
			record: {
				name: "off",
				scope: "global",
				isOverride: false,
				config: { command: "node", enabled: false },
				source: join(agentDir, "mcp.json"),
				hasOAuthTokens: false,
			},
			cwd: projectDir,
			authStore,
		});
		expect(disabled.status).toBe("disabled");

		// 起一个最小合规 stdio MCP server 验证真实探测握手、tools/list 与资源探测
		const scriptPath = join(root, "mock-mcp.mjs");
		await writeFile(
			scriptPath,
			`
let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buf += chunk;
  const lines = buf.split("\\n");
  buf = lines.pop() ?? "";
  for (const line of lines) {
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: "2025-03-26",
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: "mock-mcp", version: "1.0.0" },
          instructions: "Use ping tool."
        }
      }) + "\\n");
    } else if (msg.method === "tools/list") {
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          tools: [{ name: "ping", description: "Ping", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }]
        }
      }) + "\\n");
    } else if (msg.method === "resources/list") {
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          resources: [{ uri: "file:///guide.md", name: "Guide", mimeType: "text/markdown", description: "User guide" }]
        }
      }) + "\\n");
    } else if (msg.method === "resources/templates/list") {
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          resourceTemplates: [{ uriTemplate: "file:///{name}", name: "Doc", description: "Named doc" }]
        }
      }) + "\\n");
    }
  }
});
`,
			"utf8",
		);
		const ok = await probeMcpServer({
			record: {
				name: "mock-stdio",
				scope: "global",
				isOverride: false,
				config: {
					command: process.execPath,
					args: [scriptPath],
					exposure: "codemode",
					toolExposure: { ping: "direct" },
				},
				source: join(agentDir, "mcp.json"),
				hasOAuthTokens: false,
			},
			cwd: projectDir,
			authStore,
		});
		expect(ok.status).toBe("connected");
		expect(ok.hasResources).toBe(true);
		expect(ok.instructions).toBe("Use ping tool.");
		expect(ok.tools).toEqual([
			{ name: "ping", description: "Ping", effectiveExposure: "direct", readOnly: true },
		]);
		expect(ok.resources).toEqual([
			{ uri: "file:///guide.md", name: "Guide", mimeType: "text/markdown", description: "User guide" },
		]);
		expect(ok.resourceTemplates).toEqual([{ uri: "file:///{name}", name: "Doc", description: "Named doc" }]);
	});

	it("对无法启动的 stdio 服务器返回 failed 与错误事实", async () => {
		const authStore = new McpAuthFileStore(agentDir);
		const failed = await probeMcpServer({
			record: {
				name: "broken",
				scope: "global",
				isOverride: false,
				config: { command: join(root, "missing-binary") },
				source: join(agentDir, "mcp.json"),
				hasOAuthTokens: false,
			},
			cwd: projectDir,
			authStore,
		});
		expect(failed.status).toBe("failed");
		expect(failed.tools).toEqual([]);
		expect(failed.resources).toEqual([]);
		expect(failed.resourceTemplates).toEqual([]);
		expect(failed.hasResources).toBe(false);
		expect(failed.error?.length ?? 0).toBeGreaterThan(0);
	});
});
