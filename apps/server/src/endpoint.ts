/**
 * 端点接入。
 *
 * 一条 WebSocket 连接对应一个端。连接建立后主机先发 hello(带本次连接的端标识)，
 * 之后端点发请求、主机回响应;状态变更走 action 帧,按通道定序推给订阅者。
 * 断线时该端的订阅全部解除,会话本身继续在主机上运行。
 *
 * 这个文件只负责承载：切帧、认证、心跳与监听。请求与动作的分发在 `rpc/gateway.ts`，
 * 各领域的实现在 `rpc/handlers/`，Web 静态资源在 `http/static.ts`。
 */
import { randomUUID } from "node:crypto";
import { chmod, mkdir, rm } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { createServer as createSocketServer, type Socket } from "node:net";
import { dirname, join } from "node:path";
import type { AcpAgentRuntime, PiAgentFactory } from "@facet/agent";
import {
	type AuthRejectedFrame,
	type ClientRole,
	encodeFrame,
	FrameDecoder,
	type HelloFrame,
	MAX_FRAME_LENGTH,
	MAX_PROTOCOL_VERSION,
	MIN_PROTOCOL_VERSION,
	negotiateProtocolVersion,
	type OutboundFrame,
	type PairResultFrame,
	type PongFrame,
} from "@facet/protocol";
import { WebSocket, WebSocketServer } from "ws";
import { AuditLog } from "./audit.ts";
import type { AutomationService } from "./automation-service.ts";
import type { AutomationsChannel } from "./automations-channel.ts";
import type { ServerConfig } from "./config.ts";
import { IGNORED_DIRECTORIES } from "./files.ts";
import { GitRefreshService } from "./git-refresh.ts";
import type { HostSource } from "./host-identity.ts";
import { serveWebRequest } from "./http/static.ts";
import { errorLog, infoLog, warnLog } from "./log.ts";
import type { ModelsChannel } from "./models-channel.ts";
import type { PluginHost } from "./plugin-host.ts";
import { DisabledPtyBackend } from "./pty-server.ts";
import type { RemoteAccessStore } from "./remote-access.ts";
import { RemoteAccessManager } from "./remote-access-listener.ts";
import { type Connection, canManage, RequestError, type RpcContext, toProtocolError } from "./rpc/context.ts";
import { grantedRole, handleDispatch, handleRequest, matchesToken } from "./rpc/gateway.ts";
import { unsubscribeChannel } from "./rpc/helpers.ts";
import type { SessionHub } from "./session-hub.ts";
import type { SessionStore } from "./session-store.ts";
import type { SessionTiers } from "./session-tier.ts";
import type { SessionsChannel } from "./sessions-channel.ts";
import type { SettingsStore } from "./settings-store.ts";
import { TerminalService } from "./terminals.ts";
import { WorkspaceService } from "./workspaces.ts";

/** Web 接入的 WebSocket 路径，与字节流那条共用同一套帧。 */
const ENDPOINT_PATH = "/endpoint";

/** 当前主机已实现的能力。未列入的入口由端点隐藏。 */
const BASE_CAPABILITIES = ["dispatch", "tools", "compaction", "extensionUi", "heartbeat"] as const;

/** 未认证连接等待首帧 `auth` 的默认超时（毫秒）。 */
const DEFAULT_AUTH_TIMEOUT_MS = 10_000;

/** WebSocket 原生 `ping` 保活的默认间隔（毫秒）。 */
const DEFAULT_WS_HEARTBEAT_INTERVAL_MS = 20_000;

/** 挂在连接上的未认证超时器，认证通过或连接清理时一并撤销。 */
const authTimers = new WeakMap<Connection, ReturnType<typeof setTimeout>>();

function clearAuthTimer(connection: Connection): void {
	const timer = authTimers.get(connection);
	if (timer !== undefined) {
		clearTimeout(timer);
		authTimers.delete(connection);
	}
}

/**
 * 本次连接能用的能力。
 *
 * 终端依赖 pty 子进程里的原生模块，加载不起来（运行时版本不匹配、缺编译产物）时如实报缺，
 * 界面据此隐藏终端入口并显示原因，而不是让它连上再报错。
 */
function capabilitiesFor(context: RpcContext): HelloFrame["capabilities"] {
	return context.terminals.unavailable === undefined
		? [...BASE_CAPABILITIES, "terminal"]
		: [...BASE_CAPABILITIES];
}

