/**
 * 通过 SSH 连远程主机。
 *
 * 远程主机与远端可能存在的桌面端彻底隔离，安装在 `~/.facet-server`（开发版 `~/.facet-server-dev`）
 * 并监听独立的 unix socket；桌面用 SSH 协议的 streamlocal 转发直连该 socket，本地与远端都不开端口。
 *
 * 认证复用系统的 SSH 配置、ssh-agent 与 ~/.ssh 下的私钥，没有可用凭据时问一次密码。
 * 连接流程：探测远端平台与桌面端存活（检测到同级桌面端运行即拒连）→ 同构自动原子上传安装或升级 →
 * 启动并轮询直连远端 unix socket。
 */
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import type { StreamLike } from "@facet/transport";
import { Client, type ConnectConfig } from "ssh2";
import { infoLog, warnLog } from "./log.ts";
import {
	buildRemoteInstallCommand,
	buildRemoteProbeScript,
	buildRemoteStartScript,
	createServerArchiveStream,
	parseRemoteProbe,
	type RemoteInstallStage,
	type RemoteServerManifest,
	readLocalServerManifest,
	resolveRemoteLayout,
	supportsRemoteTarget,
} from "./remote-install.ts";
import type { ServerArchiveTarget } from "./server-archive.ts";

/** SSH 目标：用户名、主机与端口。 */
export interface SshTarget {
	/** 登录用户名 */
	user: string | undefined;
	/** 主机名或 IP */
	host: string;
	/** 端口，缺省 22 */
	port: number;
}

/** 目标写法的前缀。 */
const SSH_SCHEME = "ssh://";

/**
 * 解析 `user@host`、`user@host:port` 与 `ssh://user@host:port`。
 *
 * 只接受 ASCII；没有端口时按 22 处理。解析不出返回 undefined。
 */
export function parseSshTarget(input: string): SshTarget | undefined {
	let text = input.trim();
	if (/^[\x20-\x7e]+$/.test(text) === false || text.length === 0) {
		return undefined;
	}
	if (text.toLowerCase().startsWith(SSH_SCHEME)) {
		text = text.slice(SSH_SCHEME.length);
	}
	const at = text.lastIndexOf("@");
	const user = at > 0 ? text.slice(0, at) : undefined;
	const rest = at >= 0 ? text.slice(at + 1) : text;
	// IPv6 写法带方括号，端口在方括号之后
	const bracketed = /^\[([^\]]+)\](?::(\d+))?$/.exec(rest);
	const plain = /^([^:\s/]+)(?::(\d+))?$/.exec(rest);
	const matched = bracketed ?? plain;
	if (matched === null) {
		return undefined;
	}
	const host = matched[1] as string;
	const port = matched[2] === undefined ? 22 : Number(matched[2]);
	if (!Number.isInteger(port) || port <= 0 || port > 65_535) {
		return undefined;
	}
	return { user, host, port };
}

/** 这个目标写法是否指 SSH 主机。 */
export function isSshTarget(text: string): boolean {
	return text.toLowerCase().startsWith(SSH_SCHEME);
}

/** 目标给人看的写法。 */
export function sshTargetLabel(target: SshTarget): string {
	const host = target.port === 22 ? target.host : `${target.host}:${target.port}`;
	return target.user === undefined ? host : `${target.user}@${host}`;
}

/** 一条 SSH 配置记录里我们用得上的字段。 */
export interface SshHostConfig {
	/** 真正的连接地址 */
	hostName: string | undefined;
	/** 登录用户名 */
	user: string | undefined;
	/** 端口 */
	port: number | undefined;
	/** 私钥路径 */
	identityFiles: string[];
}

/**
 * 解析 ssh_config。
 *
 * 只认 Host 块里的 HostName、User、Port、IdentityFile，支持 `*` 通配；其余指令忽略。
 * 同一个字段后出现的覆盖先出现的，与 OpenSSH 一致。
 */
