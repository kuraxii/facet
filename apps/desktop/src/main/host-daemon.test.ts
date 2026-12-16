import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	findRunningHost,
	HostDaemon,
	hostSocketPath,
	isProcessAlive,
	pruneAndRecordCrash,
	readDiscoveryFile,
	resolveAgentDir,
	resolveDataDir,
	socketFileName,
} from "./host-daemon.ts";

const created: string[] = [];

async function tempDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "facet-daemon-"));
	created.push(dir);
	return dir;
}

afterEach(async () => {
	await Promise.all(created.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("readDiscoveryFile", () => {
	it("读出 unix socket、令牌、标识与进程", () => {
		const text = JSON.stringify({
			schemaVersion: 2,
			endpoint: { transport: "unix", path: "/run/user/1000/facet/facet.sock" },
			token: "令牌",
			hostId: "abc",
			agentDir: "/home/u/.pi/agent-dev",
			pid: 4242,
			startedAt: 1,
		});
		expect(readDiscoveryFile(text)).toEqual({
			schemaVersion: 2,
			endpoint: { transport: "unix", path: "/run/user/1000/facet/facet.sock" },
			token: "令牌",
			hostId: "abc",
			agentDir: "/home/u/.pi/agent-dev",
			pid: 4242,
			startedAt: 1,
		});
	});

	it("TCP 端点同样认", () => {
		const text = JSON.stringify({
			endpoint: { transport: "tcp", url: "ws://127.0.0.1:4319/endpoint" },
			pid: 1,
		});
		expect(readDiscoveryFile(text)?.endpoint).toEqual({
			transport: "tcp",
			url: "ws://127.0.0.1:4319/endpoint",
		});
	});

	it("不是 JSON、缺端点、进程标识不是正整数时都不要", () => {
		expect(readDiscoveryFile("{")).toBeUndefined();
		expect(readDiscoveryFile("[]")).toBeUndefined();
		expect(readDiscoveryFile(JSON.stringify({ pid: 1 }))).toBeUndefined();
		expect(
			readDiscoveryFile(JSON.stringify({ endpoint: { transport: "tcp", url: "x" }, pid: 0 })),
		).toBeUndefined();
		expect(
			readDiscoveryFile(JSON.stringify({ endpoint: { transport: "tcp", url: "x" }, pid: 1.5 })),
		).toBeUndefined();
		expect(readDiscoveryFile(JSON.stringify({ endpoint: { transport: "pipe" }, pid: 1 }))).toBeUndefined();
	});
});

describe("resolveDataDir", () => {
	it("显式给出 FACET_DATA_DIR 时用它", () => {
		expect(resolveDataDir({ FACET_DATA_DIR: "/data/facet", FACET_HOME: "/custom" })).toBe("/data/facet");
	});

	it("开发实例落到 ~/.facet-dev/host，发布实例落到 ~/.facet/host", () => {
		expect(resolveDataDir({}, { isDev: true })).toBe(join(homedir(), ".facet-dev", "host"));
		expect(resolveDataDir({})).toBe(join(homedir(), ".facet", "host"));
	});

	it("socket 优先落在运行目录，没有时落在数据目录", () => {
		expect(
			hostSocketPath(
				"/data/facet-dev",
				"/data/facet-dev/host",
				{ XDG_RUNTIME_DIR: "/run/user/1000" },
				"linux",
			),
		).toBe(join("/run/user/1000", "facet", "facet-dev.sock"));
		expect(hostSocketPath("/data/facet-dev", "/data/facet-dev/host", {}, "linux")).toBe(
			join("/data/facet-dev/host", "facet-dev.sock"),
		);
	});

	it("隐藏目录的基名去掉前导点：发布实例得到 facet.sock，开发实例得到 facet-dev.sock", () => {
		expect(socketFileName("/home/u/.facet")).toBe("facet.sock");
		expect(socketFileName("/home/u/.facet-dev")).toBe("facet-dev.sock");
		expect(socketFileName("/")).toBe("facet.sock");
	});

	it("Windows 上改用具名管道，与主机侧算出同一个名字", () => {
		// 摘要与 apps/server/src/config.ts 的 defaultSocketPath 一致：两边算出同一个管道名才连得上
		expect(hostSocketPath("/data/facet", "/data/facet", {}, "win32")).toBe("\\\\.\\pipe\\facet-252272ec9bcb");
		expect(
			hostSocketPath("/data/facet-dev", "/data/facet-dev", { XDG_RUNTIME_DIR: "/run/user/1000" }, "win32"),
		).toBe("\\\\.\\pipe\\facet-80d4e7bdd3a2");
	});

	it("支持 FACET_HOME 与 FACET_DEV_HOME 覆盖", () => {
		expect(resolveDataDir({ FACET_HOME: "/custom" })).toBe(join(resolve("/custom"), "host"));
		expect(resolveDataDir({ FACET_DEV_HOME: "/custom-dev" }, { isDev: true })).toBe(
			join(resolve("/custom-dev"), "host"),
		);
	});
});

describe("resolveAgentDir", () => {
	it("发布版落到 ~/.facet/pi，也认 FACET_AGENT_DIR", () => {
		expect(resolveAgentDir({})).toBe(join(homedir(), ".facet", "pi"));
		expect(resolveAgentDir({ FACET_AGENT_DIR: "/data/agent" })).toBe("/data/agent");
	});

	it("开发态落到 ~/.facet-dev/pi，只认 FACET_DEV_AGENT_DIR，继承来的真实目录不参与", () => {
		expect(resolveAgentDir({}, { isDev: true })).toBe(join(homedir(), ".facet-dev", "pi"));
		expect(resolveAgentDir({ FACET_DEV_AGENT_DIR: "/data/agent-dev" }, { isDev: true })).toBe(
			"/data/agent-dev",
		);
		// facet 自带的终端与 pi 的 shell 都会带上这两个变量，指向真实目录
		expect(
			resolveAgentDir(
				{ FACET_AGENT_DIR: "/data/agent", PI_CODING_AGENT_DIR: "/data/agent" },
				{ isDev: true },
			),
		).toBe(join(homedir(), ".facet-dev", "pi"));
	});
});

describe("findRunningHost", () => {
	it("固定路径上的 socket 握手通过时返回主机", async () => {
		const facetHome = await tempDir();
		const dataDir = await tempDir();
		const expected = hostSocketPath(facetHome, dataDir);
		const found = await findRunningHost({
			facetHome,
			dataDir,
			probe: async (host) => host.path === expected,
		});
		expect(found?.path).toBe(expected);
	});

	it("握手不通时按没有主机处理", async () => {
		const facetHome = await tempDir();
		expect(
			await findRunningHost({ facetHome, dataDir: await tempDir(), probe: async () => false }),
		).toBeUndefined();
	});

	it("发现文件不影响判断：它是排障用的，连不上就是没开", async () => {
		const facetHome = await tempDir();
		const dataDir = await tempDir();
		await writeFile(
			join(dataDir, "endpoint.json"),
			JSON.stringify({
				endpoint: { transport: "unix", path: "/tmp/host.sock" },
				hostId: "h",
				pid: process.pid,
			}),
		);
		expect(await findRunningHost({ facetHome, dataDir, probe: async () => false })).toBeUndefined();
	});
});

describe("isProcessAlive", () => {
	it("自己肯定活着，不存在的进程不在", () => {
		expect(isProcessAlive(process.pid)).toBe(true);
		expect(isProcessAlive(999_999)).toBe(false);
	});
});

describe("pruneAndRecordCrash", () => {
	it("保留时间窗口内的崩溃记录并剔除已过期时间点", () => {
		expect(pruneAndRecordCrash([1_000, 30_000, 59_000], 61_000, 60_000)).toEqual([30_000, 59_000, 61_000]);
	});
});

interface FakeChild extends ChildProcess {
	emitExit: (code: number | null, signal?: NodeJS.Signals | null) => void;
}

function createFakeChild(pid: number): FakeChild {
	const emitter = new EventEmitter() as FakeChild;
	const stdin = new PassThrough();
	Object.assign(emitter, {
		pid,
		stdin,
		exitCode: null,
		signalCode: null,
		emitExit(code: number | null, signal: NodeJS.Signals | null = null) {
			(emitter as { exitCode: number | null }).exitCode = code;
			(emitter as { signalCode: NodeJS.Signals | null }).signalCode = signal;
			emitter.emit("exit", code, signal);
		},
	});
	return emitter;
}

describe("HostDaemon 生命周期托管与崩溃熔断", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("stop 通过 stdin 写入 stop\\n 优雅停机且不触发异常退出重连", async () => {
		const facetHome = await tempDir();
		const dataDir = await tempDir();
		const spawned: FakeChild[] = [];
		const stdinChunks: string[] = [];
		const spawnArgs: Array<{ detached?: boolean; stdio?: unknown; env?: NodeJS.ProcessEnv }> = [];
		const onExit = vi.fn();

		const daemon = new HostDaemon({
			command: "node",
			args: ["server.mjs"],
			facetHome,
			dataDir,
			onReady: () => {},
			onExit,
			log: () => {},
			probe: async () => false,
			openLogFd: () => "ignore",
			spawnProcess: (_cmd, _args, opts) => {
				spawnArgs.push({ detached: opts.detached, stdio: opts.stdio, env: opts.env });
				const child = createFakeChild(1001 + spawned.length);
				child.stdin?.on("data", (chunk: Buffer | string) => stdinChunks.push(String(chunk)));
				spawned.push(child);
				return child;
			},
		});

		daemon.start();
		expect(spawned).toHaveLength(1);
		expect(spawnArgs[0]?.detached).toBe(false);
		expect(spawnArgs[0]?.env?.FACET_PARENT_STDIN).toBe("1");
		expect(Array.isArray(spawnArgs[0]?.stdio) ? spawnArgs[0].stdio[0] : undefined).toBe("pipe");

		const stopTask = daemon.stop();
		expect(stdinChunks.join("")).toBe("stop\n");
		spawned[0]?.emitExit(0);
		await stopTask;

		expect(daemon.isRunning).toBe(false);
		expect(onExit).not.toHaveBeenCalled();
	});

	it("stop 超时后兜底调用强杀并结束等待", async () => {
		vi.useFakeTimers();
		const facetHome = await tempDir();
		const dataDir = await tempDir();
		const forceKill = vi.fn();
		const daemon = new HostDaemon({
			command: "node",
			args: ["server.mjs"],
			facetHome,
			dataDir,
			onReady: () => {},
			onExit: () => {},
			log: () => {},
			probe: async () => false,
			openLogFd: () => "ignore",
			forceKillProcess: forceKill,
			stopGraceMs: 500,
			spawnProcess: () => createFakeChild(2001),
		});

		daemon.start();
		const stopTask = daemon.stop();
		await vi.advanceTimersByTimeAsync(500);
		await stopTask;

		expect(forceKill).toHaveBeenCalledTimes(1);
		expect(daemon.isRunning).toBe(false);
	});

	it("短时间内连续异常崩溃达到上限后触发熔断，手动 restart 可重置恢复", async () => {
		vi.useFakeTimers();
		const facetHome = await tempDir();
		const dataDir = await tempDir();
		const children: FakeChild[] = [];
		const onExit = vi.fn();
		let now = 1_000;

		const daemon = new HostDaemon({
			command: "node",
			args: ["server.mjs"],
			facetHome,
			dataDir,
			onReady: () => {},
			onExit,
			log: () => {},
			probe: async () => false,
			openLogFd: () => "ignore",
			now: () => now,
			crashWindowMs: 60_000,
			maxCrashesInWindow: 3,
			spawnProcess: () => {
				const child = createFakeChild(3000 + children.length);
				children.push(child);
				return child;
			},
		});

		daemon.start();
		// 第 1 次与第 2 次崩溃仍安排自动重启
		children[0]?.emitExit(1);
		expect(onExit).toHaveBeenLastCalledWith(1, true);
		await vi.advanceTimersByTimeAsync(200);
		expect(children).toHaveLength(2);

		now += 500;
		children[1]?.emitExit(1);
		expect(onExit).toHaveBeenLastCalledWith(1, true);
		await vi.advanceTimersByTimeAsync(500);
		expect(children).toHaveLength(3);

		// 第 3 次命中窗口上限（3 次）触发熔断，不再重启
		now += 500;
		children[2]?.emitExit(1);
		expect(onExit).toHaveBeenLastCalledWith(1, false);
		await vi.advanceTimersByTimeAsync(20_000);
		expect(children).toHaveLength(3);
		expect(daemon.isRunning).toBe(false);

		// 手动 restart 清零熔断后重新拉起
		daemon.restart();
		expect(children).toHaveLength(4);
		expect(daemon.isRunning).toBe(true);
		const stopTask = daemon.stop();
		children[3]?.emitExit(0);
		await stopTask;
	});
});
