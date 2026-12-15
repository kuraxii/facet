/**
 * 桌面客户端的远端设备 Token 持久化存储。
 *
 * 配置文件位于 `<configDir>/host-tokens.json`（权限 `0600`），按归一化后的 `host:port`
 * 端点保存已配对远端主机的 `{ deviceId, token }`；仅在 Electron 主进程读写，
 * 绝不落入渲染进程存储。
 */
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/** 单台已配对远端主机的设备凭据。 */
export interface StoredHostToken {
	/** 宿主机分配的稳定设备标识 */
	readonly deviceId: string;
	/** 宿主机签发的设备认证 Token */
	readonly token: string;
}

/** 落盘的凭据表结构。 */
interface StoredHostTokensFile {
	version: 1;
	tokens: Record<string, StoredHostToken>;
}

/** 构造选项。 */
export interface HostTokenStoreOptions {
	/** 配置文件绝对路径（通常为 `<configDir>/host-tokens.json`） */
	readonly file: string;
}

/** 归一化端点键：去首尾空白并转小写，确保同一 `host:port` 命中唯一记录。 */
function normalizeKey(endpoint: string): string {
	return endpoint.trim().toLowerCase();
}

/** 远端主机设备 Token 存储。 */
export class HostTokenStore {
	private readonly file: string;
	private readonly tokens = new Map<string, StoredHostToken>();
	private writeChain: Promise<void> = Promise.resolve();

	constructor(options: HostTokenStoreOptions) {
		this.file = options.file;
	}

	/** 从磁盘加载已有 Token；文件缺失或损坏时视为空表。 */
	async load(): Promise<void> {
		this.tokens.clear();
		try {
			const text = await readFile(this.file, "utf8");
			const parsed = JSON.parse(text) as Partial<StoredHostTokensFile>;
			if (typeof parsed.tokens !== "object" || parsed.tokens === null || Array.isArray(parsed.tokens)) {
				return;
			}
			for (const [endpoint, record] of Object.entries(parsed.tokens)) {
				if (typeof record !== "object" || record === null) {
					continue;
				}
				const candidate = record as Partial<StoredHostToken>;
				if (
					typeof candidate.deviceId === "string" &&
					candidate.deviceId.length > 0 &&
					typeof candidate.token === "string" &&
					candidate.token.length > 0
				) {
					this.tokens.set(normalizeKey(endpoint), {
						deviceId: candidate.deviceId,
						token: candidate.token,
					});
				}
			}
		} catch {
			// 首次运行尚无文件或损坏时保持空表
		}
	}

	/** 按端点读取已配对设备 Token。 */
	get(endpoint: string): StoredHostToken | undefined {
		return this.tokens.get(normalizeKey(endpoint));
	}

	/** 保存或覆盖指定端点的设备 Token 并以 `0600` 原子落盘。 */
	async set(endpoint: string, record: StoredHostToken): Promise<void> {
		const key = normalizeKey(endpoint);
		if (key.length === 0) {
			return;
		}
		this.tokens.set(key, { deviceId: record.deviceId, token: record.token });
		await this.save();
	}

	/** 删除指定端点的设备 Token 并落盘（用户删除主机记录时调用）。 */
	async delete(endpoint: string): Promise<boolean> {
		const key = normalizeKey(endpoint);
		if (!this.tokens.delete(key)) {
			return false;
		}
		await this.save();
		return true;
	}

	private save(): Promise<void> {
		const payload: StoredHostTokensFile = {
			version: 1,
			tokens: Object.fromEntries(this.tokens.entries()),
		};
		const text = `${JSON.stringify(payload, null, 2)}\n`;
		this.writeChain = this.writeChain
			.catch(() => undefined)
			.then(async () => {
				await mkdir(dirname(this.file), { recursive: true });
				const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
				await writeFile(tmp, text, { encoding: "utf8", mode: 0o600 });
				await chmod(tmp, 0o600).catch(() => undefined);
				await rename(tmp, this.file);
			});
		return this.writeChain;
	}
}