export function parseSshConfig(text: string): Map<string, SshHostConfig> {
	const result = new Map<string, SshHostConfig>();
	let patterns: string[] = [];
	const flush = (): void => {
		for (const pattern of patterns) {
			if (!result.has(pattern)) {
				result.set(pattern, { hostName: undefined, user: undefined, port: undefined, identityFiles: [] });
			}
		}
	};
	for (const raw of text.split("\n")) {
		const line = raw.trim();
		if (line.length === 0 || line.startsWith("#")) {
			continue;
		}
		const [rawKey, ...rest] = line.split(/\s+/);
		const value = rest.join(" ");
		if (value.length === 0 || rawKey === undefined) {
			continue;
		}
		const key = rawKey.toLowerCase();
		if (key === "host") {
			patterns = rest;
			flush();
			continue;
		}
		for (const pattern of patterns) {
			const entry = result.get(pattern);
			if (entry === undefined) {
				continue;
			}
			if (key === "hostname") {
				entry.hostName = value;
			} else if (key === "user") {
				entry.user = value;
			} else if (key === "port") {
				const port = Number(value);
				if (Number.isInteger(port) && port > 0 && port <= 65_535) {
					entry.port = port;
				}
			} else if (key === "identityfile") {
				entry.identityFiles.push(value.replace(/^~/, homedir()));
			}
		}
	}
	return result;
}

/** 按主机名挑一条配置：先精确匹配，再按通配符匹配。 */
export function matchSshConfig(config: Map<string, SshHostConfig>, host: string): SshHostConfig | undefined {
	const exact = config.get(host);
	if (exact !== undefined) {
		return exact;
	}
	for (const [pattern, entry] of config) {
		if (pattern.includes("*") && new RegExp(`^${pattern.replace(/\*/g, ".*")}$`).test(host)) {
			return entry;
		}
	}
	return undefined;
}

/** 远端常规脚本的超时，毫秒。 */
const RUN_TIMEOUT_MS = 15_000;

/** 远端上传并解压 server 产物的超时，毫秒。 */
const UPLOAD_TIMEOUT_MS = 120_000;

/** 从 `KEY=VALUE` 风格输出里取指定键的值。 */
function readKeyValue(text: string, key: string): string | undefined {
	const prefix = `${key}=`;
	for (const raw of text.split("\n")) {
		const line = raw.trim();
		if (line.startsWith(prefix)) {
			const value = line.slice(prefix.length).trim();
			return value.length > 0 ? value : undefined;
		}
	}
	return undefined;
}

/** 一条 SSH 连接上用到的动作。 */
export interface SshClientLike {
	/** 在远端把一段脚本喂给 `/bin/sh`，返回标准输出 */
	run(script: string): Promise<string>;
	/** 在远端执行一条命令并把本地字节流喂给其标准输入 */
	upload(command: string, stream: Readable): Promise<void>;
	/** 连接到远端的一个 unix socket */
	openStreamLocal(path: string): Promise<StreamLike>;
	/** 断开 */
	close(): void;
}

/** 建立 SSH 连接。测试里换成本地实现。 */
export type SshConnector = (config: ConnectConfig) => Promise<SshClientLike>;

export interface SshHostOptions {
	/** 连接超时，毫秒 */
	connectTimeoutMs?: number;
	/** 拉起远端主机后等 socket 出现的上限，毫秒 */
	socketWaitMs?: number;
	/** 轮询远端 socket 的间隔，毫秒 */
	socketPollMs?: number;
	/** 是否为开发版桌面端（决定使用 `.facet-server-dev` 与检测 `.facet-dev`） */
	isDev?: boolean;
	/** 本机随包 server 产物目录（打包后为 `resources/server`，开发态为 `dist-server`） */
	localServerDir?: string;
	/** 读取本机 server 清单，测试可注入 */
	readServerManifest?: (dir: string) => Promise<RemoteServerManifest | undefined>;
	/** 打包本机 server 目录为指定目标平台的 tar.gz 流，测试可注入 */
	createServerArchive?: (
		dir: string,
		target: ServerArchiveTarget,
		manifest: RemoteServerManifest,
	) => {
		stream: Readable;
		done: Promise<void>;
		abort: () => void;
	};
	/** 建立 SSH 连接，缺省用 ssh2 */
	connect?: SshConnector;
	/** 读本地文件，缺省用 fs */
	readLocalFile?: (path: string) => Promise<string | undefined>;
	/** 家目录 */
	home?: string;
	/** 环境变量，取 SSH_AUTH_SOCK 与 USER */
	env?: Record<string, string | undefined>;
}

