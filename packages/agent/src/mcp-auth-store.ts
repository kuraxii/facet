/**
 * MCP HTTP OAuth 凭据文件存储，直接读写 `<agentDir>/mcp-auth.json`。
 *
 * 键格式与 pi SDK 保持完全一致（`${mcpNamespace(name)}|${normalizedUrl}`，兼容旧版纯 URL 键），
 * 因此桌面端在设置页或探测期间完成 OAuth 登录后，Pi 会话的内置 MCP 扩展无需再次授权即可直接复用。
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { mcpNamespace } from "@earendil-works/pi-mcp";
import type { McpOAuthServerStore, McpOAuthState } from "@earendil-works/pi-mcp/oauth";
import { writeFileAtomic } from "./atomic-write.ts";

const MCP_AUTH_FILENAME = "mcp-auth.json";

type StoredOAuthMap = Record<string, McpOAuthState>;

function storeKeys(name: string, serverUrl: string): { key: string; legacyKey: string } {
	let normalizedUrl = serverUrl;
	try {
		normalizedUrl = String(new URL(serverUrl));
	} catch {
		// URL 无效时退回原串，避免查询是否已登录时抛异常
	}
	return {
		key: `${mcpNamespace(name)}|${normalizedUrl}`,
		legacyKey: normalizedUrl,
	};
}

function readStates(filePath: string): StoredOAuthMap {
	if (!existsSync(filePath)) {
		return {};
	}
	try {
		const raw = readFileSync(filePath, "utf8").trim();
		if (raw.length === 0) {
			return {};
		}
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
			return {};
		}
		return parsed as StoredOAuthMap;
	} catch {
		return {};
	}
}

/** 面向单个 `<agentDir>/mcp-auth.json` 的并发安全凭据存储。 */
export class McpAuthFileStore {
	readonly filePath: string;
	private writeQueue: Promise<void> = Promise.resolve();
	private readonly refreshLocks = new Map<string, Promise<void>>();

	constructor(agentDir: string) {
		this.filePath = join(agentDir, MCP_AUTH_FILENAME);
	}

	/** 构造单个 MCP 服务器的 OAuth 状态存储与刷新锁适配器。 */
	forServer(name: string, serverUrl: string): McpOAuthServerStore {
		const { key, legacyKey } = storeKeys(name, serverUrl);
		return {
			load: async (): Promise<McpOAuthState | undefined> => {
				const states = readStates(this.filePath);
				if (states[key] !== undefined) {
					return states[key];
				}
				const legacy = states[legacyKey];
				if (legacy === undefined) {
					return undefined;
				}
				await this.mutate((draft) => {
					if (draft[key] === undefined && draft[legacyKey] !== undefined) {
						draft[key] = draft[legacyKey];
						delete draft[legacyKey];
					}
				});
				return legacy;
			},
			save: async (state: McpOAuthState): Promise<void> => {
				await this.mutate((draft) => {
					draft[key] = state;
				});
			},
			withRefreshLock: async <T>(fn: () => Promise<T>): Promise<T> => {
				const previous = this.refreshLocks.get(key) ?? Promise.resolve();
				let release!: () => void;
				const current = new Promise<void>((resolve) => {
					release = resolve;
				});
				const tail = previous.then(() => current);
				this.refreshLocks.set(key, tail);
				await previous;
				try {
					return await fn();
				} finally {
					release();
					if (this.refreshLocks.get(key) === tail) {
						this.refreshLocks.delete(key);
					}
				}
			},
		};
	}

	/** 判断指定服务器在 `mcp-auth.json` 中是否存有有效 Token（含未过期/可刷新）。 */
	hasTokens(name: string, serverUrl: string): boolean {
		const { key, legacyKey } = storeKeys(name, serverUrl);
		const states = readStates(this.filePath);
		const state = states[key] ?? states[legacyKey];
		return state?.tokens?.access_token !== undefined && state.tokens.access_token.length > 0;
	}

	/** 移除指定服务器的存储凭据；返回是否确实清除了记录。 */
	async remove(name: string, serverUrl: string): Promise<boolean> {
		const { key, legacyKey } = storeKeys(name, serverUrl);
		let removed = false;
		await this.mutate((draft) => {
			if (key in draft) {
				delete draft[key];
				removed = true;
			}
			if (legacyKey in draft) {
				delete draft[legacyKey];
				removed = true;
			}
		});
		return removed;
	}

	private async mutate(updater: (states: StoredOAuthMap) => void): Promise<void> {
		const run = this.writeQueue.then(async () => {
			const states = readStates(this.filePath);
			updater(states);
			mkdirSync(dirname(this.filePath), { recursive: true, mode: 0o700 });
			await writeFileAtomic(this.filePath, `${JSON.stringify(states, null, 2)}\n`);
		});
		this.writeQueue = run.catch(() => undefined);
		await run;
	}
}
