/**
 * 远程接入（Token 配对直连）的动态 TCP 监听管理器。
 *
 * 独立于主本地 unix socket 生命周期：用户可在设置里随时热启停 `0.0.0.0:<port>` 监听、
 * 更换端口或吊销某台已配对设备，不影响本机桌面端连接与运行中的会话。
 */
import { createServer as createSocketServer, type Server, type Socket } from "node:net";
import type { PairingCodeResult, RemoteAccessStatus } from "@facet/protocol";
import { infoLog, warnLog } from "./log.ts";
import { listNetworkAddresses, type RemoteAccessStore } from "./remote-access.ts";
import { type Connection, type RemoteAccessController, RequestError } from "./rpc/context.ts";

/** 动态远程接入监听器的构造选项。 */
export interface RemoteAccessManagerOptions {
	/** 持久化配置与设备库 */
	readonly store: RemoteAccessStore;
	/** 端点当前存活的全部连接，用于在线态统计、关闭监听踢线与单设备吊销踢线 */
	readonly connections: ReadonlySet<Connection>;
	/** 新建远端 TCP 字节流接入时的回调 */
	readonly onSocket: (socket: Socket) => void;
	/** 监听地址，默认 `0.0.0.0`（测试可传 `127.0.0.1`） */
	readonly bindHost?: string;
}

/** 远程 TCP 监听器的热启停与配对控制。 */
export class RemoteAccessManager implements RemoteAccessController {
	private readonly store: RemoteAccessStore;
	private readonly connections: ReadonlySet<Connection>;
	private readonly onSocket: (socket: Socket) => void;
	private readonly bindHost: string;
	private server: Server | undefined;
	private listeningPort: number | undefined;
	private listenError: string | undefined;

	constructor(options: RemoteAccessManagerOptions) {
		this.store = options.store;
		this.connections = options.connections;
		this.onSocket = options.onSocket;
		this.bindHost = options.bindHost ?? "0.0.0.0";
	}

	/** 启动时若持久化配置已开启，则尝试拉起远程 TCP 监听；端口冲突只记错不阻断主机启动。 */
	async startIfEnabled(): Promise<void> {
		if (!this.store.enabled) {
			return;
		}
		await this.startListener(this.store.port);
	}

	getStatus(): RemoteAccessStatus {
		const onlineDeviceIds = new Set<string>();
		for (const connection of this.connections) {
			if (connection.authenticated && connection.deviceId !== undefined) {
				onlineDeviceIds.add(connection.deviceId);
			}
		}
		return {
			enabled: this.store.enabled,
			port: this.store.port,
			...(this.listeningPort === undefined ? {} : { listeningPort: this.listeningPort }),
			...(this.listenError === undefined ? {} : { listenError: this.listenError }),
			addresses: listNetworkAddresses(),
			devices: this.store.listDevices(onlineDeviceIds),
		};
	}

	async setConfig(enabled: boolean, port?: number): Promise<RemoteAccessStatus> {
		const prevEnabled = this.store.enabled;
		const prevPort = this.store.port;
		await this.store.setConfig(enabled, port);
		const targetPort = this.store.port;

		if (!enabled) {
			await this.stopListener(true);
			this.listenError = undefined;
			return this.getStatus();
		}

		// 已在同一端口正常监听时无需重启，保留现有在线远程连接
		if (
			prevEnabled &&
			prevPort === targetPort &&
			this.server !== undefined &&
			this.listeningPort === targetPort
		) {
			return this.getStatus();
		}

		await this.stopListener(true);
		await this.startListener(targetPort);
		return this.getStatus();
	}

	createPairingCode(): PairingCodeResult {
		if (!this.store.enabled || this.listeningPort === undefined) {
			throw new RequestError("rejected", "Remote access is not enabled or not listening");
		}
		return this.store.createPairingCode(this.listeningPort);
	}

	async revokeDevice(deviceId: string): Promise<RemoteAccessStatus> {
		await this.store.revokeDevice(deviceId);
		for (const connection of [...this.connections]) {
			if (connection.deviceId === deviceId) {
				connection.close(1008, "Device revoked");
			}
		}
		infoLog("remote-access", "Revoked paired device", { deviceId });
		return this.getStatus();
	}

	async redeemPairingCode(
		code: string,
		deviceName: string,
	): Promise<{ deviceId: string; deviceToken: string } | undefined> {
		const result = await this.store.redeemPairingCode(code, deviceName);
		if (result !== undefined) {
			infoLog("remote-access", "Paired new remote device", {
				deviceId: result.deviceId,
				deviceName,
			});
		}
		return result;
	}

	verifyDeviceToken(token: string): string | undefined {
		return this.store.verifyDeviceToken(token);
	}

	/** 停掉动态 TCP 监听并关闭所有远程 TCP 连接（宿主机退出时调用）。 */
	async close(): Promise<void> {
		await this.stopListener(true);
	}

	private async startListener(port: number): Promise<void> {
		this.listenError = undefined;
		const next = createSocketServer((socket) => this.onSocket(socket));
		try {
			await new Promise<void>((resolve, reject) => {
				next.once("error", reject);
				next.listen(port, this.bindHost, () => {
					next.off("error", reject);
					resolve();
				});
			});
			const addr = next.address();
			this.server = next;
			this.listeningPort = typeof addr === "object" && addr !== null ? addr.port : port;
			infoLog("remote-access", "Started remote TCP listener", {
				host: this.bindHost,
				port: this.listeningPort,
			});
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.listenError = message;
			this.listeningPort = undefined;
			next.close();
			warnLog("remote-access", "Failed to bind remote TCP listener", {
				host: this.bindHost,
				port,
				error,
			});
		}
	}

	private async stopListener(disconnectClients: boolean): Promise<void> {
		const active = this.server;
		this.server = undefined;
		this.listeningPort = undefined;
		if (disconnectClients) {
			for (const connection of [...this.connections]) {
				if (connection.remoteTcp === true) {
					connection.close(1001, "Remote access disabled");
				}
			}
		}
		if (active === undefined) {
			return;
		}
		await new Promise<void>((resolve) => {
			active.close(() => resolve());
		});
		infoLog("remote-access", "Stopped remote TCP listener");
	}
}