/** 远端主机连不上时抛出的错误。code 供界面区分原因。 */
export class SshHostError extends Error {
	readonly code:
		| "no_target"
		| "no_known_host"
		/** 缺登录凭据或凭据被拒，界面据此问密码 */
		| "need_password"
		/** 远端正在运行同级 Facet 桌面端，为避免冲突拒绝连接 */
		| "desktop_running"
		/** 远端平台或架构与本机随包 server 产物不一致 */
		| "unsupported_platform"
		/** 本机缺少随包 server 产物，无法上传安装 */
		| "no_local_server"
		/** 远端上传或解压安装失败 */
		| "install_failed"
		/** 装了也拉不起来，或者 socket 一直不出现 */
		| "no_socket"
		| "connect_failed"
		| "forward_failed";

	constructor(code: SshHostError["code"], message: string) {
		super(message);
		this.name = "SshHostError";
		this.code = code;
	}
}

/** 单次 SSH 连接的附加回调。 */
export interface SshOpenOptions {
	/** 阶段进度回调（探测 / 安装 / 启动） */
	onProgress?: ((stage: RemoteInstallStage) => void) | undefined;
}

/**
 * 打开一条到远程主机的字节流。
 *
 * 先按 SSH 连上，探测远端平台、桌面端存活与 `~/.facet-server` 版本状态；如缺失或版本落后则
 * 流式上传本机 server 产物完成原子安装与平滑重启，最后通过 streamlocal 直连远端 unix socket。
 */
export class SshHosts {
	private readonly options: SshHostOptions;

	constructor(options: SshHostOptions = {}) {
		this.options = options;
	}

