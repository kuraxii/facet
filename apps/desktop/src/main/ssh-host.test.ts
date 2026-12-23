/**
 * SSH 连接与远端 `~/.facet-server` 安装升级的测试。
 *
 * 用假 SSH 客户端离线覆盖：目标解析、ssh_config、密码/私钥认证、同级桌面端存活拒连、
 * 残留桌面死 socket 忽略、同版本直连复用、缺失版本上传安装、旧版本平滑重启升级与异构平台拒连。
 */
import { Readable } from "node:stream";
import type { ConnectConfig } from "ssh2";
import { describe, expect, it } from "vitest";
import type { RemoteInstallStage, RemoteServerManifest } from "./remote-install.ts";
import {
	isSshTarget,
	matchSshConfig,
	parseSshConfig,
	parseSshTarget,
	type SshClientLike,
	SshHosts,
	sshTargetLabel,
} from "./ssh-host.ts";

const LOCAL_MANIFEST: RemoteServerManifest = {
	buildId: "0.4.0-802b1ef",
	platform: "linux",
	arch: "x64",
	targets: ["linux-x64"],
};

function probeText(overrides: Partial<Record<string, string>> = {}): string {
	const fields: Record<string, string> = {
		OS: "Linux",
		ARCH: "x86_64",
		DESKTOP_PID_ALIVE: "0",
		DESKTOP_SOCKET: "",
		SERVER_SOCKET: "/run/user/1000/facet-server/facet-server.sock",
		SERVER_SOCKET_EXISTS: "1",
		RUNNING_VERSION: LOCAL_MANIFEST.buildId,
		RUNNING_PID_ALIVE: "1",
		VERSION_INSTALLED: "1",
		...overrides,
	};
	return `${Object.entries(fields)
		.map(([key, value]) => `${key}=${value}`)
		.join("\n")}\n`;
}

describe("parseSshTarget", () => {
	it("user@host、带端口与 ssh:// 前缀都认", () => {
		expect(parseSshTarget("dev@laptop")).toEqual({ user: "dev", host: "laptop", port: 22 });
		expect(parseSshTarget("dev@laptop:2222")).toEqual({ user: "dev", host: "laptop", port: 2222 });
		expect(parseSshTarget("ssh://dev@10.0.0.2:2200")).toEqual({ user: "dev", host: "10.0.0.2", port: 2200 });
		expect(parseSshTarget("laptop")).toEqual({ user: undefined, host: "laptop", port: 22 });
		expect(parseSshTarget("[::1]:2200")).toEqual({ user: undefined, host: "::1", port: 2200 });
	});

	it("写错的给 undefined", () => {
		expect(parseSshTarget("")).toBeUndefined();
		expect(parseSshTarget("主机")).toBeUndefined();
		expect(parseSshTarget("dev@laptop:70000")).toBeUndefined();
		expect(parseSshTarget("dev@a/b")).toBeUndefined();
	});

	it("isSshTarget 只认前缀，label 去掉前缀", () => {
		expect(isSshTarget("ssh://dev@laptop")).toBe(true);
		expect(isSshTarget("laptop:6767")).toBe(false);
		expect(sshTargetLabel({ user: "dev", host: "laptop", port: 2222 })).toBe("dev@laptop:2222");
		expect(sshTargetLabel({ user: undefined, host: "laptop", port: 22 })).toBe("laptop");
	});
});

describe("ssh_config", () => {
	const text = `
Host dev
  HostName 10.0.0.2
  User deploy
  Port 2222
  IdentityFile ~/.ssh/id_dev

Host *
  User default
`;

	it("按 Host 块收字段，HostName 覆盖连接地址", () => {
		const config = parseSshConfig(text);
		expect(matchSshConfig(config, "dev")).toEqual({
			hostName: "10.0.0.2",
			user: "deploy",
			port: 2222,
			identityFiles: [expect.stringContaining("/.ssh/id_dev")],
		});
	});

	it("通配块兜底", () => {
		expect(matchSshConfig(parseSshConfig(text), "别的机器")?.user).toBe("default");
	});
});

