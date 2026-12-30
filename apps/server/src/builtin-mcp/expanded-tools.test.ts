import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PiAgentFactory } from "@facet/agent";
import type { Entry } from "@facet/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PluginHost } from "../plugin-host.ts";
import type { SessionHub } from "../session-hub.ts";
import { SessionStore } from "../session-store.ts";
import { type BuiltinMcpServerHandle, startBuiltinMcpServer } from "./server.ts";

interface ToolCallOutcome {
	content: Array<{ type: "text"; text: string }>;
	isError?: boolean;
}

const cleanupDirs: string[] = [];
const cleanupServers: BuiltinMcpServerHandle[] = [];
const cleanupStores: SessionStore[] = [];
const cleanupFactories: PiAgentFactory[] = [];
const cleanupPlugins: PluginHost[] = [];

afterEach(async () => {
	for (const server of cleanupServers.splice(0)) {
		await server.close();
	}
	for (const host of cleanupPlugins.splice(0)) {
		await host.close();
	}
	for (const store of cleanupStores.splice(0)) {
		await store.close();
	}
	for (const factory of cleanupFactories.splice(0)) {
		factory.dispose();
	}
	for (const dir of cleanupDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

async function rpcCall(
	url: string,
	headers: Record<string, string>,
	method: string,
	params?: Record<string, unknown>,
): Promise<Record<string, unknown>> {
	const response = await fetch(url, {
		method: "POST",
		headers: { "Content-Type": "application/json", ...headers },
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, ...(params === undefined ? {} : { params }) }),
	});
	return (await response.json()) as Record<string, unknown>;
}

async function callTool(
	url: string,
	headers: Record<string, string>,
	name: string,
	args: Record<string, unknown> = {},
): Promise<{ raw: ToolCallOutcome; json?: Record<string, unknown> }> {
	const body = await rpcCall(url, headers, "tools/call", { name, arguments: args });
	const raw = body.result as ToolCallOutcome;
	const text = raw.content[0]?.text ?? "";
	if (raw.isError) {
		return { raw };
	}
	return { raw, json: JSON.parse(text) as Record<string, unknown> };
}

function createTempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	cleanupDirs.push(dir);
	return realpathSync(dir);
}