	/**
	 * 连到远程主机，返回字节流与远端 socket 路径。
	 *
	 * 给了 `password` 就按密码登录，否则用 ssh-agent 或 ~/.ssh 下的私钥；两者都没有、或
	 * 被服务器拒绝时抛 `need_password`，由界面问一次密码。密码只在调用方内存里留存在
	 * 本机，不写进任何清单。
	 */
	async open(
		targetText: string,
		password?: string,
		openOptions?: SshOpenOptions,
	): Promise<{
		stream: StreamLike;
		address: string;
	}> {
		const target = parseSshTarget(targetText);
		if (target === undefined) {
			throw new SshHostError("no_target", `Cannot parse host address: ${targetText}`);
		}
		const localHome = this.options.home ?? homedir();
		const env = this.options.env ?? process.env;
		const readLocal = this.options.readLocalFile ?? readOptionalFile;
		const config = matchSshConfig(
			parseSshConfig((await readLocal(join(localHome, ".ssh", "config"))) ?? ""),
			target.host,
		);
		const host = config?.hostName ?? target.host;
		const port = target.port === 22 ? (config?.port ?? 22) : target.port;
		const user = target.user ?? config?.user ?? env.USER ?? env.LOGNAME;
		const identityFiles = [
			...(config?.identityFiles ?? []),
			join(localHome, ".ssh", "id_ed25519"),
			join(localHome, ".ssh", "id_ecdsa"),
			join(localHome, ".ssh", "id_rsa"),
		];

		const build = async (): Promise<ConnectConfig> => {
			const login: ConnectConfig = {};
			if (password !== undefined && password.length > 0) {
				login.password = password;
				// 有的服务器只开 keyboard-interactive，ssh2 在 tryKeyboard 下会自动用这个密码回
				login.tryKeyboard = true;
			} else {
				const privateKey = await firstReadable(identityFiles, readLocal);
				const agent = env.SSH_AUTH_SOCK;
				if (privateKey === undefined && agent === undefined) {
					throw new SshHostError("need_password", `Login password required for ${sshTargetLabel(target)}`);
				}
				if (privateKey !== undefined) {
					login.privateKey = privateKey;
				}
				if (agent !== undefined) {
					login.agent = agent;
				}
			}
			return {
				host,
				port,
				...(user === undefined ? {} : { username: user }),
				...login,
				// 许多定制发行版或安全加固会改写 sshd banner，关闭 strictVendor 避免 ssh2 误判不支持 streamlocal
				strictVendor: false,
				readyTimeout: this.options.connectTimeoutMs ?? 10_000,
				// 连上之后可能长时间挂在后台（切到别的主机时这条通道仍然活着），
				// 空转的 SSH 会被 NAT 与防火墙静默回收；定期发保活包让路径维持住
				keepaliveInterval: 15_000,
				keepaliveCountMax: 3,
			};
		};

		const connector = this.options.connect ?? defaultConnector;
		const label = sshTargetLabel(target);
		const onProgress = openOptions?.onProgress;
		infoLog("ssh", "Connecting SSH host", { target: label });
		let client: SshClientLike;
		try {
			client = await connector(await build());
		} catch (error) {
			// 建连接之前就判定缺凭据的情况，理由已经写好了，别再包一层
			if (error instanceof SshHostError) {
				warnLog("ssh", "SSH connection blocked before connect", { target: label, code: error.code });
				throw error;
			}
			if (isAuthFailure(error)) {
				warnLog("ssh", "SSH authentication failed", { target: label });
				// 密码给过还被拒，就是密码不对；没给过就去问一次
				throw new SshHostError(
					"need_password",
					password === undefined || password.length === 0
						? `Login password required for ${sshTargetLabel(target)}`
						: `Incorrect password for ${sshTargetLabel(target)}`,
				);
			}
			warnLog("ssh", "SSH connection failed", { target: label, error });
			throw new SshHostError(
				"connect_failed",
				`Cannot connect to ${sshTargetLabel(target)}: ${messageOf(error)}`,
			);
		}

		const serverDir = this.options.localServerDir;
		const readManifest = this.options.readServerManifest ?? readLocalServerManifest;
		const manifest = serverDir === undefined ? undefined : await readManifest(serverDir);
		if (serverDir === undefined || manifest === undefined) {
			client.close();
			warnLog("ssh", "Local server bundle is unavailable for remote install", { target: label, serverDir });
			throw new SshHostError(
				"no_local_server",
				"Local Facet server bundle is unavailable; build or reinstall Facet before connecting via SSH",
			);
		}

		const layout = resolveRemoteLayout(this.options.isDev === true);
		onProgress?.("probing");
		let probeOutput: string;
		try {
			probeOutput = await client.run(buildRemoteProbeScript(layout, manifest.buildId));
		} catch (error) {
			warnLog("ssh", "Failed to probe remote host", { target: label, error });
			client.close();
			throw new SshHostError("no_socket", `Could not inspect remote host ${label}: ${messageOf(error)}`);
		}
		const probe = parseRemoteProbe(probeOutput);

		// 双重桌面端存活探测：先查 desktop.pid + kill -0，再兜底试连桌面端 facet.sock 过滤死 socket
		if (probe.desktopPidAlive || (await isSocketAlive(client, probe.desktopSocket))) {
			warnLog("ssh", "Refused SSH connect because remote desktop is running", {
				target: label,
				desktopPidAlive: probe.desktopPidAlive,
				desktopSocket: probe.desktopSocket,
			});
			client.close();
			throw new SshHostError(
				"desktop_running",
				`Facet desktop is already running on ${label}; close it before connecting remotely`,
			);
		}

		// 远端已经在跑同版本且 socket 可直接连上时直接复用，不打断进行中的会话
		if (
			probe.runningPidAlive &&
			probe.runningVersion === manifest.buildId &&
			probe.serverSocketExists &&
			probe.serverSocket !== undefined
		) {
			try {
				const stream = await client.openStreamLocal(probe.serverSocket);
				infoLog("ssh", "Connected to running remote facet-server", {
					target: label,
					buildId: manifest.buildId,
					path: probe.serverSocket,
				});
				return { stream, address: probe.serverSocket };
			} catch (error) {
				warnLog("ssh", "Existing remote server socket was unreachable; restarting", {
					target: label,
					path: probe.serverSocket,
					error,
				});
			}
		}

		if (!probe.versionInstalled) {
			if (!supportsRemoteTarget(manifest, probe.platform, probe.arch)) {
				warnLog("ssh", "Remote platform is not bundled in local server targets", {
					target: label,
					remote: `${probe.platform}/${probe.arch}`,
					bundled: manifest.targets,
				});
				client.close();
				throw new SshHostError(
					"unsupported_platform",
					`Remote host ${label} is ${probe.platform}/${probe.arch}, but this build only bundles ${manifest.targets.join(", ")}`,
				);
			}
			onProgress?.("installing");
			infoLog("ssh", "Installing remote facet-server", {
				target: label,
				buildId: manifest.buildId,
				platform: `${probe.platform}/${probe.arch}`,
			});
			const createArchive = this.options.createServerArchive ?? createServerArchiveStream;
			const archive = createArchive(serverDir, { platform: probe.platform, arch: probe.arch }, manifest);
			try {
				await Promise.all([
					client.upload(buildRemoteInstallCommand(layout, manifest.buildId), archive.stream).catch((err) => {
						archive.abort();
						throw err;
					}),
					archive.done,
				]);
			} catch (error) {
				archive.abort();
				warnLog("ssh", "Failed to install remote facet-server", {
					target: label,
					buildId: manifest.buildId,
					error,
				});
				client.close();
				throw new SshHostError(
					"install_failed",
					`Failed to install Facet server on ${label}: ${messageOf(error)}`,
				);
			}
		}

		onProgress?.("starting");
		infoLog("ssh", "Starting remote facet-server", {
			target: label,
			buildId: manifest.buildId,
			previousVersion: probe.runningVersion,
		});
		let startOutput: string;
		try {
			startOutput = await client.run(buildRemoteStartScript(layout, manifest.buildId));
		} catch (error) {
			warnLog("ssh", "Failed to start remote facet-server", {
				target: label,
				buildId: manifest.buildId,
				error,
			});
			client.close();
			throw new SshHostError("no_socket", `Failed to start Facet server on ${label}: ${messageOf(error)}`);
		}

		const serverSocket = readKeyValue(startOutput, "SERVER_SOCKET") ?? probe.serverSocket;
		if (serverSocket === undefined) {
			client.close();
			throw new SshHostError("no_socket", `Could not resolve remote socket path on ${label}`);
		}

		const waitMs = this.options.socketWaitMs ?? SOCKET_WAIT_MS;
		const pollMs = this.options.socketPollMs ?? SOCKET_POLL_MS;
		const waited = await waitForRemoteStream(client, serverSocket, waitMs, pollMs);
		if (waited.stream === undefined) {
			warnLog("ssh", "Timed out waiting for remote server socket", {
				target: label,
				path: serverSocket,
				waitMs,
				lastError: waited.lastError,
			});
			client.close();
			throw new SshHostError(
				"no_socket",
				`Started Facet server on ${label}, but ${serverSocket} did not accept connections within ${waitMs} ms${waited.lastError === undefined ? "" : ` (${waited.lastError})`}`,
			);
		}
		const stream = waited.stream;

		infoLog("ssh", "Opened SSH stream to remote facet-server", {
			target: label,
			buildId: manifest.buildId,
			path: serverSocket,
		});
		return { stream, address: serverSocket };
	}
}

