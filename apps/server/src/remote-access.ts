/**
 * 远程接入（Token 配对直连）的持久化存储与配对码签发。
 *
 * 配置文件位于 `<configDir>/remote-access.json`（权限 `0600`）：
 * - 记录远程 TCP 监听开关与端口（默认 `6767`）；
 * - 仅保存已配对设备 Token 的 SHA-256 哈希与设备元信息，绝不明文落盘设备 Token；
 * - 一次性限时配对码仅驻留内存（默认 5 分钟过期、单次消费），服务端重启即失效。
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { dirname } from "node:path";
import {
	DEFAULT_REMOTE_ACCESS_PORT,
	PAIRING_CODE_TTL_MS,
	type PairedDeviceInfo,
	type PairingCodeResult,
	type RemoteAccessAddress,
} from "@facet/protocol";

/** 落盘的单个已配对设备记录（仅存 Token 哈希）。 */
export interface StoredPairedDevice {
	/** 设备稳定标识 */
	readonly id: string;
	/** 配对时上报的设备名 */
	readonly name: string;
	/** 设备 Token 的 SHA-256 十六进制摘要 */
	readonly tokenHash: string;
	/** 首次配对时间戳（ms） */
	readonly pairedAt: number;
	/** 最近一次认证成功时间戳（ms） */
	lastSeenAt: number;
}

/** 落盘的远程接入配置快照。 */
interface StoredRemoteAccessFile {
	enabled: boolean;
	port: number;
	devices: StoredPairedDevice[];
}

/** 内存中待消费的一次性配对码。 */
interface PendingPairingCode {
	readonly code: string;
	readonly expiresAt: number;
}

/** 远程接入存储的构造选项。 */
export interface RemoteAccessStoreOptions {
	/** 配置文件绝对路径（通常为 `<configDir>/remote-access.json`） */
	readonly file: string;
	/** 时钟函数，测试可注入 */
	readonly now?: () => number;
	/** 配对码有效时长（ms），默认 5 分钟 */
	readonly pairingTtlMs?: number;
}

/** 计算设备 Token 的 SHA-256 十六进制摘要。 */
export function hashDeviceToken(token: string): string {
	return createHash("sha256").update(token, "utf8").digest("hex");
}

/** 常量时间比较两个等长字符串，防时序侧信道。 */
function constantTimeEqual(left: string, right: string): boolean {
	const a = Buffer.from(left, "utf8");
	const b = Buffer.from(right, "utf8");
	if (a.length !== b.length) {
		return false;
	}
	return timingSafeEqual(a, b);
}

/** 判断 IPv4 地址是否为局域网或 Tailscale（CGNAT 100.64.0.0/10）常用地址，排序靠前。 */
function addressPriority(address: string): number {
	if (address.startsWith("100.")) {
		const second = Number(address.split(".")[1]);
		if (second >= 64 && second <= 127) {
			return 0;
		}
	}
	if (address.startsWith("192.168.") || address.startsWith("10.")) {
		return 1;
	}
	if (address.startsWith("172.")) {
		const second = Number(address.split(".")[1]);
		if (second >= 16 && second <= 31) {
			return 1;
		}
	}
	return 2;
}

/** 列出本机非回环 IPv4 地址（Tailscale 与局域网地址优先），供生成配对链接选择。 */
export function listNetworkAddresses(): RemoteAccessAddress[] {
	const raw = networkInterfaces();
	const result: RemoteAccessAddress[] = [];
	const seen = new Set<string>();
	for (const [interfaceName, entries] of Object.entries(raw)) {
		if (entries === undefined) {
			continue;
		}
		for (const entry of entries) {
			if (entry.family !== "IPv4" || entry.internal || seen.has(entry.address)) {
				continue;
			}
			seen.add(entry.address);
			result.push({ interfaceName, address: entry.address });
		}
	}
	result.sort((a, b) => {
		const diff = addressPriority(a.address) - addressPriority(b.address);
		return diff !== 0 ? diff : a.address.localeCompare(b.address);
	});
	return result;
}

/** 远程接入配置、一次性配对码与已配对设备存储。 */
export class RemoteAccessStore {
	private readonly file: string;
	private readonly now: () => number;
	private readonly pairingTtlMs: number;
	private state: StoredRemoteAccessFile = {
		enabled: false,
		port: DEFAULT_REMOTE_ACCESS_PORT,
		devices: [],
	};
	private readonly pendingCodes = new Map<string, PendingPairingCode>();
	private writeChain: Promise<void> = Promise.resolve();

	constructor(options: RemoteAccessStoreOptions) {
		this.file = options.file;
		this.now = options.now ?? (() => Date.now());
		this.pairingTtlMs = options.pairingTtlMs ?? PAIRING_CODE_TTL_MS;
	}

