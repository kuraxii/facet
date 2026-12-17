/**
 * `mcp-auth.json` 凭据存储：命名空间键、旧版纯 URL 键迁移、并发写与损坏文件容错。
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { McpAuthFileStore } from "./mcp-auth-store.ts";

let root: string;
let agentDir: string;

beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "facet-mcp-auth-"));
	agentDir = join(root, "agent");
});

afterEach(async () => {
	await rm(root, { recursive: true, force: true });
});

describe("MCP OAuth 凭据存储", () => {
	it("按命名空间键保存与读取 Token，并支持移除", async () => {
		const store = new McpAuthFileStore(agentDir);
		const server = store.forServer("docs", "https://docs.example.com/mcp");
		expect(await server.load()).toBeUndefined();

		await server.save({
			serverUrl: "https://docs.example.com/mcp",
			tokens: { access_token: "tok-1", token_type: "bearer" },
		});

		const loaded = await store.forServer("docs", "https://docs.example.com/mcp").load();
		expect(loaded?.tokens?.access_token).toBe("tok-1");
		expect(store.hasTokens("docs", "https://docs.example.com/mcp")).toBe(true);
		expect(store.hasTokens("other", "https://docs.example.com/mcp")).toBe(false);

		const raw = JSON.parse(await readFile(store.filePath, "utf8")) as Record<string, unknown>;
		expect(Object.keys(raw)).toEqual(["mcp__docs|https://docs.example.com/mcp"]);

		expect(await store.remove("docs", "https://docs.example.com/mcp")).toBe(true);
		expect(store.hasTokens("docs", "https://docs.example.com/mcp")).toBe(false);
		expect(await store.remove("docs", "https://docs.example.com/mcp")).toBe(false);
	});

	it("读取旧版纯 URL 键时迁移成命名空间键", async () => {
		await mkdir(agentDir, { recursive: true });
		const store = new McpAuthFileStore(agentDir);
		await writeFile(
			store.filePath,
			JSON.stringify({
				"https://legacy.example.com/mcp": {
					serverUrl: "https://legacy.example.com/mcp",
					tokens: { access_token: "legacy-token", token_type: "bearer" },
				},
			}),
			"utf8",
		);

		const state = await store.forServer("legacy", "https://legacy.example.com/mcp").load();
		expect(state?.tokens?.access_token).toBe("legacy-token");

		const raw = JSON.parse(await readFile(store.filePath, "utf8")) as Record<string, unknown>;
		expect(Object.keys(raw)).toEqual(["mcp__legacy|https://legacy.example.com/mcp"]);
	});

	it("并发保存不会互相覆盖，损坏的凭据文件按空内容处理", async () => {
		const store = new McpAuthFileStore(agentDir);
		await Promise.all([
			store.forServer("a", "https://a.example.com/mcp").save({
				serverUrl: "https://a.example.com/mcp",
				tokens: { access_token: "tok-a", token_type: "bearer" },
			}),
			store.forServer("b", "https://b.example.com/mcp").save({
				serverUrl: "https://b.example.com/mcp",
				tokens: { access_token: "tok-b", token_type: "bearer" },
			}),
		]);
		const raw = JSON.parse(await readFile(store.filePath, "utf8")) as Record<string, unknown>;
		expect(Object.keys(raw).sort()).toEqual([
			"mcp__a|https://a.example.com/mcp",
			"mcp__b|https://b.example.com/mcp",
		]);

		await writeFile(store.filePath, "{not json", "utf8");
		expect(await store.forServer("a", "https://a.example.com/mcp").load()).toBeUndefined();
		expect(store.hasTokens("a", "https://a.example.com/mcp")).toBe(false);
	});

	it("同一服务器的刷新锁串行执行", async () => {
		const store = new McpAuthFileStore(agentDir);
		const server = store.forServer("docs", "https://docs.example.com/mcp");
		const order: string[] = [];
		const first = server.withRefreshLock(async () => {
			order.push("first-start");
			await new Promise((resolve) => setTimeout(resolve, 10));
			order.push("first-end");
		});
		const second = server.withRefreshLock(async () => {
			order.push("second-start");
		});
		await Promise.all([first, second]);
		expect(order).toEqual(["first-start", "first-end", "second-start"]);
	});
});