describe("builtin MCP expanded tools", () => {
	it("lists, reads history, renames, and archives sessions with running-session guardrail", async () => {
		const dir = createTempDir("facet-mcp-sessions-");
		const projectDir = createTempDir("facet-mcp-proj-");
		const factory = await PiAgentFactory.create({ agentDir: dir });
		cleanupFactories.push(factory);
		const sessionStore = await SessionStore.open({ file: join(dir, "session.db") });
		cleanupStores.push(sessionStore);

		const fileA = join(dir, "s-alpha.jsonl");
		const fileB = join(dir, "s-beta.jsonl");
		sessionStore.upsertEvent({
			id: "s-alpha",
			path: fileA,
			cwd: projectDir,
			name: "Debug MCP",
			firstMessage: "Check builtin MCP tools",
			created: 1000,
			lastActivityAt: 2000,
			parentSessionPath: undefined,
			size: 128,
			mtimeMs: 2000,
		});
		sessionStore.upsertEvent({
			id: "s-beta",
			path: fileB,
			cwd: dir,
			name: "Hidden automation",
			firstMessage: "Nightly check",
			created: 1000,
			lastActivityAt: 3000,
			parentSessionPath: undefined,
			size: 128,
			mtimeMs: 3000,
		});
		sessionStore.claimSessionOwner("s-beta", fileB, { owner: "automation:a1", hidden: true });

		let running = false;
		const sampleEntries: Entry[] = [
			{
				kind: "message",
				id: "e1",
				parentId: null,
				timestamp: "2026-01-01T00:00:00.000Z",
				message: { role: "user", content: [{ type: "text", text: "Hello session" }], timestamp: 1 },
			},
			{
				kind: "message",
				id: "e2",
				parentId: "e1",
				timestamp: "2026-01-01T00:00:01.000Z",
				message: {
					role: "assistant",
					content: [{ type: "text", text: "Hi there!" }],
					provider: "openai",
					model: "gpt-5",
					usage: {
						input: 1,
						output: 1,
						cacheRead: 0,
						cacheWrite: 0,
						reasoning: 0,
						totalTokens: 2,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
					},
					stopReason: "stop",
					timestamp: 2,
				},
			},
		];
		const hub = {
			statusOf: () => ({
				activity: running ? "running" : "idle",
				turnOutcome: undefined,
				pendingInput: 0,
				seenAt: 0,
			}),
			holdsOf: () => running,
			openSession: vi.fn(async (file: string) => ({
				id: "sid-alpha",
				file,
				name: "Debug MCP",
			})),
			entries: vi.fn(async () => ({ entries: sampleEntries, nextCursor: "c-older" })),
			renameSession: vi.fn(async () => {}),
			archiveEvict: vi.fn(),
		} as unknown as SessionHub;

		const server = await startBuiltinMcpServer({ sessionStore, hub, factory });
		cleanupServers.push(server);

		// 默认不返回隐藏会话，支持关键词搜索
		const listed = await callTool(server.url, server.headers, "list_sessions", { query: "mcp" });
		expect(listed.json?.total).toBe(1);
		expect(((listed.json?.sessions ?? []) as Array<{ id: string }>)[0]?.id).toBe("s-alpha");

		// 开启 includeHidden 后可见隐藏会话
		const allListed = await callTool(server.url, server.headers, "list_sessions", { includeHidden: true });
		expect(allListed.json?.total).toBe(2);

		// 读取会话历史并正确精简消息与透传游标
		const history = await callTool(server.url, server.headers, "read_session_history", {
			sessionFile: fileA,
		});
		expect(history.json?.nextCursor).toBe("c-older");
		expect(history.json?.entries).toHaveLength(2);
		expect(((history.json?.entries ?? []) as Array<{ role: string; text: string }>)[1]).toMatchObject({
			role: "assistant",
			text: "Hi there!",
		});

		// 重命名透传到 hub
		const renamed = await callTool(server.url, server.headers, "rename_session", {
			sessionFile: fileA,
			name: "Renamed MCP",
		});
		expect(renamed.raw.isError).toBeUndefined();
		expect(hub.renameSession).toHaveBeenCalledWith(fileA, "Renamed MCP");

		// 运行中的会话拒绝归档
		running = true;
		const blocked = await callTool(server.url, server.headers, "archive_session", { sessionFile: fileA });
		expect(blocked.raw.isError).toBe(true);
		expect(blocked.raw.content[0]?.text).toContain("running");

		// 空闲会话正常归档并触发驱逐
		running = false;
		const archived = await callTool(server.url, server.headers, "archive_session", { sessionFile: fileA });
		expect(archived.raw.isError).toBeUndefined();
		expect(hub.archiveEvict).toHaveBeenCalledWith(fileA, "s-alpha");
	});

	it("bridges plugin-contributed MCP tools dynamically and enforces readonly automation policy", async () => {
		const dir = createTempDir("facet-mcp-plugins-");
		const pluginsDir = join(dir, "plugins");
		const sampleDir = join(dir, "sample-im");
		mkdirSync(sampleDir, { recursive: true });
		writeFileSync(
			join(sampleDir, "facet-plugin.json"),
			JSON.stringify({
				id: "sample-im",
				name: "Sample IM",
				version: "1.0.0",
				description: "Test IM plugin",
				entry: "./index.mjs",
			}),
		);
		writeFileSync(
			join(sampleDir, "index.mjs"),
			[
				"export async function activate(ctx) {",
				"  ctx.registerMcpTool({",
				"    name: 'send_notice',",
				"    description: 'Send proactive notice',",
				"    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },",
				"    annotations: { readOnlyHint: false, destructiveHint: false },",
				"    allowInAutomation: true,",
				"    async execute(args) { return { sent: args.text }; }",
				"  });",
				"  ctx.registerMcpTool({",
				"    name: 'purge_all',",
				"    description: 'Destructive tool',",
				"    inputSchema: { type: 'object', properties: {} },",
				"    annotations: { destructiveHint: true },",
				"    allowInAutomation: true,",
				"    async execute() { return { purged: true }; }",
				"  });",
				"}",
			].join("\n"),
		);

		const factory = await PiAgentFactory.create({ agentDir: dir });
		cleanupFactories.push(factory);
		const pluginHost = new PluginHost({ pluginsDir, onChanged: () => {} });
		cleanupPlugins.push(pluginHost);
		await pluginHost.start();
		await pluginHost.installPlugin(sampleDir);

		const server = await startBuiltinMcpServer({ plugins: pluginHost, factory });
		cleanupServers.push(server);

		// list_plugins 包含插件注册的 MCP 工具名
		const pluginsRes = await callTool(server.url, server.headers, "list_plugins");
		const plugins = pluginsRes.json?.plugins as Array<{ id: string; mcpTools: string[] }>;
		expect(plugins[0]?.id).toBe("sample-im");
		expect(plugins[0]?.mcpTools).toEqual(["sample_im__send_notice", "sample_im__purge_all"]);

		// 交互端点可以调用两个插件工具
		const notice = await callTool(server.url, server.headers, "sample_im__send_notice", { text: "hello" });
		expect(notice.json).toEqual({ sent: "hello" });

		// 自动化只读端点放行 allowInAutomation 且非破坏性的工具，但拦截破坏性工具
		const readonlyList = await rpcCall(server.readonlyUrl, server.headers, "tools/list");
		const readonlyNames = (readonlyList.result as { tools: Array<{ name: string }> }).tools.map(
			(t) => t.name,
		);
		expect(readonlyNames).toContain("sample_im__send_notice");
		expect(readonlyNames).not.toContain("sample_im__purge_all");

		const readonlyNotice = await callTool(server.readonlyUrl, server.headers, "sample_im__send_notice", {
			text: "from-cron",
		});
		expect(readonlyNotice.json).toEqual({ sent: "from-cron" });

		const readonlyPurge = await callTool(server.readonlyUrl, server.headers, "sample_im__purge_all");
		expect(readonlyPurge.raw.isError).toBe(true);

		// 停用插件后，其动态注册的 MCP 工具立即消失
		const toggled = await callTool(server.url, server.headers, "toggle_plugin", {
			pluginId: "sample-im",
			enabled: false,
		});
		expect(toggled.raw.isError).toBeUndefined();
		const afterDisable = await rpcCall(server.url, server.headers, "tools/list");
		const afterNames = (afterDisable.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
		expect(afterNames).not.toContain("sample_im__send_notice");
	});

	it("registers/unregisters projects and creates/lists/removes Git worktrees", async () => {
		const dir = createTempDir("facet-mcp-wt-");
		const repoDir = createTempDir("facet-mcp-git-");
		const worktreeDir = join(dir, "worktrees");

		execFileSync("git", ["init", "-b", "main"], { cwd: repoDir });
		execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir });
		execFileSync("git", ["config", "user.name", "Test User"], { cwd: repoDir });
		writeFileSync(join(repoDir, "README.md"), "hello\n");
		execFileSync("git", ["add", "README.md"], { cwd: repoDir });
		execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir });

		const factory = await PiAgentFactory.create({ agentDir: dir });
		cleanupFactories.push(factory);
		const sessionStore = await SessionStore.open({ file: join(dir, "session.db") });
		cleanupStores.push(sessionStore);
		const publishProjects = vi.fn();
		const publishWorktrees = vi.fn();
		const server = await startBuiltinMcpServer({
			sessionStore,
			factory,
			worktreeDir,
			publishProjects,
			publishWorktrees,
		});
		cleanupServers.push(server);

		const reg = await callTool(server.url, server.headers, "register_project", {
			cwd: repoDir,
			name: "Demo Repo",
		});
		expect((reg.json?.project as { name?: string })?.name).toBe("Demo Repo");
		expect(publishProjects).toHaveBeenCalledTimes(1);

		const created = await callTool(server.url, server.headers, "create_worktree", {
			projectPath: repoDir,
			baseRef: "main",
		});
		const wtPath = ((created.json?.worktree ?? {}) as { path: string }).path;
		expect(wtPath.startsWith(worktreeDir)).toBe(true);
		expect(publishWorktrees).toHaveBeenCalledTimes(1);

		const listed = await callTool(server.url, server.headers, "list_worktrees", { projectPath: repoDir });
		expect(((listed.json?.worktrees ?? []) as Array<{ path: string }>).map((item) => item.path)).toContain(
			wtPath,
		);

		const removed = await callTool(server.url, server.headers, "remove_worktree", { path: wtPath });
		expect(removed.json?.removed).toBe(wtPath);

		const unreg = await callTool(server.url, server.headers, "unregister_project", { path: repoDir });
		expect(unreg.json?.removed).toBe(repoDir);
		expect(sessionStore.getProject(repoDir)).toBeUndefined();
	});
});