/** 这个对端地址是否是回环地址。IPv4、IPv6 与 IPv4 映射地址都算。 */
export function isLoopbackAddress(address: string | undefined): boolean {
	if (address === undefined) {
		return false;
	}
	const normalized = address.startsWith("::ffff:") ? address.slice("::ffff:".length) : address;
	return normalized === "::1" || normalized === "localhost" || normalized.startsWith("127.");
}

/**
 * 这个监听位置是不是 Windows 命名管道。
 *
 * 命名管道不是文件系统里的东西：没有目录、没有权限位，监听之前也不需要清理上次的残留，
 * 这些文件系统操作在管道上一律跳过，失败信息只会盖住真正的原因。
 */
export function isNamedPipePath(path: string): boolean {
	return path.startsWith("\\\\");
}

export interface EndpointHandle {
	/** 实际监听的端口,配置为 0 时由系统分配；本地 socket 模式下为 0 */
	readonly port: number;
	readonly host: string;
	/** 本地 socket 路径或管道名，TCP 模式下没有 */
	readonly socketPath?: string;
	/** Web 接入的端口，未开启时没有 */
	readonly webPort?: number;
	/** 关闭监听并断开所有连接。会话由调用方负责释放。 */
	close(): Promise<void>;
}

/** 一条帧的粗形状，认证与前级分发只认这几个字段。 */
interface RawFrame {
	type?: unknown;
	id?: unknown;
	method?: unknown;
	params?: unknown;
	token?: unknown;
	role?: unknown;
	entry?: unknown;
	minProtocolVersion?: unknown;
	maxProtocolVersion?: unknown;
	channel?: unknown;
	action?: unknown;
	clientSeq?: unknown;
	ts?: unknown;
	code?: unknown;
	deviceName?: unknown;
}

/** 认证或协议协商失败时先发结构化拒绝帧，再关闭底层连接。 */
function rejectAuth(
	connection: Connection,
	code: AuthRejectedFrame["code"],
	closeCode: number,
	message: string,
): void {
	warnLog("endpoint", "Rejected client auth", {
		clientId: connection.clientId,
		entry: connection.entry,
		code,
		message,
	});
	connection.send({ type: "auth_rejected", code, message } satisfies AuthRejectedFrame);
	connection.close(closeCode, message);
}

/**
 * 处理一条帧。
 *
 * 未认证时只认认证帧与版本区间协商；认证之后请求走 `handleRequest`，动作走 `handleDispatch`。
 * 帧本身或外层信封损坏时关闭连接。
 */
