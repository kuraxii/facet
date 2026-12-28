/**
 * 宿主插件注册表与私有凭据文件存储。
 *
 * 注册表复用 `writeFileAtomic` 原子替换避免崩溃截断；凭据文件同样采用临时文件原子替换、
 * 串行写队列与 POSIX `0600` 权限保护。
 */
import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { writeFileAtomic } from "@facet/agent";
import type { LoadedPlugin, PluginSecretStore, RegistryEntry, RegistryFile } from "./types.ts";

/** 从磁盘读取插件注册表；首次启动或解析失败时返回空表。 */
export async function loadRegistryFile(registryFile: string): Promise<RegistryFile> {
	try {
		const raw = JSON.parse(await readFile(registryFile, "utf8")) as Partial<RegistryFile>;
		if (typeof raw.plugins === "object" && raw.plugins !== null && !Array.isArray(raw.plugins)) {
			return { version: 1, plugins: raw.plugins as Record<string, RegistryEntry> };
		}
	} catch {
		// 首次启动尚无注册表
	}
	return { version: 1, plugins: {} };
}

/** 原子写回插件注册表。 */
export async function saveRegistryFile(
	registryFile: string,
	pluginsMap: ReadonlyMap<string, LoadedPlugin>,
): Promise<void> {
	const plugins: Record<string, RegistryEntry> = {};
	for (const [id, state] of pluginsMap) {
		plugins[id] = state.entry;
	}
	const payload: RegistryFile = { version: 1, plugins };
	await writeFileAtomic(registryFile, JSON.stringify(payload, null, 2));
}

/** 创建带 `0600` 权限保护、原子替换与串行写队列的插件凭据读写适配器。 */
export function createSecretStore(filePath: string): PluginSecretStore {
	let writeChain: Promise<void> = Promise.resolve();
	const readAll = async (): Promise<Record<string, string>> => {
		try {
			const raw = await readFile(filePath, "utf8");
			const parsed: unknown = JSON.parse(raw);
			if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
				return {};
			}
			const out: Record<string, string> = {};
			for (const [k, v] of Object.entries(parsed)) {
				if (typeof v === "string") {
					out[k] = v;
				}
			}
			return out;
		} catch {
			return {};
		}
	};
	const writeAll = async (map: Record<string, string>): Promise<void> => {
		const dir = dirname(filePath);
		await mkdir(dir, { recursive: true, mode: 0o700 });
		const tempFile = `${filePath}.${randomUUID()}.tmp`;
		try {
			await writeFile(tempFile, JSON.stringify(map, null, 2), { encoding: "utf8", mode: 0o600 });
			if (process.platform !== "win32") {
				await chmod(tempFile, 0o600).catch(() => undefined);
			}
			await rename(tempFile, filePath);
		} catch (error) {
			await rm(tempFile, { force: true }).catch(() => undefined);
			throw error;
		}
	};
	const enqueue = (task: () => Promise<void>): Promise<void> => {
		const next = writeChain.then(task, task);
		writeChain = next.then(
			() => undefined,
			() => undefined,
		);
		return next;
	};
	return {
		get: async (key) => (await readAll())[key],
		set: async (key, value) =>
			enqueue(async () => {
				const all = await readAll();
				all[key] = value;
				await writeAll(all);
			}),
		delete: async (key) =>
			enqueue(async () => {
				const all = await readAll();
				if (key in all) {
					delete all[key];
					await writeAll(all);
				}
			}),
	};
}
