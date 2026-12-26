/**
 * `PluginHost` 生命周期、后端 RPC、凭据隔离与错误隔离单测。
 */
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PluginHost } from "./plugin-host.ts";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

afterEach(async () => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir !== undefined) {
			await rm(dir, { recursive: true, force: true });
		}
	}
});

async function writeSamplePlugin(
	dir: string,
	options: { id?: string; backend?: string; readme?: string; html?: string; sidebarDefault?: boolean } = {},
): Promise<string> {
	const id = options.id ?? "demo-plugin";
	await mkdir(join(dir, "ui"), { recursive: true });
	await writeFile(
		join(dir, "facet-plugin.json"),
		JSON.stringify(
			{
				id,
				name: "Demo Plugin",
				version: "1.2.3",
				description: "Demo description",
				icon: "message-square",
				entry: options.backend === undefined ? undefined : "./server.mjs",
				permissions: ["secrets"],
				ui: {
					pages: [
						{
							id: "main",
							title: "Demo Page",
							entry: "./ui/index.html",
							...(options.sidebarDefault ? { sidebarDefault: true } : {}),
						},
					],
				},
			},
			null,
			2,
		),
		"utf8",
	);
	await writeFile(join(dir, "ui", "index.html"), options.html ?? "<h1>Hello Plugin</h1>", "utf8");
	if (options.readme !== undefined) {
		await writeFile(join(dir, "README.md"), options.readme, "utf8");
	}
	if (options.backend !== undefined) {
		await writeFile(join(dir, "server.mjs"), options.backend, "utf8");
	}
	return dir;
}

describe("PluginHost", () => {
	it("安装本地插件、激活后端 RPC、读取 README/页面 HTML、启停、固定与卸载", async () => {
		const pluginsDir = await makeTempDir("facet-plugins-root-");
		const pluginDir = await makeTempDir("facet-plugin-demo-");
		await writeSamplePlugin(pluginDir, {
			readme: "# Demo\n\nPlugin docs.",
			sidebarDefault: true,
			backend: `
				export async function activate(ctx) {
					await ctx.secrets.set("token", "secret-val");
					ctx.setBadge({ tone: "ok", count: 2 });
					ctx.registerRpc("echo", async (params) => ({
						got: params,
						hasToken: (await ctx.secrets.get("token")) === "secret-val",
					}));
				}
				export async function deactivate() {}
			`,
		});

		let changes = 0;
		const host = new PluginHost({
			pluginsDir,
			onChanged: () => {
				changes += 1;
			},
		});
		await host.start();

		const installed = await host.installPlugin(pluginDir);
		expect(installed.plugin.id).toBe("demo-plugin");
		expect(installed.plugin.status).toBe("enabled");
		expect(installed.plugin.pinned).toBe(true);
		expect(installed.plugin.badge).toEqual({ tone: "ok", count: 2 });
		expect(changes).toBeGreaterThanOrEqual(1);

		const detail = await host.getPluginDetail("demo-plugin");
		expect(detail.readme).toContain("# Demo");
		expect(detail.permissions).toEqual(["secrets"]);

		const doc = await host.getPluginPageHtml("demo-plugin", "main");
		expect(doc.html).toContain("<h1>Hello Plugin</h1>");

		const rpcResult = await host.invokePluginRpc("demo-plugin", "echo", { hi: 1 });
		expect(rpcResult).toEqual({ got: { hi: 1 }, hasToken: true });

		// 凭据落在 .secrets/<id>.json
		const secretsFile = join(pluginsDir, ".secrets", "demo-plugin.json");
		expect(JSON.parse(await readFile(secretsFile, "utf8"))).toEqual({ token: "secret-val" });

		// 取消固定
		const unpinned = await host.setPluginPinned("demo-plugin", false);
		expect(unpinned.plugin.pinned).toBe(false);

		// 停用后 RPC 与页面不可用
		const disabled = await host.setPluginEnabled("demo-plugin", false);
		expect(disabled.plugin.status).toBe("disabled");
		await expect(host.invokePluginRpc("demo-plugin", "echo", {})).rejects.toThrow();
		await expect(host.getPluginPageHtml("demo-plugin", "main")).rejects.toThrow();

		// 卸载后移除注册表项，但保留用户本地直挂目录
		const afterRemove = await host.removePlugin("demo-plugin");
		expect(afterRemove).toEqual([]);
		expect((await stat(pluginDir)).isDirectory()).toBe(true);
		await host.close();
	});

	it("插件 activate 抛错时仅标记 error，不影响其他插件与主机运行", async () => {
		const pluginsDir = await makeTempDir("facet-plugins-err-");
		const brokenDir = await makeTempDir("facet-plugin-broken-");
		await writeSamplePlugin(brokenDir, {
			id: "broken-plugin",
			backend: `export async function activate() { throw new Error("boom on boot"); }`,
		});

		const host = new PluginHost({ pluginsDir, onChanged: () => {} });
		await host.start();
		const installed = await host.installPlugin(brokenDir);
		expect(installed.plugin.status).toBe("error");
		expect(installed.plugin.error).toContain("boom on boot");
		await host.close();
	});

	it("停用自动释放未退订的会话监听与租约，卸载自动清理归属会话", async () => {
		const pluginsDir = await makeTempDir("facet-plugins-sessions-");
		const pluginDir = await makeTempDir("facet-plugin-sessions-");
		await writeSamplePlugin(pluginDir, {
			id: "im-bridge",
			backend: `
				export async function activate(ctx) {
					await ctx.sessions.subscribeSession("s1", () => {});
					ctx.sessions.holdSession("s1");
					ctx.registerRpc("ops", async () => {
						const models = await ctx.sessions.listModels();
						await ctx.sessions.setModel("s1", { provider: "openai", id: "gpt-4o" });
						await ctx.sessions.setThinkingLevel("s1", "high");
						await ctx.sessions.abortSession("s1");
						return { models };
					});
				}
			`,
		});

		const events: string[] = [];
		const host = new PluginHost({
			pluginsDir,
			onChanged: () => {},
			sessionsFactory: (pluginId) => ({
				listSessions: () => [],
				listOwnedSessions: () => [],
				createSession: async () => {
					throw new Error("unused");
				},
				openSession: async () => {
					throw new Error("unused");
				},
				sendMessage: async () => {},
				abortSession: async (sessionId) => void events.push(`abort:${pluginId}:${sessionId}`),
				subscribeSession: async (sessionId) => {
					events.push(`sub:${sessionId}`);
					return () => void events.push(`unsub:${sessionId}`);
				},
				holdSession: (sessionId) => {
					events.push(`hold:${sessionId}`);
					return () => void events.push(`release:${sessionId}`);
				},
				listModels: async () => [],
				setModel: async (sessionId, model) => void events.push(`model:${sessionId}:${model.id}`),
				setThinkingLevel: async (sessionId, level) => void events.push(`think:${sessionId}:${level}`),
				deleteOwnedSessions: async () => {
					events.push(`deleteOwned:${pluginId}`);
					return 1;
				},
			}),
		});
		await host.start();
		await host.installPlugin(pluginDir);

		expect(events).toEqual(["sub:s1", "hold:s1"]);
		await host.invokePluginRpc("im-bridge", "ops", {});
		expect(events).toContain("model:s1:gpt-4o");
		expect(events).toContain("think:s1:high");
		expect(events).toContain("abort:im-bridge:s1");

		await host.removePlugin("im-bridge");
		expect(events).toContain("unsub:s1");
		expect(events).toContain("release:s1");
		expect(events).toContain("deleteOwned:im-bridge");
		await host.close();
	});
});