async function handleFrame(context: RpcContext, connection: Connection, text: string): Promise<void> {
	if (!context.connections.has(connection)) {
		return;
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		connection.close(1003, "invalid json");
		return;
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		connection.close(1003, "invalid frame");
		return;
	}
	const frame = parsed as RawFrame;
	if (!connection.authenticated) {
		// 远程直连端口允许在认证前通过一次性配对码换取设备 Token，响应后立刻关闭连接
		if (frame.type === "pair") {
			if (connection.remoteTcp !== true || context.remoteAccess === undefined) {
				connection.sendPairResult?.({
					type: "pair_result",
					ok: false,
					message: "Pairing is not available on this endpoint",
				});
				connection.close(1008, "Pairing unavailable");
				return;
			}
			const code = typeof frame.code === "string" ? frame.code.trim() : "";
			if (code.length === 0) {
				connection.sendPairResult?.({
					type: "pair_result",
					ok: false,
					message: "Pairing code is required",
				});
				connection.close(1008, "Invalid pairing code");
				return;
			}
			const deviceName =
				typeof frame.deviceName === "string" && frame.deviceName.trim().length > 0
					? frame.deviceName.trim()
					: (connection.remoteAddress ?? "Facet Desktop");
			const paired = await context.remoteAccess.redeemPairingCode(code, deviceName);
			if (paired === undefined) {
				warnLog("remote-access", "Rejected invalid or expired pairing code", {
					clientId: connection.clientId,
					remoteAddress: connection.remoteAddress,
				});
				connection.sendPairResult?.({
					type: "pair_result",
					ok: false,
					message: "Invalid or expired pairing code",
				});
				connection.close(1008, "Invalid pairing code");
				return;
			}
			connection.sendPairResult?.({
				type: "pair_result",
				ok: true,
				deviceId: paired.deviceId,
				deviceToken: paired.deviceToken,
				hostName: context.config.hostName,
			});
			connection.close(1000, "Paired");
			return;
		}
		// 首帧必须是认证帧；远程直连校验已配对设备 Token，其余非可信入口校验主机 Token
		if (frame.type !== "auth") {
			rejectAuth(connection, "auth_required", 1008, "Authentication required");
			return;
		}
		if (connection.remoteTcp === true) {
			const deviceId =
				typeof frame.token === "string" ? context.remoteAccess?.verifyDeviceToken(frame.token) : undefined;
			if (deviceId === undefined) {
				rejectAuth(connection, "token_mismatch", 1008, "Token mismatch");
				return;
			}
			connection.deviceId = deviceId;
		} else if (
			!connection.trusted &&
			(typeof frame.token !== "string" || !matchesToken(context, frame.token))
		) {
			rejectAuth(connection, "token_mismatch", 1008, "Token mismatch");
			return;
		}
		if (
			(frame.minProtocolVersion !== undefined && typeof frame.minProtocolVersion !== "number") ||
			(frame.maxProtocolVersion !== undefined && typeof frame.maxProtocolVersion !== "number")
		) {
			rejectAuth(
				connection,
				"incompatible_protocol",
				4002,
				`Incompatible protocol version (supported ${MIN_PROTOCOL_VERSION}..${MAX_PROTOCOL_VERSION})`,
			);
			return;
		}
		const negotiated = negotiateProtocolVersion(frame.minProtocolVersion, frame.maxProtocolVersion);
		if (negotiated === undefined) {
			rejectAuth(
				connection,
				"incompatible_protocol",
				4002,
				`Incompatible protocol version (supported ${MIN_PROTOCOL_VERSION}..${MAX_PROTOCOL_VERSION})`,
			);
			return;
		}
		connection.authenticated = true;
		clearAuthTimer(connection);
		// 已通过设备 Token 配对的远端直连授予与本机相同的 admin 权限
		connection.role =
			connection.remoteTcp === true ? "admin" : grantedRole(context, frame.role, connection.role);
		// 只有明确声明 web 才算浏览器入口，缺省按桌面算
		connection.entry = frame.entry === "web" ? "web" : "desktop";
		infoLog("endpoint", "Client authenticated", {
			clientId: connection.clientId,
			entry: connection.entry,
			role: connection.role,
			protocolVersion: negotiated,
			...(connection.deviceId === undefined ? {} : { deviceId: connection.deviceId }),
		});
		connection.send({
			type: "hello",
			protocolVersion: negotiated,
			hostId: context.hostId,
			hostName: context.config.hostName,
			clientId: connection.clientId,
			role: connection.role,
			canManage: canManage(connection),
			capabilities: capabilitiesFor(context),
			agentDir: context.factory.agentDir,
		} satisfies HelloFrame);
		return;
	}
	if (frame.type === "ping") {
		const ts = typeof frame.ts === "number" && Number.isFinite(frame.ts) ? frame.ts : undefined;
		connection.send({
			type: "pong",
			...(ts === undefined ? {} : { ts }),
		} satisfies PongFrame);
		return;
	}
	if (frame.type === "dispatch") {
		try {
			await handleDispatch(context, connection, frame);
		} catch (error) {
			// 只有外层 DispatchFrame 信封损坏才会抛到这里；业务与通道/动作问题均已作为拒绝帧回发
			const protocolError = toProtocolError(error);
			warnLog("endpoint", "Rejected malformed dispatch frame", {
				clientId: connection.clientId,
				error: protocolError,
			});
			connection.close(1003, protocolError.message);
		}
		return;
	}
	if (frame.type !== "request" || typeof frame.id !== "string" || typeof frame.method !== "string") {
		connection.close(1003, "invalid frame");
		return;
	}
	const id = frame.id;
	const method = frame.method;
	try {
		const data = await handleRequest(context, connection, method, frame.params);
		connection.send({ type: "response", id, ok: true, data });
	} catch (error) {
		const protocolError = toProtocolError(error);
		if (protocolError.code === "internal") {
			errorLog("rpc", "Unhandled request error", {
				method,
				clientId: connection.clientId,
				error,
			});
		}
		connection.send({ type: "response", id, ok: false, error: protocolError });
	}
}