/** 拉起远端主机后等 socket 可连接的上限与轮询间隔。 */
const SOCKET_WAIT_MS = 12_000;
const SOCKET_POLL_MS = 400;

/** 试连远端 unix socket 验证是否真有进程在监听；残留死 socket 返回 false。 */
async function isSocketAlive(client: SshClientLike, path: string | undefined): Promise<boolean> {
	if (path === undefined) {
		return false;
	}
	try {
		const stream = await client.openStreamLocal(path);
		stream.close();
		return true;
	} catch {
		return false;
	}
}

/** 轮询直连远端 unix socket，直到新拉起的 server 开始接受连接。 */
async function waitForRemoteStream(
	client: SshClientLike,
	path: string,
	waitMs: number,
	pollMs: number,
): Promise<{ stream: StreamLike | undefined; lastError: string | undefined }> {
	const deadline = Date.now() + waitMs;
	let lastError: string | undefined;
	while (true) {
		try {
			return { stream: await client.openStreamLocal(path), lastError: undefined };
		} catch (error) {
			lastError = messageOf(error);
			if (Date.now() >= deadline) {
				return { stream: undefined, lastError };
			}
			await new Promise((done) => setTimeout(done, pollMs));
		}
	}
}

/** ssh2 在认证阶段失败时把 level 标成 client-authentication。 */
function isAuthFailure(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		(error as { level?: unknown }).level === "client-authentication"
	);
}

