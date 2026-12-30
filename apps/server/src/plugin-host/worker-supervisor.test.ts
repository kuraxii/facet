import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AcpAgentRuntime } from "@facet/agent";
import { afterEach, describe, expect, it } from "vitest";
import { PluginHost } from "../plugin-host.ts";

const cleanupDirs: string[] = [];
const cleanupHosts: PluginHost[] = [];

afterEach(async () => {
	for (const host of cleanupHosts.splice(0)) {
		await host.close();
	}
	for (const dir of cleanupDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

function createPluginFixture(
	root: string,
	id: string,
	scriptLines: string[],
	permissions: string[] = [],
): string {
	const dir = join(root, id);
	mkdirSync(dir, { recursive: true });
	writeFileSync(
		join(dir, "facet-plugin.json"),
		JSON.stringify({
			id,
			name: id,
			version: "1.0.0",
			description: "Worker test plugin",
			entry: "./index.mjs",
			permissions,
		}),
	);
	writeFileSync(join(dir, "index.mjs"), scriptLines.join("\n"));
	return dir;
}

async function waitUntil(predicate: () => boolean | Promise<boolean>, timeoutMs = 8000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (await predicate()) {
			return;
		}
		await new Promise((resolve) => setTimeout(resolve, 40));
	}
	throw new Error("Timed out waiting for condition");
}

describe("PluginHost multi-process isolation & supervision", () => {
	it("runs plugins in a separate Node child process and auto-recovers after a crash", async () => {
		const root = mkdtempSync(join(tmpdir(), "facet-worker-recover-"));
		cleanupDirs.push(root);
		const pluginsDir = join(root, "plugins");
		const pluginDir = createPluginFixture(root, "crashy", [
			"export async function activate(ctx) {",
			"  ctx.registerRpc('whoami', () => ({ pid: process.pid }));",
			"  ctx.registerRpc('boom', () => {",
			"    setTimeout(() => process.exit(1), 10);",
			"    return { exiting: true };",
			"  });",
			"}",
		]);

		const host = new PluginHost({
			pluginsDir,
			onChanged: () => {},
			workerOptions: {
				heartbeatIntervalMs: 0,
				backoffMs: [80, 160],
				maxCrashesInWindow: 3,
			},
		});
		cleanupHosts.push(host);
		await host.start();
		await host.installPlugin(pluginDir);

		const first = (await host.invokePluginRpc("crashy", "whoami", {})) as { pid: number };
		expect(first.pid).not.toBe(process.pid);
		expect(host.getWorkerStatus().state).toBe("ready");

		// 触发子进程崩溃
		await host.invokePluginRpc("crashy", "boom", {});

		// 等待管制器自动拉起并完成插件重新激活
		let second: { pid: number } | undefined;
		await waitUntil(async () => {
			const status = host.getWorkerStatus();
			if (status.state !== "ready" || status.restartCount < 1) {
				return false;
			}
			try {
				second = (await host.invokePluginRpc("crashy", "whoami", {})) as { pid: number };
				return true;
			} catch {
				return false;
			}
		});

		expect(second).toBeDefined();
		expect(second?.pid).not.toBe(process.pid);
		expect(second?.pid).not.toBe(first.pid);
	});

	it("trips circuit breaker after repeated crashes within window", async () => {
		const root = mkdtempSync(join(tmpdir(), "facet-worker-trip-"));
		cleanupDirs.push(root);
		const pluginsDir = join(root, "plugins");
		const pluginDir = createPluginFixture(root, "loop-crash", [
			"export async function activate(ctx) {",
			"  ctx.registerRpc('ping', () => ({ ok: true }));",
			"  ctx.registerRpc('boom', () => {",
			"    setTimeout(() => process.exit(2), 10);",
			"    return { ok: true };",
			"  });",
			"}",
		]);

		const host = new PluginHost({
			pluginsDir,
			onChanged: () => {},
			workerOptions: {
				heartbeatIntervalMs: 0,
				backoffMs: [50, 50],
				crashWindowMs: 60_000,
				maxCrashesInWindow: 2,
			},
		});
		cleanupHosts.push(host);
		await host.start();
		await host.installPlugin(pluginDir);

		// 第 1 次崩溃 → 自动重启并重新激活插件
		await host.invokePluginRpc("loop-crash", "boom", {});
		await waitUntil(async () => {
			if (host.getWorkerStatus().state !== "ready" || host.getWorkerStatus().restartCount !== 1) {
				return false;
			}
			try {
				await host.invokePluginRpc("loop-crash", "ping", {});
				return true;
			} catch {
				return false;
			}
		});

		// 第 2 次崩溃 → 达到熔断上限，状态变为 tripped 且插件标记 error
		await host.invokePluginRpc("loop-crash", "boom", {});
		await waitUntil(() => host.getWorkerStatus().state === "tripped");

		const summary = host.listPlugins().find((p) => p.id === "loop-crash");
		expect(summary?.status).toBe("error");
		expect(summary?.error).toContain("circuit breaker tripped");
	});

	it("runs external agent provider end-to-end inside plugin worker process (probe, login, draftConfig, prompt, streaming)", async () => {
		const root = mkdtempSync(join(tmpdir(), "facet-worker-agent-"));
		cleanupDirs.push(root);
		const pluginsDir = join(root, "plugins");
		const pluginDir = createPluginFixture(root, "custom-acp", [
			"export async function activate(ctx) {",
			"  await ctx.agents.registerProvider({",
			"    id: 'custom-agent',",
			"    name: 'Custom Agent',",
			"    icon: 'sparkles',",
			"    async probe() { return { available: true, binaryPath: '/plugin/custom-cli' }; },",
			"    async getDraftConfig() { return { configOptions: [{ id: 'model', name: 'Model', type: 'select', currentValue: 'v1', options: [{ value: 'v1', name: 'v1' }] }] }; },",
			"    async loginStart() { return { loginId: 'login-1', authUrl: 'https://auth.example/login' }; },",
			"    async loginSubmit(loginId, code) { return { available: loginId === 'login-1' && code === 'ok' }; },",
			"    async startSession({ sessionId, emit }) {",
			"      return {",
			"        externalSessionId: 'ext-' + sessionId,",
			"        async prompt(text) {",
			"          emit({",
			"            kind: 'entries',",
			"            entries: [{",
			"              kind: 'message',",
			"              id: 'e-1',",
			"              parentId: null,",
			"              timestamp: new Date().toISOString(),",
			"              message: { role: 'user', content: [{ type: 'text', text }], timestamp: Date.now() },",
			"            }],",
			"          });",
			"          emit({ kind: 'sessionEvent', event: { type: 'agent_start' } });",
			"          emit({ kind: 'sessionEvent', event: { type: 'agent_end' } });",
			"          return 'sent';",
			"        },",
			"        async abort() {},",
			"        async dispose() {},",
			"      };",
			"    },",
			"  });",
			"}",
		]);

		const acpRuntime = new AcpAgentRuntime({ agentDir: root });
		const unregistered: string[] = [];
		const host = new PluginHost({
			pluginsDir,
			acpRuntime,
			onAgentUnregistered: (id) => unregistered.push(id),
			onChanged: () => {},
			workerOptions: { heartbeatIntervalMs: 0 },
		});
		cleanupHosts.push(host);
		await host.start();
		await host.installPlugin(pluginDir);

		// 1. 探测与草稿配置均在插件子进程内执行
		expect(acpRuntime.hasAgent("custom-agent")).toBe(true);
		const probed = await acpRuntime.probeAgent("custom-agent");
		expect(probed.available).toBe(true);
		expect(probed.binaryPath).toBe("/plugin/custom-cli");

		const draft = await acpRuntime.getDraftConfig({ agentId: "custom-agent", cwd: root });
		expect(draft.configOptions[0]?.id).toBe("model");

		// 2. 登录流全在插件子进程内执行
		const login = await acpRuntime.loginStart("custom-agent");
		expect(login.authUrl).toBe("https://auth.example/login");
		const afterLogin = await acpRuntime.loginSubmit(login.loginId, "ok");
		expect(afterLogin.available).toBe(true);

		// 3. 创建会话并通过 IPC 驱动 prompt + 接收流式事件与条目
		const agent = acpRuntime.create({ agentId: "custom-agent", cwd: root });
		const receivedEvents: string[] = [];
		agent.subscribe((ev) => receivedEvents.push(ev.type));
		const disposition = await agent.prompt("hello plugin agent");
		expect(disposition).toBe("sent");
		expect(receivedEvents).toEqual(["agent_start", "agent_end"]);
		expect(agent.entryPage(undefined, 10).entries).toHaveLength(1);
		agent.dispose();

		// 4. 停用插件自动注销外部代理
		await host.setPluginEnabled("custom-acp", false);
		expect(acpRuntime.hasAgent("custom-agent")).toBe(false);
		expect(unregistered).toEqual(["custom-agent"]);
	});
});