describe("SshHosts", () => {
	interface FakeRecord {
		paths?: string[];
		scripts?: string[];
		uploads?: string[];
		config?: ConnectConfig;
		closed?: boolean;
	}

	/** 假 SSH 连接：脚本输出、上传结果与 socket 可连性由用例控制。 */
	function fakeClient(
		options: {
			outputs?: (string | Error)[];
			uploadError?: Error;
			openable?: string[];
			openFailTimes?: Map<string, number>;
		},
		record: FakeRecord,
	) {
		return async (config: ConnectConfig): Promise<SshClientLike> => {
			record.config = config;
			record.paths = [];
			record.scripts = [];
			record.uploads = [];
			record.closed = false;
			return {
				run: async (script) => {
					record.scripts?.push(script);
					const next = options.outputs?.shift();
					if (next instanceof Error) {
						throw next;
					}
					return next ?? "";
				},
				upload: async (command, stream) => {
					record.uploads?.push(command);
					// 消费完测试流，模拟真实管道传输
					for await (const _chunk of stream) {
						// no-op
					}
					if (options.uploadError !== undefined) {
						throw options.uploadError;
					}
				},
				openStreamLocal: async (path) => {
					record.paths?.push(path);
					const remainingFails = options.openFailTimes?.get(path) ?? 0;
					if (remainingFails > 0) {
						options.openFailTimes?.set(path, remainingFails - 1);
						throw new Error(`connect ENOENT ${path}`);
					}
					if (options.openable !== undefined && !options.openable.includes(path)) {
						throw new Error(`connect ECONNREFUSED ${path}`);
					}
					return emptyStream();
				},
				close: () => {
					record.closed = true;
				},
			};
		};
	}

	const read = async (path: string): Promise<string | undefined> => {
		if (path.endsWith(".ssh/config")) {
			return "Host laptop\n  User dev\n  HostName 10.0.0.9\n";
		}
		return undefined;
	};

	const fakeArchive = () => ({
		stream: Readable.from([Buffer.from("fake-tar-gz")]),
		done: Promise.resolve(),
		abort: () => {},
	});

	function createHosts(
		options: Parameters<typeof fakeClient>[0],
		record: FakeRecord = {},
		extra: Partial<ConstructorParameters<typeof SshHosts>[0]> = {},
	): SshHosts {
		return new SshHosts({
			home: "/home/u",
			env: { SSH_AUTH_SOCK: "/tmp/agent.sock" },
			readLocalFile: read,
			localServerDir: "/opt/Facet/resources/server",
			readServerManifest: async () => LOCAL_MANIFEST,
			createServerArchive: fakeArchive,
			socketWaitMs: 200,
			socketPollMs: 10,
			connect: fakeClient(options, record),
			...extra,
		});
	}

	it("远端已运行同版本 facet-server 时直接复用连接，不重复上传或重启", async () => {
		const record: FakeRecord = {};
		const stages: RemoteInstallStage[] = [];
		const hosts = createHosts(
			{
				outputs: [probeText()],
				openable: ["/run/user/1000/facet-server/facet-server.sock"],
			},
			record,
		);
		const result = await hosts.open("ssh://dev@laptop", undefined, {
			onProgress: (stage) => stages.push(stage),
		});
		expect(result.address).toBe("/run/user/1000/facet-server/facet-server.sock");
		expect(record.uploads).toEqual([]);
		expect(record.scripts).toHaveLength(1);
		expect(stages).toEqual(["probing"]);
	});

	it("检测到远端同级桌面端 PID 存活时提示并拒绝连接", async () => {
		const record: FakeRecord = {};
		const hosts = createHosts({ outputs: [probeText({ DESKTOP_PID_ALIVE: "1" })] }, record);
		await expect(hosts.open("ssh://dev@laptop")).rejects.toMatchObject({
			code: "desktop_running",
		});
		expect(record.closed).toBe(true);
		expect(record.uploads).toEqual([]);
	});

	it("桌面端 PID 文件不存在但桌面端 facet.sock 实际在监听时同样拒绝连接", async () => {
		const record: FakeRecord = {};
		const hosts = createHosts(
			{
				outputs: [
					probeText({
						DESKTOP_PID_ALIVE: "0",
						DESKTOP_SOCKET: "/run/user/1000/facet/facet.sock",
					}),
				],
				openable: ["/run/user/1000/facet/facet.sock"],
			},
			record,
		);
		await expect(hosts.open("ssh://dev@laptop")).rejects.toMatchObject({
			code: "desktop_running",
		});
		expect(record.paths).toEqual(["/run/user/1000/facet/facet.sock"]);
		expect(record.closed).toBe(true);
	});

	it("桌面端残留死 socket（试连失败）时不误报，照常连接远端 server", async () => {
		const record: FakeRecord = {};
		const hosts = createHosts(
			{
				outputs: [
					probeText({
						DESKTOP_PID_ALIVE: "0",
						DESKTOP_SOCKET: "/run/user/1000/facet/facet.sock",
					}),
				],
				// 只有 server socket 可连，桌面端 socket 试连抛 ECONNREFUSED
				openable: ["/run/user/1000/facet-server/facet-server.sock"],
			},
			record,
		);
		const result = await hosts.open("ssh://dev@laptop");
		expect(result.address).toBe("/run/user/1000/facet-server/facet-server.sock");
		expect(record.paths).toEqual([
			"/run/user/1000/facet/facet.sock",
			"/run/user/1000/facet-server/facet-server.sock",
		]);
	});

	it("远端未安装目标版本时自动上传安装、启动并等待 socket 就绪", async () => {
		const record: FakeRecord = {};
		const stages: RemoteInstallStage[] = [];
		const sock = "/home/dev/.facet-server/run/facet-server.sock";
		const hosts = createHosts(
			{
				outputs: [
					probeText({
						SERVER_SOCKET: sock,
						SERVER_SOCKET_EXISTS: "0",
						RUNNING_VERSION: "0.3.9-old1234",
						RUNNING_PID_ALIVE: "1",
						VERSION_INSTALLED: "0",
					}),
					`SERVER_SOCKET=${sock}\n`,
				],
				openable: [sock],
				openFailTimes: new Map([[sock, 1]]),
			},
			record,
		);
		const result = await hosts.open("ssh://dev@laptop", undefined, {
			onProgress: (stage) => stages.push(stage),
		});
		expect(result.address).toBe(sock);
		expect(stages).toEqual(["probing", "installing", "starting"]);
		expect(record.uploads).toHaveLength(1);
		expect(record.uploads?.[0]).toContain(".facet-server/bin");
		expect(record.uploads?.[0]).toContain(LOCAL_MANIFEST.buildId);
		expect(record.scripts).toHaveLength(2);
		expect(record.scripts?.[1]).toContain("kill -TERM");
		expect(record.scripts?.[1]).toContain('export FACET_HOME="$data_dir"');
	});

	it("远端平台或架构与本机 server 产物不一致时拒绝安装并说明平台差异", async () => {
		const record: FakeRecord = {};
		const hosts = createHosts(
			{
				outputs: [
					probeText({
						OS: "Linux",
						ARCH: "aarch64",
						RUNNING_PID_ALIVE: "0",
						SERVER_SOCKET_EXISTS: "0",
						VERSION_INSTALLED: "0",
					}),
				],
			},
			record,
		);
		await expect(hosts.open("ssh://dev@laptop")).rejects.toMatchObject({
			code: "unsupported_platform",
			message: expect.stringContaining("linux/arm64"),
		});
		expect(record.uploads).toEqual([]);
		expect(record.closed).toBe(true);
	});

	it("内嵌多架构 targets 时允许跨平台/跨架构自动安装并传入目标平台", async () => {
		const record: FakeRecord = {};
		const sock = "/run/user/1000/facet-server/facet-server.sock";
		let requestedTarget: { platform: string; arch: string } | undefined;
		const hosts = createHosts(
			{
				outputs: [
					probeText({
						OS: "Linux",
						ARCH: "aarch64",
						RUNNING_PID_ALIVE: "0",
						SERVER_SOCKET_EXISTS: "0",
						VERSION_INSTALLED: "0",
					}),
					`SERVER_SOCKET=${sock}\n`,
				],
				openable: [sock],
			},
			record,
			{
				readServerManifest: async () => ({
					buildId: "0.4.0-802b1ef",
					platform: "win32",
					arch: "x64",
					targets: ["linux-arm64", "linux-x64", "win32-x64"],
				}),
				createServerArchive: (_dir, target) => {
					requestedTarget = target;
					return fakeArchive();
				},
			},
		);

		const result = await hosts.open("ssh://dev@armbox");
		expect(result.address).toBe(sock);
		expect(requestedTarget).toEqual({ platform: "linux", arch: "arm64" });
		expect(record.uploads).toHaveLength(1);
	});

	it("开发版桌面端使用独立的 .facet-server-dev 与 .facet-dev 契约", async () => {
		const record: FakeRecord = {};
		const devSock = "/run/user/1000/facet-server/facet-server-dev.sock";
		const hosts = createHosts(
			{
				outputs: [probeText({ SERVER_SOCKET: devSock })],
				openable: [devSock],
			},
			record,
			{ isDev: true },
		);
		const result = await hosts.open("ssh://dev@laptop");
		expect(result.address).toBe(devSock);
		expect(record.scripts?.[0]).toContain(".facet-server-dev");
		expect(record.scripts?.[0]).toContain(".facet-dev/host/desktop.pid");
	});

	it("本机缺少 server 产物时返回 no_local_server", async () => {
		const record: FakeRecord = {};
		const hosts = createHosts({}, record, {
			readServerManifest: async () => undefined,
		});
		await expect(hosts.open("ssh://dev@laptop")).rejects.toMatchObject({
			code: "no_local_server",
		});
		expect(record.closed).toBe(true);
	});

	it("拉起来但等不到 socket 就绪时说明等了多久", async () => {
		const hosts = createHosts({
			outputs: [
				probeText({
					RUNNING_PID_ALIVE: "0",
					SERVER_SOCKET_EXISTS: "0",
					VERSION_INSTALLED: "1",
				}),
				"SERVER_SOCKET=/run/user/1000/facet-server/facet-server.sock\n",
			],
			openable: [],
		});
		await expect(hosts.open("ssh://dev@laptop")).rejects.toMatchObject({
			code: "no_socket",
			message: expect.stringContaining("did not accept connections"),
		});
	});

	it("查状态的脚本本身跑不起来时说明原因", async () => {
		const hosts = createHosts({
			outputs: [new Error("/bin/sh: not found")],
		});
		await expect(hosts.open("ssh://dev@laptop")).rejects.toMatchObject({
			code: "no_socket",
			message: expect.stringContaining("Could not inspect remote host"),
		});
	});

	it("没有 ssh-agent 也没有私钥时要求输密码", async () => {
		const hosts = createHosts(
			{ outputs: [probeText()] },
			{},
			{ env: {}, readLocalFile: async () => undefined },
		);
		await expect(hosts.open("ssh://dev@laptop")).rejects.toMatchObject({ code: "need_password" });
	});

	it("给了密码就按密码登录，不再读私钥", async () => {
		const record: FakeRecord = {};
		const hosts = createHosts(
			{
				outputs: [probeText()],
				openable: ["/run/user/1000/facet-server/facet-server.sock"],
			},
			record,
			{ env: {}, readLocalFile: async () => undefined },
		);
		await hosts.open("ssh://root@10.1.10.152", "root");
		expect(record.config?.password).toBe("root");
		expect(record.config?.tryKeyboard).toBe(true);
		expect(record.config?.privateKey).toBeUndefined();
	});

	it("密码被拒时还要求密码，并说明是密码不对", async () => {
		const hosts = new SshHosts({
			home: "/home/u",
			env: {},
			readLocalFile: async () => undefined,
			connect: async () => {
				throw Object.assign(new Error("All configured authentication methods failed"), {
					level: "client-authentication",
				});
			},
		});
		await expect(hosts.open("ssh://root@10.1.10.152", "错的")).rejects.toMatchObject({
			code: "need_password",
			message: expect.stringContaining("Incorrect password"),
		});
	});

	it("私钥被拒时也转成要密码", async () => {
		const hosts = new SshHosts({
			home: "/home/u",
			env: { SSH_AUTH_SOCK: "/tmp/agent.sock" },
			readLocalFile: read,
			connect: async () => {
				throw Object.assign(new Error("All configured authentication methods failed"), {
					level: "client-authentication",
				});
			},
		});
		await expect(hosts.open("ssh://dev@laptop")).rejects.toMatchObject({ code: "need_password" });
	});
});

/** 一条什么都不做的字节流。 */
function emptyStream() {
	return {
		write: () => {},
		onData: () => () => {},
		onClose: () => () => {},
		close: () => {},
	};
}