/** 默认的 SSH 连接：用 ssh2 连上并包成 SshClientLike。 */
const defaultConnector: SshConnector = async (config) => {
	const client = new Client();
	await new Promise<void>((resolve, reject) => {
		client.once("ready", () => resolve());
		client.once("error", (error: Error) => reject(error));
		client.connect(config);
	});
	return {
		// 脚本从标准输入喂进去：命令行只有一个 /bin/sh，没有引号转义的坑，
		// 脚本里要加多少步都行
		run: (script) =>
			new Promise<string>((resolve, reject) => {
				const timer = setTimeout(() => reject(new Error("Remote script timed out")), RUN_TIMEOUT_MS);
				client.exec("/bin/sh", (error, channel) => {
					if (error !== undefined) {
						clearTimeout(timer);
						reject(error);
						return;
					}
					let text = "";
					let stderr = "";
					let exitCode: number | undefined;
					channel.setEncoding("utf8");
					channel.on("data", (chunk: string) => {
						text += chunk;
					});
					channel.stderr.on("data", (chunk: Buffer) => {
						stderr += chunk.toString("utf8");
					});
					channel.on("exit", (code: number) => {
						exitCode = code;
					});
					channel.once("close", () => {
						clearTimeout(timer);
						// 没有输出属于正常结果（比如「现在没有 socket」），只有退出码非 0 才算脚本失败
						if (text.length === 0 && exitCode !== undefined && exitCode !== 0) {
							reject(new Error(stderr.trim() || `Remote script exited with code ${exitCode}`));
							return;
						}
						resolve(text);
					});
					channel.end(script);
				});
			}),
		upload: (command, stream) =>
			new Promise<void>((resolve, reject) => {
				let settled = false;
				const finish = (error?: Error): void => {
					if (settled) {
						return;
					}
					settled = true;
					clearTimeout(timer);
					if (error !== undefined) {
						reject(error);
					} else {
						resolve();
					}
				};
				const timer = setTimeout(() => {
					finish(new Error("Remote server upload timed out"));
				}, UPLOAD_TIMEOUT_MS);
				client.exec(command, (error, channel) => {
					if (error !== undefined) {
						finish(error);
						return;
					}
					let stderr = "";
					let exitCode: number | undefined;
					// ssh2 的 ClientChannel 是 Duplex 流：必须消费 stdout（resume），否则即使远端退出也不会触发 close
					channel.resume();
					channel.stderr.on("data", (chunk: Buffer) => {
						stderr += chunk.toString("utf8");
					});
					channel.on("exit", (code: number) => {
						exitCode = code;
					});
					channel.on("error", (err: Error) => {
						finish(err);
					});
					channel.once("close", () => {
						if (exitCode !== undefined && exitCode !== 0) {
							finish(new Error(stderr.trim() || `Remote install exited with code ${exitCode}`));
							return;
						}
						finish();
					});
					stream.on("error", (err) => {
						channel.close();
						finish(err);
					});
					stream.pipe(channel);
				});
			}),
		openStreamLocal: (path) =>
			new Promise<StreamLike>((resolve, reject) => {
				client.openssh_forwardOutStreamLocal(path, (error, stream) => {
					if (error !== undefined) {
						reject(error);
						return;
					}
					resolve(toStreamLike(stream));
				});
			}),
		close: () => client.end(),
	};
};

/** 把 SSH 通道收成字节流。 */
function toStreamLike(stream: NodeJS.ReadWriteStream): StreamLike {
	const dataListeners = new Set<(chunk: string) => void>();
	const closeListeners = new Set<(reason: string) => void>();
	stream.setEncoding?.("utf8");
	stream.on("data", (chunk: string) => {
		for (const listener of dataListeners) {
			listener(chunk);
		}
	});
	stream.on("close", () => {
		for (const listener of closeListeners) {
			listener("closed");
		}
	});
	stream.on("error", (error: Error) => {
		for (const listener of closeListeners) {
			listener(error.message);
		}
	});
	return {
		write: (text: string) => {
			stream.write(text);
		},
		onData: (listener) => {
			dataListeners.add(listener);
			return () => {
				dataListeners.delete(listener);
			};
		},
		onClose: (listener) => {
			closeListeners.add(listener);
			return () => {
				closeListeners.delete(listener);
			};
		},
		close: () => {
			stream.end();
			(stream as NodeJS.ReadWriteStream & { destroy?: () => void }).destroy?.();
		},
	};
}

/** 读文件，不存在时给 undefined。 */
async function readOptionalFile(path: string): Promise<string | undefined> {
	try {
		return await readFile(path, "utf8");
	} catch {
		return undefined;
	}
}

/** 取第一个读得到的文件内容。 */
async function firstReadable(
	paths: readonly string[],
	read: (path: string) => Promise<string | undefined>,
): Promise<string | undefined> {
	for (const path of paths) {
		const text = await read(path);
		if (text !== undefined) {
			return text;
		}
	}
	return undefined;
}

/** 错误转一句能看懂的说明。 */
function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
