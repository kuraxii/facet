import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

		// 等待管制器自动拉起并重新激活插件
		await waitUntil(() => {
			const status = host.getWorkerStatus();
			const summary = host.listPlugins().find((p) => p.id === "crashy");
			return status.state === "ready" && status.restartCount >= 1 && summary?.status === "enabled";
		});

		const second = (await host.invokePluginRpc("crashy", "whoami", {})) as { pid: number };
		expect(second.pid).not.toBe(process.pid);
		expect(second.pid).not.toBe(first.pid);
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
});
