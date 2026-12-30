/**
 * `PluginHost` 生命周期、后端 RPC、凭据隔离与错误隔离单测。
 */
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AcpAgentRuntime } from "@facet/agent";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gitExec } from "./git-exec.ts";
import { buildTestTarGz } from "./plugin-archive-fixture.ts";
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
				listSessions: async () => [],
				listOwnedSessions: async () => [],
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
				compactSession: async () => {},
				getSessionHistory: async () => [],
				getSessionStatus: async () => ({
					activity: "idle",
					turnOutcome: undefined,
					pendingInput: 0,
					seenAt: 0,
				}),
				listAllSessions: async () => [],
				renameSession: async () => {},
				waitForSessionIdle: async () => ({
					timedOut: false,
					status: { activity: "idle", turnOutcome: undefined, pendingInput: 0, seenAt: 0 },
				}),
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

	it("支持本地插件热重载与错误恢复，保留 pinned 和 secrets", async () => {
		const pluginsDir = await makeTempDir("facet-plugins-reload-");
		const pluginDir = await makeTempDir("facet-plugin-reload-");
		await writeSamplePlugin(pluginDir, {
			id: "reload-demo",
			sidebarDefault: true,
			backend: `
				export async function activate(ctx) {
					await ctx.secrets.set("k", "v1");
					ctx.registerRpc("ver", () => ({ v: 1 }));
				}
			`,
		});

		const host = new PluginHost({ pluginsDir, onChanged: () => {} });
		await host.start();
		await host.installPlugin(pluginDir);
		expect(await host.invokePluginRpc("reload-demo", "ver", {})).toEqual({ v: 1 });

		// 模拟写坏后重载报错，再修复并热重载恢复
		await writeFile(
			join(pluginDir, "server.mjs"),
			`export async function activate() { throw new Error("broken v2"); }`,
			"utf8",
		);
		const failed = await host.updatePlugin("reload-demo");
		expect(failed.plugin?.status).toBe("error");
		expect(failed.plugin?.error).toContain("broken v2");

		await writeFile(
			join(pluginDir, "server.mjs"),
			`
				export async function activate(ctx) {
					const kept = await ctx.secrets.get("k");
					ctx.registerRpc("ver", () => ({ v: 2, kept }));
				}
			`,
			"utf8",
		);
		const recovered = await host.updatePlugin("reload-demo");
		expect(recovered.plugin?.status).toBe("enabled");
		expect(recovered.plugin?.pinned).toBe(true);
		expect(await host.invokePluginRpc("reload-demo", "ver", {})).toEqual({ v: 2, kept: "v1" });
		await host.close();
	});

	it("支持 Git 托管插件更新检测、原子更新与激活失败自动回滚", async () => {
		const pluginsDir = await makeTempDir("facet-plugins-git-");
		const remoteDir = await makeTempDir("facet-plugin-remote-");
		await writeSamplePlugin(remoteDir, {
			id: "git-demo",
			backend: `export async function activate(ctx) { ctx.registerRpc("ver", () => ({ v: 1 })); }`,
		});
		const runGit = async (args: readonly string[]): Promise<void> => {
			const res = await gitExec.runRead(remoteDir, args, { timeoutMs: 15_000 });
			expect(res.code, res.stderr || res.stdout).toBe(0);
		};
		await runGit(["init"]);
		await runGit(["config", "user.email", "test@example.com"]);
		await runGit(["config", "user.name", "Test"]);
		await runGit(["add", "-A"]);
		await runGit(["commit", "-m", "v1"]);

		const host = new PluginHost({ pluginsDir, onChanged: () => {} });
		await host.start();
		const installed = await host.installPlugin(`git:${remoteDir}`);
		expect(installed.plugin.status).toBe("enabled");
		expect(installed.plugin.installedCommit).toHaveLength(7);

		// 追加一个正常的新提交
		await writeFile(
			join(remoteDir, "server.mjs"),
			`export async function activate(ctx) { ctx.registerRpc("ver", () => ({ v: 2 })); }`,
			"utf8",
		);
		await runGit(["add", "-A"]);
		await runGit(["commit", "-m", "v2"]);

		const checked = await host.checkPluginUpdates();
		expect(checked[0]?.updateAvailable).toBe(true);

		const updated = await host.updatePlugin();
		expect(updated.updatedIds).toEqual(["git-demo"]);
		expect(await host.invokePluginRpc("git-demo", "ver", {})).toEqual({ v: 2 });
		expect(host.listPlugins()[0]?.updateAvailable).toBeUndefined();

		// 追加一个启动即抛错的提交，验证自动回滚至 v2
		await writeFile(
			join(remoteDir, "server.mjs"),
			`export async function activate() { throw new Error("v3 crash"); }`,
			"utf8",
		);
		await runGit(["add", "-A"]);
		await runGit(["commit", "-m", "v3"]);

		await expect(host.updatePlugin("git-demo")).rejects.toThrow("rolled back");
		expect(host.listPlugins()[0]?.status).toBe("enabled");
		expect(await host.invokePluginRpc("git-demo", "ver", {})).toEqual({ v: 2 });
		await host.close();
	});

	it("优先从 GitHub Release tar.gz 安装、按 tag 检测更新并支持坏版本原子回滚", async () => {
		const pluginsDir = await makeTempDir("facet-plugins-gh-");
		let currentTag = "v0.1.0";
		let currentArchive = buildTestTarGz([
			{
				name: "gh-demo/facet-plugin.json",
				content: JSON.stringify({
					id: "gh-demo",
					name: "GH Demo",
					version: "0.1.0",
					entry: "./server.mjs",
				}),
			},
			{
				name: "gh-demo/server.mjs",
				content: `export async function activate(ctx) { ctx.registerRpc("ver", () => ({ v: "0.1.0" })); }`,
			},
		]);

		const fetchMock = vi.fn<typeof fetch>(async (input) => {
			const url = String(input);
			if (url.includes("/releases/latest")) {
				return new Response(
					JSON.stringify({
						tag_name: currentTag,
						assets: [
							{
								name: `gh-demo-${currentTag}.tar.gz`,
								browser_download_url: `https://example.com/gh-demo-${currentTag}.tar.gz`,
							},
						],
					}),
					{ status: 200 },
				);
			}
			return new Response(new Uint8Array(currentArchive), { status: 200 });
		});

		const host = new PluginHost({ pluginsDir, onChanged: () => {}, fetchImpl: fetchMock });
		await host.start();
		const installed = await host.installPlugin("https://github.com/kuraxii/gh-demo");
		expect(installed.plugin.source).toBe("github:kuraxii/gh-demo");
		expect(installed.plugin.version).toBe("0.1.0");
		expect(await host.invokePluginRpc("gh-demo", "ver", {})).toEqual({ v: "0.1.0" });

		// 发布正常 v0.2.0
		currentTag = "v0.2.0";
		currentArchive = buildTestTarGz([
			{
				name: "gh-demo/facet-plugin.json",
				content: JSON.stringify({
					id: "gh-demo",
					name: "GH Demo",
					version: "0.2.0",
					entry: "./server.mjs",
				}),
			},
			{
				name: "gh-demo/server.mjs",
				content: `export async function activate(ctx) { ctx.registerRpc("ver", () => ({ v: "0.2.0" })); }`,
			},
		]);
		const checked = await host.checkPluginUpdates();
		expect(checked[0]?.updateAvailable).toBe(true);
		expect(checked[0]?.latestVersion).toBe("0.2.0");

		const updated = await host.updatePlugin("gh-demo");
		expect(updated.plugin?.version).toBe("0.2.0");
		expect(await host.invokePluginRpc("gh-demo", "ver", {})).toEqual({ v: "0.2.0" });

		// 发布坏版本 v0.3.0，验证自动回滚至 v0.2.0
		currentTag = "v0.3.0";
		currentArchive = buildTestTarGz([
			{
				name: "gh-demo/facet-plugin.json",
				content: JSON.stringify({
					id: "gh-demo",
					name: "GH Demo",
					version: "0.3.0",
					entry: "./server.mjs",
				}),
			},
			{
				name: "gh-demo/server.mjs",
				content: `export async function activate() { throw new Error("v0.3.0 boom"); }`,
			},
		]);
		await expect(host.updatePlugin("gh-demo")).rejects.toThrow("rolled back");
		expect(host.listPlugins()[0]?.version).toBe("0.2.0");
		expect(await host.invokePluginRpc("gh-demo", "ver", {})).toEqual({ v: "0.2.0" });
		await host.close();
	});

	it("多 ACP 插件并行注册强制校验 icon、拦截冲突并在停用时自动注销回调", async () => {
		const pluginsDir = await makeTempDir("facet-plugins-acp-");
		const acpDataDir = await makeTempDir("facet-acp-runtime-");
		const noIconDir = await makeTempDir("facet-acp-no-icon-");
		const acpAlphaDir = await makeTempDir("facet-acp-alpha-");
		const acpBetaDir = await makeTempDir("facet-acp-beta-");
		const conflictDir = await makeTempDir("facet-acp-conflict-");

		const unregistered: string[] = [];
		const acpRuntime = new AcpAgentRuntime({
			agentDir: acpDataDir,
			probeEnv: { pathEnv: "/bin", platform: "linux", isExecutable: () => true },
		});
		const host = new PluginHost({
			pluginsDir,
			acpRuntime,
			onAgentUnregistered: (agentId) => unregistered.push(agentId),
			onChanged: () => {},
		});
		await host.start();

		// 缺少 icon 的 ACP 插件应激活失败并标 error
		await writeFile(
			join(noIconDir, "facet-plugin.json"),
			JSON.stringify({ id: "acp-no-icon", name: "No Icon", version: "0.1.0", entry: "./server.mjs" }),
			"utf8",
		);
		await writeFile(
			join(noIconDir, "server.mjs"),
			`export async function activate(ctx) { await ctx.acp.registerAgent({ id: "bad", name: "Bad", command: "bad", args: [] }); }`,
			"utf8",
		);
		const badRes = await host.installPlugin(noIconDir);
		expect(badRes.plugin.status).toBe("error");
		expect(badRes.plugin.error).toMatch(/icon/i);

		// 两个独立 ACP 插件并行注册不同后端与图标
		await writeFile(
			join(acpAlphaDir, "facet-plugin.json"),
			JSON.stringify({ id: "acp-alpha", name: "Alpha", version: "0.1.0", entry: "./server.mjs" }),
			"utf8",
		);
		await writeFile(
			join(acpAlphaDir, "server.mjs"),
			`export async function activate(ctx) {
				await ctx.acp.registerAgent({ id: "alpha", name: "Alpha", icon: "sparkles", command: "alpha", args: ["acp"] });
			}`,
			"utf8",
		);
		await writeFile(
			join(acpBetaDir, "facet-plugin.json"),
			JSON.stringify({ id: "acp-beta", name: "Beta", version: "0.1.0", entry: "./server.mjs" }),
			"utf8",
		);
		await writeFile(
			join(acpBetaDir, "server.mjs"),
			`export async function activate(ctx) {
				await ctx.acp.registerAgent({ id: "beta", name: "Beta", icon: "data:image/png;base64,iVBORw0KGgo=", command: "beta", args: ["acp"] });
			}`,
			"utf8",
		);
		await host.installPlugin(acpAlphaDir);
		await host.installPlugin(acpBetaDir);
		expect(acpRuntime.registry.listAvailability().map((a) => [a.id, a.icon])).toEqual([
			["pi", undefined],
			["alpha", "sparkles"],
			["beta", "data:image/png;base64,iVBORw0KGgo="],
		]);

		// 冲突插件不得覆盖已有 agentId
		await writeFile(
			join(conflictDir, "facet-plugin.json"),
			JSON.stringify({ id: "acp-conflict", name: "Conflict", version: "0.1.0", entry: "./server.mjs" }),
			"utf8",
		);
		await writeFile(
			join(conflictDir, "server.mjs"),
			`export async function activate(ctx) {
				await ctx.acp.registerAgent({ id: "alpha", name: "Dup", icon: "bot", command: "dup", args: [] });
			}`,
			"utf8",
		);
		const conflictRes = await host.installPlugin(conflictDir);
		expect(conflictRes.plugin.status).toBe("error");
		expect(conflictRes.plugin.error).toMatch(/already registered/i);

		// 停用 acp-alpha 应自动注销并触发 onAgentUnregistered("alpha")
		await host.setPluginEnabled("acp-alpha", false);
		expect(unregistered).toEqual(["alpha"]);
		expect(acpRuntime.registry.listAvailability().map((a) => a.id)).toEqual(["pi", "beta"]);

		// 重新启用后自动恢复
		await host.setPluginEnabled("acp-alpha", true);
		expect(acpRuntime.registry.listAvailability().map((a) => a.id)).toEqual(["pi", "beta", "alpha"]);

		await host.close();
		expect(unregistered).toEqual(["alpha", "alpha", "beta"]);
	});

	it("loginSubmit 与 loginCancel 校验 loginId 归属，阻止跨插件越权操作", async () => {
		const pluginsDir = await makeTempDir("facet-plugins-login-");
		const acpDataDir = await makeTempDir("facet-acp-login-");
		const alphaDir = await makeTempDir("facet-login-alpha-");
		const betaDir = await makeTempDir("facet-login-beta-");
		const cancelledIds: string[] = [];
		const submittedIds: string[] = [];

		const acpRuntime = new AcpAgentRuntime({
			agentDir: acpDataDir,
			probeEnv: { pathEnv: "/bin", platform: "linux", isExecutable: () => true },
		});
		const host = new PluginHost({ pluginsDir, acpRuntime, onChanged: () => {} });
		await host.start();

		await writeFile(
			join(alphaDir, "facet-plugin.json"),
			JSON.stringify({ id: "login-alpha", name: "Alpha", version: "0.1.0", entry: "./server.mjs" }),
			"utf8",
		);
		await writeFile(
			join(alphaDir, "server.mjs"),
			`export function activate(ctx) {
				ctx.acp.registerAgent({
					id: "alpha-login",
					name: "Alpha",
					icon: "sparkles",
					command: "alpha",
					args: ["acp"],
					adapter: {
						login: {
							start: async () => ({ loginId: "login-from-alpha" }),
							submit: async (id) => { return { id: "alpha-login", available: true, enabled: true }; },
							cancel: (id) => {},
						},
					},
				});
				ctx.registerRpc("start", () => ctx.acp.loginStart("alpha-login"));
			}`,
			"utf8",
		);
		await writeFile(
			join(betaDir, "facet-plugin.json"),
			JSON.stringify({ id: "login-beta", name: "Beta", version: "0.1.0", entry: "./server.mjs" }),
			"utf8",
		);
		await writeFile(
			join(betaDir, "server.mjs"),
			`export function activate(ctx) {
				ctx.registerRpc("stealSubmit", (p) => ctx.acp.loginSubmit(p.loginId, "code"));
				ctx.registerRpc("stealCancel", (p) => ctx.acp.loginCancel(p.loginId));
			}`,
			"utf8",
		);
		vi.spyOn(acpRuntime, "loginStart").mockResolvedValue({ loginId: "login-from-alpha" });
		vi.spyOn(acpRuntime, "loginSubmit").mockImplementation(async (id) => {
			submittedIds.push(id);
			return { id: "alpha-login", kind: "acp", name: "Alpha", available: true, enabled: true };
		});
		vi.spyOn(acpRuntime, "loginCancel").mockImplementation((id) => {
			cancelledIds.push(id);
		});

		await host.installPlugin(alphaDir);
		await host.installPlugin(betaDir);
		const started = (await host.invokePluginRpc("login-alpha", "start", {})) as { loginId: string };
		expect(started.loginId).toBe("login-from-alpha");

		await expect(
			host.invokePluginRpc("login-beta", "stealSubmit", { loginId: "login-from-alpha" }),
		).rejects.toThrow(/not owned by plugin/i);
		await expect(
			host.invokePluginRpc("login-beta", "stealCancel", { loginId: "login-from-alpha" }),
		).rejects.toThrow(/not owned by plugin/i);
		expect(submittedIds).toEqual([]);
		expect(cancelledIds).toEqual([]);

		// 停用 alpha 时自动取消其未完成登录
		await host.setPluginEnabled("login-alpha", false);
		expect(cancelledIds).toEqual(["login-from-alpha"]);
		await host.close();
	});

	it("本地直挂插件热重载时保留上一轮 badge", async () => {
		const pluginsDir = await makeTempDir("facet-plugins-badge-");
		const localDir = await makeTempDir("facet-local-badge-");
		await writeFile(
			join(localDir, "facet-plugin.json"),
			JSON.stringify({ id: "badge-demo", name: "Badge Demo", version: "0.1.0", entry: "./server.mjs" }),
			"utf8",
		);
		await writeFile(
			join(localDir, "server.mjs"),
			`export function activate(ctx) { ctx.setBadge({ count: 3, tone: "warn" }); }`,
			"utf8",
		);
		const host = new PluginHost({ pluginsDir, onChanged: () => {} });
		await host.start();
		await host.installPlugin(localDir);
		expect(host.listPlugins()[0]?.badge).toEqual({ count: 3, tone: "warn" });

		// 新版本 activate 不再主动调 setBadge，热重载后保留上一轮 badge
		await writeFile(join(localDir, "server.mjs"), `export function activate() {}`, "utf8");
		const updated = await host.updatePlugin("badge-demo");
		expect(updated.plugin?.badge).toEqual({ count: 3, tone: "warn" });
		await host.close();
	});
});