	/** 从磁盘装载已有配置；文件不存在或损坏时安全回退默认关闭态。 */
	async load(): Promise<void> {
		try {
			const text = await readFile(this.file, "utf8");
			const parsed = JSON.parse(text) as Partial<StoredRemoteAccessFile>;
			const port =
				typeof parsed.port === "number" &&
				Number.isInteger(parsed.port) &&
				parsed.port >= 1 &&
				parsed.port <= 65_535
					? parsed.port
					: DEFAULT_REMOTE_ACCESS_PORT;
			const devices: StoredPairedDevice[] = Array.isArray(parsed.devices)
				? parsed.devices.flatMap((entry) => {
						if (typeof entry !== "object" || entry === null) {
							return [];
						}
						const record = entry as Partial<StoredPairedDevice>;
						if (
							typeof record.id !== "string" ||
							typeof record.name !== "string" ||
							typeof record.tokenHash !== "string" ||
							typeof record.pairedAt !== "number"
						) {
							return [];
						}
						return [
							{
								id: record.id,
								name: record.name,
								tokenHash: record.tokenHash,
								pairedAt: record.pairedAt,
								lastSeenAt: typeof record.lastSeenAt === "number" ? record.lastSeenAt : record.pairedAt,
							},
						];
					})
				: [];
			this.state = {
				enabled: parsed.enabled === true,
				port,
				devices,
			};
		} catch {
			// 首次启动无文件或损坏时保持默认关闭态
		}
	}

	/** 当前是否启用远程 TCP 接入。 */
	get enabled(): boolean {
		return this.state.enabled;
	}

	/** 当前配置的监听端口。 */
	get port(): number {
		return this.state.port;
	}

	/** 更新启用状态与可选端口并落盘。 */
	async setConfig(enabled: boolean, port?: number): Promise<void> {
		this.state.enabled = enabled;
		if (port !== undefined && Number.isInteger(port) && port >= 1 && port <= 65_535) {
			this.state.port = port;
		}
		if (!enabled) {
			this.pendingCodes.clear();
		}
		await this.save();
	}

	/** 生成一个新的 5 分钟有效一次性配对码。 */
	createPairingCode(listeningPort: number): PairingCodeResult {
		this.pruneExpiredCodes();
		const code = randomBytes(18).toString("base64url");
		const expiresAt = this.now() + this.pairingTtlMs;
		this.pendingCodes.set(code, { code, expiresAt });
		return { code, expiresAt, port: listeningPort };
	}

	/**
	 * 核销一次性配对码并签发独立设备 Token。
	 *
	 * 校验通过后立即删除该配对码（单次有效），写入设备哈希并返回明文 `deviceToken` 仅此一次。
	 */
	async redeemPairingCode(
		code: string,
		deviceName: string,
	): Promise<{ deviceId: string; deviceToken: string } | undefined> {
		this.pruneExpiredCodes();
		const trimmedCode = code.trim();
		if (trimmedCode.length === 0) {
			return undefined;
		}
		let matchedKey: string | undefined;
		for (const key of this.pendingCodes.keys()) {
			if (constantTimeEqual(key, trimmedCode)) {
				matchedKey = key;
				break;
			}
		}
		if (matchedKey === undefined) {
			return undefined;
		}
		this.pendingCodes.delete(matchedKey);

		const now = this.now();
		const cleanName = deviceName.trim().slice(0, 80) || "Facet Desktop";
		const deviceId = randomUUID();
		const deviceToken = randomBytes(32).toString("base64url");
		this.state.devices.push({
			id: deviceId,
			name: cleanName,
			tokenHash: hashDeviceToken(deviceToken),
			pairedAt: now,
			lastSeenAt: now,
		});
		await this.save();
		return { deviceId, deviceToken };
	}

	/** 校验设备 Token；通过时更新最近在线时间并返回对应的 `deviceId`。 */
	verifyDeviceToken(token: string): string | undefined {
		if (token.length === 0) {
			return undefined;
		}
		const candidateHash = hashDeviceToken(token);
		for (const device of this.state.devices) {
			if (constantTimeEqual(device.tokenHash, candidateHash)) {
				device.lastSeenAt = this.now();
				void this.save().catch(() => undefined);
				return device.id;
			}
		}
		return undefined;
	}

	/** 吊销一台已配对设备并落盘。 */
	async revokeDevice(deviceId: string): Promise<boolean> {
		const before = this.state.devices.length;
		this.state.devices = this.state.devices.filter((device) => device.id !== deviceId);
		if (this.state.devices.length === before) {
			return false;
		}
		await this.save();
		return true;
	}

	/** 导出面向界面的已配对设备清单，按最近活跃时间倒序。 */
	listDevices(onlineDeviceIds: ReadonlySet<string>): PairedDeviceInfo[] {
		return [...this.state.devices]
			.sort((a, b) => b.lastSeenAt - a.lastSeenAt)
			.map((device) => ({
				id: device.id,
				name: device.name,
				pairedAt: device.pairedAt,
				lastSeenAt: device.lastSeenAt,
				online: onlineDeviceIds.has(device.id),
			}));
	}

	private pruneExpiredCodes(): void {
		const now = this.now();
		for (const [key, item] of this.pendingCodes) {
			if (item.expiresAt <= now) {
				this.pendingCodes.delete(key);
			}
		}
	}

	private save(): Promise<void> {
		const payload = `${JSON.stringify(this.state, null, 2)}\n`;
		this.writeChain = this.writeChain
			.catch(() => undefined)
			.then(async () => {
				await mkdir(dirname(this.file), { recursive: true });
				const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
				await writeFile(tmp, payload, { encoding: "utf8", mode: 0o600 });
				await chmod(tmp, 0o600).catch(() => undefined);
				await rename(tmp, this.file);
			});
		return this.writeChain;
	}
}