/** 启动端点监听。返回实际端口,供嵌入方写入自己的握手信息。 */
export async function startEndpoint(options: {
	config: ServerConfig;
	factory: PiAgentFactory;
	acpRuntime?: AcpAgentRuntime;
	hub: SessionHub;
	sessionStore: SessionStore;
	tiers: SessionTiers;
	/** 记录变更后的清单重推，主机接到索引上 */
	onSessionTouched?: (file: string) => void;
	settingsStore: SettingsStore;
	/** 立刻跑一次超期归档扫描，改保留天数之后用 */
	sweepSessions?: () => number;
	autoRenameSession?: (file: string) => Promise<string>;
	hostId: string;
	/** 主机标识的派生来源，缺省当作由 machine-id 派生 */
	hostSource?: HostSource;
	/** 会话清单通道 */
	sessions: SessionsChannel;
	/** 模型通道：提供方登录的进展从这里推给所有端 */
	modelLog: ModelsChannel;
	/** 自动化通道与调度服务；未接入自动化的嵌入方可不传 */
	automations?: { channel: AutomationsChannel; service: AutomationService };
	/** 宿主插件管理器；未接入插件的嵌入方可不传 */
	plugins?: PluginHost;
	/** 终端登记与终端通道 */
	terminals?: TerminalService;
	/** 工作树通道：按项目目录盯住工作树 */
	workspaces?: WorkspaceService;
	/** 按仓库排队的 git 状态探测，缺省用 1500ms 冷却 */
	gitRefresh?: GitRefreshService;
	/** 远程操作审计，缺省写到数据目录的 audit.log */
	audit?: AuditLog;
	/** 未认证连接等待首帧 auth 的超时（毫秒），缺省 10000；<= 0 时不启用 */
	authTimeoutMs?: number;
	/** WebSocket 原生 ping 探测间隔（毫秒），缺省 20000；<= 0 时不启用 */
	wsHeartbeatIntervalMs?: number;
	/** 远程接入（Token 配对直连）持久化存储，未传时不提供远程配对管理 */
	remoteAccessStore?: RemoteAccessStore;
	/** 远程 TCP 监听绑定地址，默认 `0.0.0.0`（测试可传 `127.0.0.1`） */
	remoteAccessBindHost?: string;
}): Promise<EndpointHandle> {
	const authTimeoutMs = options.authTimeoutMs ?? DEFAULT_AUTH_TIMEOUT_MS;
	const wsHeartbeatIntervalMs = options.wsHeartbeatIntervalMs ?? DEFAULT_WS_HEARTBEAT_INTERVAL_MS;
	const wsPingTimers = new Map<Connection, ReturnType<typeof setInterval>>();
	const context: RpcContext = {
		config: options.config,
		factory: options.factory,
		acpRuntime: options.acpRuntime,
		hub: options.hub,
		sessionStore: options.sessionStore,
		tiers: options.tiers,
		touchSession: options.onSessionTouched ?? (() => {}),
		settingsStore: options.settingsStore,
		sweepSessions: options.sweepSessions ?? (() => 0),
		...(options.autoRenameSession === undefined ? {} : { autoRenameSession: options.autoRenameSession }),
		hostId: options.hostId,
		hostSource: options.hostSource ?? "machine-id",
		connections: new Set(),
		sessions: options.sessions,
		modelLog: options.modelLog,
		automations: options.automations?.service,
		automationsLog: options.automations?.channel,
		plugins: options.plugins,
		terminals:
			options.terminals ??
			new TerminalService({ backend: new DisabledPtyBackend("This host has no terminal backend") }),
		workspaces: options.workspaces ?? new WorkspaceService({ ignored: IGNORED_DIRECTORIES }),
		gitRefresh: options.gitRefresh ?? new GitRefreshService(),
		audit: options.audit ?? new AuditLog(join(options.config.dataDir, "audit.log")),
	};

	/** 连接关闭时的清理：退掉订阅、从表里摘掉，并释放认证/保活定时器。 */
	const cleanup = (connection: Connection): void => {
		clearAuthTimer(connection);
		const wsTimer = wsPingTimers.get(connection);
		if (wsTimer !== undefined) {
			clearInterval(wsTimer);
			wsPingTimers.delete(connection);
		}
		if (!context.connections.delete(connection)) {
			return;
		}
		if (connection.authenticated) {
			infoLog("endpoint", "Client disconnected", {
				clientId: connection.clientId,
				entry: connection.entry,
			});
		}
		for (const [channel, sink] of connection.subscriptions) {
			unsubscribeChannel(context, channel, sink);
		}
		connection.subscriptions.clear();
	};

	/** 建一条连接：收发交给具体承载，其余逻辑各条连接一致。 */
	const makeConnection = (
		remoteAddress: string | undefined,
		send: (frame: OutboundFrame) => void,
		close: (code: number, reason: string) => void,
		/** 认证帧没声明档位时用的档位：Web 连接缺省只读 */
		defaultRole: ClientRole = "admin",
		/** 是否由 unix socket 接入：接入即已通过内核鉴权 */
		trusted = false,
		/** 是否来自远程接入（Token 配对直连）TCP 端口 */
		remoteTcp = false,
		/** 发送配对结果帧的直写通道（仅远程 TCP 承载提供） */
		sendPairResult?: (frame: PairResultFrame) => void,
	): Connection => {
		const connection: Connection = {
			clientId: randomUUID(),
			remoteAddress,
			subscriptions: new Map(),
			authenticated: false,
			trusted,
			...(remoteTcp ? { remoteTcp: true } : {}),
			// 认证帧里声明档位与入口之后才确定
			role: defaultRole,
			entry: "desktop",
			send,
			...(sendPairResult === undefined ? {} : { sendPairResult }),
			close: (code, reason) => {
				close(code, reason);
				cleanup(connection);
			},
		};
		context.connections.add(connection);
		if (authTimeoutMs > 0) {
			const timer = setTimeout(() => {
				if (!connection.authenticated && context.connections.has(connection)) {
					rejectAuth(connection, "auth_required", 1008, "Authentication timed out");
				}
			}, authTimeoutMs);
			timer.unref();
			authTimers.set(connection, timer);
		}
		return connection;
	};

	// 本地 socket（unix socket 或 Windows 命名管道）只允许本机同一用户连上，身份由内核或
	// 管道 ACL 保证，先在这里定好，accept 时带进每条连接
	const useLocalSocket = options.config.socketPath !== undefined && options.config.socketPath.length > 0;

	const accept = (socket: Socket, mode?: { trusted?: boolean; remoteTcp?: boolean }): void => {
		const trusted = mode?.trusted ?? useLocalSocket;
		const remoteTcp = mode?.remoteTcp ?? false;
		const connection = makeConnection(
			socket.remoteAddress,
			(frame) => {
				if (!socket.destroyed) {
					socket.write(encodeFrame(frame));
				}
			},
			() => {
				// 先半关闭冲刷缓冲里的 auth_rejected 等尾帧，短暂超时兜底销毁残留句柄
				socket.end();
				setTimeout(() => {
					if (!socket.destroyed) {
						socket.destroy();
					}
				}, 200).unref();
			},
			undefined,
			trusted,
			remoteTcp,
			remoteTcp
				? (frame) => {
						if (!socket.destroyed) {
							socket.write(`${JSON.stringify(frame)}\n`);
						}
					}
				: undefined,
		);
		const decoder = new FrameDecoder();
		socket.setEncoding("utf8");
		socket.on("data", (chunk: string) => {
			let lines: string[];
			try {
				lines = decoder.push(chunk);
			} catch {
				connection.close(1009, "Frame exceeds the limit");
				return;
			}
			for (const line of lines) {
				void handleFrame(context, connection, line);
			}
		});
		socket.on("close", () => cleanup(connection));
		socket.on("error", (error) => {
			warnLog("endpoint", "Socket transport error", { clientId: connection.clientId, error });
			cleanup(connection);
		});
	};

	const remoteAccessManager =
		options.remoteAccessStore === undefined
			? undefined
			: new RemoteAccessManager({
					store: options.remoteAccessStore,
					connections: context.connections,
					onSocket: (socket) => accept(socket, { trusted: false, remoteTcp: true }),
					bindHost: options.remoteAccessBindHost,
				});
	if (remoteAccessManager !== undefined) {
		context.remoteAccess = remoteAccessManager;
	}

	const socketServer = createSocketServer((socket) => accept(socket));

	if (useLocalSocket) {
		const path = options.config.socketPath as string;
		// 命名管道没有文件系统残留：上一次进程异常退出后管道随进程一起消失，直接监听
		if (!isNamedPipePath(path)) {
			// 上一次异常退出可能留下同名的 socket 文件，先清掉再监听
			await rm(path, { force: true }).catch(() => undefined);
			await mkdir(dirname(path), { recursive: true, mode: 0o700 }).catch(() => undefined);
		}
		await new Promise<void>((resolve, reject) => {
			socketServer.once("error", reject);
			socketServer.listen(path, () => {
				socketServer.off("error", reject);
				resolve();
			});
		});
		// socket 本身也收成仅本人可读写，同机的其他用户连不上；管道由创建者的 ACL 把住
		if (!isNamedPipePath(path)) {
			await chmod(path, 0o600).catch(() => undefined);
		}
	} else {
		await new Promise<void>((resolve, reject) => {
			socketServer.once("error", reject);
			socketServer.listen(options.config.port, options.config.host, () => {
				socketServer.off("error", reject);
				resolve();
			});
		});
	}

	/**
	 * Web 接入。
	 *
	 * 只有给出 webPort 时才开：同一个端口既发页面也接 WebSocket，页面的连接走 WS 帧、
	 * 每条消息是一行帧。远程接入的开关与权限档在这里生效，缺省关闭。
	 */
	let webServer: ReturnType<typeof createHttpServer> | undefined;
	let webSockets: WebSocketServer | undefined;
	if (options.config.webPort !== undefined) {
		const root = options.config.webRoot;
		webServer = createHttpServer((request, response) => {
			void serveWebRequest(root, request, response);
		});
		webSockets = new WebSocketServer({
			server: webServer,
			path: ENDPOINT_PATH,
			maxPayload: MAX_FRAME_LENGTH,
		});
		webSockets.on("connection", (ws: WebSocket) => {
			const connection = makeConnection(
				"web",
				(frame) => {
					if (ws.readyState === WebSocket.OPEN) {
						// 与字节流一样的按行编码：浏览器端用同一个解码器
						ws.send(encodeFrame(frame));
					}
				},
				(code, reason) => {
					if (ws.readyState === WebSocket.OPEN) {
						ws.close(code, reason);
					} else {
						ws.terminate();
					}
				},
				// Web 端是远程入口，没声明档位时按只读
				"viewer",
			);
			let alive = true;
			ws.on("pong", () => {
				alive = true;
			});
			ws.on("message", (raw) => {
				alive = true;
				void handleFrame(context, connection, raw.toString());
			});
			if (wsHeartbeatIntervalMs > 0) {
				const timer = setInterval(() => {
					if (!context.connections.has(connection)) {
						clearInterval(timer);
						wsPingTimers.delete(connection);
						return;
					}
					if (!alive) {
						cleanup(connection);
						ws.terminate();
						return;
					}
					alive = false;
					if (ws.readyState === WebSocket.OPEN) {
						ws.ping();
					}
				}, wsHeartbeatIntervalMs);
				timer.unref();
				wsPingTimers.set(connection, timer);
			}
			ws.on("close", () => cleanup(connection));
			ws.on("error", (error) => {
				warnLog("endpoint", "WebSocket transport error", { clientId: connection.clientId, error });
				cleanup(connection);
			});
		});
		await new Promise<void>((resolve, reject) => {
			webServer?.once("error", reject);
			webServer?.listen(options.config.webPort, options.config.host, () => {
				webServer?.off("error", reject);
				resolve();
			});
		});
	}

	const address = socketServer.address();
	const port = typeof address === "object" && address !== null ? address.port : 0;
	const webAddress = webServer?.address();
	const webPort = typeof webAddress === "object" && webAddress !== null ? webAddress.port : undefined;

	await remoteAccessManager?.startIfEnabled();

	return {
		port,
		host: options.config.host,
		...(useLocalSocket ? { socketPath: options.config.socketPath as string } : {}),
		...(webPort === undefined ? {} : { webPort }),
		close: async () => {
			await remoteAccessManager?.close();
			webSockets?.close();
			await new Promise<void>((resolve) => {
				if (webServer === undefined) {
					resolve();
					return;
				}
				webServer.close(() => resolve());
			});
			for (const connection of [...context.connections]) {
				connection.close(1001, "host shutting down");
			}
			for (const timer of wsPingTimers.values()) {
				clearInterval(timer);
			}
			wsPingTimers.clear();
			context.connections.clear();
			context.sessions.dropSubscribers();
			await new Promise<void>((resolve) => {
				socketServer.close(() => resolve());
			});
		},
	};
}

/** 端点里仍在用的错误类型，导出给测试与调用方判断拒绝原因。 */
export { RequestError };
