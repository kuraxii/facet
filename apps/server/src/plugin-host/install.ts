/**
 * 宿主插件安装、远端更新检测与原子替换回滚。
 *
 * 将归档下载、GitHub Release 解析、Git 浅克隆与本地目录直挂的共享 staging 流程集中在此，
 * 避免安装与更新分支重复实现临时目录管理与异常清理。
 */
import { randomUUID } from "node:crypto";
import { rename, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { PluginSummary } from "@facet/protocol";
import { gitExec } from "../git-exec.ts";
import { warnLog } from "../log.ts";
import {
	downloadPluginArchive,
	extractTarGz,
	fetchLatestGitHubPluginRelease,
	isArchiveUrl,
	normalizeArchiveUrl,
	parseGitHubRepo,
} from "../plugin-archive.ts";
import {
	errorText,
	GIT_SHA_PATTERN,
	type LoadedPlugin,
	PluginHostError,
	type RegistryEntry,
	readManifestFromDir,
	toSummary,
} from "./types.ts";

/** Git 克隆超时时间（60s）。 */
const GIT_CLONE_TIMEOUT_MS = 60_000;
/** Git 远端 HEAD 探测超时时间（8s）。 */
const GIT_LS_REMOTE_TIMEOUT_MS = 8_000;

/** 判定来源字符串是否为 Git 仓库地址。 */
export function isGitSource(source: string): boolean {
	return source.startsWith("git:") || /^https?:\/\//i.test(source) || /\.git$/i.test(source);
}

/** 去除 `git:` 前缀得到真实仓库地址。 */
export function normalizeGitUrl(source: string): string {
	return source.startsWith("git:") ? source.slice(4).trim() : source.trim();
}

/** 读取本地仓库当前 HEAD 完整 commit SHA。 */
export async function readGitHeadCommit(dir: string): Promise<string | undefined> {
	const result = await gitExec
		.runRead(dir, ["rev-parse", "HEAD"], { timeoutMs: GIT_LS_REMOTE_TIMEOUT_MS })
		.catch(() => undefined);
	if (result === undefined || result.code !== 0) {
		return undefined;
	}
	const sha = result.stdout.trim().split(/\s+/)[0];
	return sha !== undefined && GIT_SHA_PATTERN.test(sha) ? sha.toLowerCase() : undefined;
}

/** 探测远端仓库 HEAD 完整 commit SHA。 */
export async function readRemoteHeadCommit(cwd: string, gitUrl: string): Promise<string | undefined> {
	const result = await gitExec
		.runRead(cwd, ["ls-remote", gitUrl, "HEAD"], { timeoutMs: GIT_LS_REMOTE_TIMEOUT_MS })
		.catch(() => undefined);
	if (result === undefined || result.code !== 0) {
		return undefined;
	}
	const firstLine = result.stdout.trim().split(/\r?\n/)[0];
	const sha = firstLine?.trim().split(/\s+/)[0];
	return sha !== undefined && GIT_SHA_PATTERN.test(sha) ? sha.toLowerCase() : undefined;
}

/** 安装/更新流程所需的宿主回调。 */
export interface PluginInstallCallbacks {
	pluginsDir: string;
	plugins: Map<string, LoadedPlugin>;
	fetchImpl: typeof fetch;
	deactivateState: (id: string, state: LoadedPlugin) => Promise<void>;
	loadEntry: (id: string, entry: RegistryEntry, preserveMetaFrom?: LoadedPlugin) => Promise<void>;
	saveRegistry: () => Promise<void>;
	onChanged: () => void;
	requirePlugin: (pluginId: string) => LoadedPlugin;
}

interface StagedInstall {
	pluginId: string;
	installPath: string;
	managed: boolean;
	normalizedSource: string;
	releaseTag?: string;
}

async function cloneToDir(cwd: string, gitUrl: string, targetDir: string): Promise<void> {
	const result = await gitExec.runRead(cwd, ["clone", "--depth", "1", gitUrl, targetDir], {
		timeoutMs: GIT_CLONE_TIMEOUT_MS,
	});
	if (result.code !== 0) {
		throw new PluginHostError(
			result.stderr.trim() || result.stdout.trim() || `git clone failed (${String(result.code)})`,
		);
	}
}

async function withTempDir<T>(pluginsDir: string, work: (tempDir: string) => Promise<T>): Promise<T> {
	const tempDir = join(pluginsDir, `.tmp-${randomUUID()}`);
	try {
		return await work(tempDir);
	} catch (error) {
		await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
		if (error instanceof PluginHostError) {
			throw error;
		}
		throw new PluginHostError(errorText(error));
	}
}

async function commitStagedDir(
	callbacks: PluginInstallCallbacks,
	tempDir: string,
	normalizedSource: string,
	releaseTag?: string,
): Promise<StagedInstall> {
	const manifest = await readManifestFromDir(tempDir);
	const targetDir = join(callbacks.pluginsDir, manifest.id);
	const existing = callbacks.plugins.get(manifest.id);
	if (existing !== undefined) {
		await callbacks.deactivateState(manifest.id, existing);
	}
	await rm(targetDir, { recursive: true, force: true });
	await rename(tempDir, targetDir);
	return {
		pluginId: manifest.id,
		installPath: targetDir,
		managed: true,
		normalizedSource,
		...(releaseTag === undefined ? {} : { releaseTag }),
	};
}

/** 安装来源为本地目录、Git 地址、GitHub 仓库或归档包 URL 的插件。 */
export async function installPluginFromSource(
	callbacks: PluginInstallCallbacks,
	rawSource: string,
): Promise<StagedInstall> {
	const source = rawSource.trim();
	if (source.length === 0) {
		throw new PluginHostError("Plugin source is required");
	}
	const githubRepo = parseGitHubRepo(source);
	if (isArchiveUrl(source)) {
		const archiveUrl = normalizeArchiveUrl(source);
		return await withTempDir(callbacks.pluginsDir, async (tempDir) => {
			const archive = await downloadPluginArchive(archiveUrl, callbacks.fetchImpl);
			await extractTarGz(archive, tempDir);
			return await commitStagedDir(callbacks, tempDir, `archive:${archiveUrl}`);
		});
	}
	if (githubRepo !== undefined) {
		return await withTempDir(callbacks.pluginsDir, async (tempDir) => {
			const release = await fetchLatestGitHubPluginRelease(
				githubRepo.owner,
				githubRepo.repo,
				callbacks.fetchImpl,
			);
			if (release !== undefined) {
				const archive = await downloadPluginArchive(release.downloadUrl, callbacks.fetchImpl);
				await extractTarGz(archive, tempDir);
				return await commitStagedDir(
					callbacks,
					tempDir,
					`github:${githubRepo.owner}/${githubRepo.repo}`,
					release.tag,
				);
			}
			const gitUrl = `https://github.com/${githubRepo.owner}/${githubRepo.repo}.git`;
			await cloneToDir(callbacks.pluginsDir, gitUrl, tempDir);
			return await commitStagedDir(callbacks, tempDir, `git:${gitUrl}`);
		});
	}
	if (isGitSource(source)) {
		const gitUrl = normalizeGitUrl(source);
		return await withTempDir(callbacks.pluginsDir, async (tempDir) => {
			await cloneToDir(callbacks.pluginsDir, gitUrl, tempDir);
			return await commitStagedDir(callbacks, tempDir, `git:${gitUrl}`);
		});
	}
	const resolvedDir = resolve(source);
	const info = await stat(resolvedDir).catch(() => undefined);
	if (info === undefined || !info.isDirectory()) {
		throw new PluginHostError(`Plugin directory not found: ${source}`);
	}
	const manifest = await readManifestFromDir(resolvedDir);
	const existing = callbacks.plugins.get(manifest.id);
	if (existing !== undefined) {
		await callbacks.deactivateState(manifest.id, existing);
	}
	return {
		pluginId: manifest.id,
		installPath: resolvedDir,
		managed: false,
		normalizedSource: `local:${resolvedDir}`,
	};
}

/** 原子替换托管插件目录；新版激活失败时自动回滚至旧目录。 */
async function swapPluginDirAtomically(
	callbacks: PluginInstallCallbacks,
	pluginId: string,
	state: LoadedPlugin,
	tempDir: string,
	nextMeta: { commit?: string; releaseTag?: string; latestCommit?: string; latestVersion?: string },
): Promise<PluginSummary> {
	const targetDir = state.entry.installPath;
	const backupDir = join(callbacks.pluginsDir, `.backup-${pluginId}-${randomUUID()}`);
	const prevCommit = state.entry.commit;
	const prevReleaseTag = state.entry.releaseTag;
	let movedOldToBackup = false;
	let movedNewToTarget = false;

	try {
		const nextManifest = await readManifestFromDir(tempDir);
		if (nextManifest.id !== pluginId) {
			throw new PluginHostError(`Updated manifest id '${nextManifest.id}' does not match '${pluginId}'`);
		}
		await callbacks.deactivateState(pluginId, state);
		await rename(targetDir, backupDir);
		movedOldToBackup = true;
		await rename(tempDir, targetDir);
		movedNewToTarget = true;

		if (nextMeta.commit !== undefined) {
			state.entry.commit = nextMeta.commit;
		}
		if (nextMeta.releaseTag !== undefined) {
			state.entry.releaseTag = nextMeta.releaseTag;
		}
		await callbacks.loadEntry(pluginId, state.entry);
		const nextState = callbacks.requirePlugin(pluginId);

		if (state.entry.enabled && nextState.error !== undefined) {
			const failureMessage = nextState.error;
			await callbacks.deactivateState(pluginId, nextState);
			await rm(targetDir, { recursive: true, force: true }).catch(() => undefined);
			await rename(backupDir, targetDir);
			movedOldToBackup = false;
			movedNewToTarget = false;
			state.entry.commit = prevCommit;
			state.entry.releaseTag = prevReleaseTag;
			await callbacks.loadEntry(pluginId, state.entry);
			callbacks.onChanged();
			throw new PluginHostError(`Update failed and rolled back: ${failureMessage}`);
		}

		await rm(backupDir, { recursive: true, force: true }).catch(() => undefined);
		if (nextMeta.latestCommit !== undefined) {
			nextState.latestCommit = nextMeta.latestCommit;
		}
		if (nextMeta.latestVersion !== undefined) {
			nextState.latestVersion = nextMeta.latestVersion;
		}
		nextState.updateAvailable = false;
		await callbacks.saveRegistry();
		callbacks.onChanged();
		return toSummary(pluginId, nextState);
	} catch (error) {
		if (movedOldToBackup && !movedNewToTarget) {
			await rename(backupDir, targetDir).catch(() => undefined);
		}
		if (error instanceof PluginHostError) {
			throw error;
		}
		throw new PluginHostError(errorText(error));
	}
}

/** 更新单个插件；`local:` / `dir:` 插件保留上一轮角标与版本状态后热重载。 */
export async function updateSinglePlugin(
	callbacks: PluginInstallCallbacks,
	pluginId: string,
): Promise<PluginSummary> {
	const state = callbacks.requirePlugin(pluginId);
	if (
		!state.entry.source.startsWith("github:") &&
		!state.entry.source.startsWith("archive:") &&
		!state.entry.source.startsWith("git:")
	) {
		await callbacks.deactivateState(pluginId, state);
		await callbacks.loadEntry(pluginId, state.entry, state);
		await callbacks.saveRegistry();
		callbacks.onChanged();
		return toSummary(pluginId, callbacks.requirePlugin(pluginId));
	}

	return await withTempDir(callbacks.pluginsDir, async (tempDir) => {
		if (state.entry.source.startsWith("github:")) {
			const repoRef = parseGitHubRepo(state.entry.source);
			if (repoRef === undefined) {
				throw new PluginHostError(`Invalid GitHub plugin source: ${state.entry.source}`);
			}
			const release = await fetchLatestGitHubPluginRelease(repoRef.owner, repoRef.repo, callbacks.fetchImpl);
			if (release === undefined) {
				throw new PluginHostError(`No release archive found for ${repoRef.owner}/${repoRef.repo}`);
			}
			const archive = await downloadPluginArchive(release.downloadUrl, callbacks.fetchImpl);
			await extractTarGz(archive, tempDir);
			return await swapPluginDirAtomically(callbacks, pluginId, state, tempDir, {
				releaseTag: release.tag,
				latestVersion: release.version,
			});
		}

		if (state.entry.source.startsWith("archive:")) {
			const archiveUrl = normalizeArchiveUrl(state.entry.source);
			const archive = await downloadPluginArchive(archiveUrl, callbacks.fetchImpl);
			await extractTarGz(archive, tempDir);
			return await swapPluginDirAtomically(callbacks, pluginId, state, tempDir, {});
		}

		const gitUrl = normalizeGitUrl(state.entry.source);
		await cloneToDir(callbacks.pluginsDir, gitUrl, tempDir);
		const newCommit = await readGitHeadCommit(tempDir);
		return await swapPluginDirAtomically(callbacks, pluginId, state, tempDir, {
			commit: newCommit,
			latestCommit: newCommit,
		});
	});
}

/** 并发检测全部 GitHub Release 与 Git 托管插件是否存在远端新版本。 */
export async function checkRemotePluginUpdates(callbacks: PluginInstallCallbacks): Promise<boolean> {
	const targets = [...callbacks.plugins.entries()].filter(
		([, state]) => state.entry.source.startsWith("github:") || state.entry.source.startsWith("git:"),
	);
	let changed = false;
	await Promise.all(
		targets.map(async ([_id, state]) => {
			if (state.entry.source.startsWith("github:")) {
				const repoRef = parseGitHubRepo(state.entry.source);
				if (repoRef === undefined) return;
				const release = await fetchLatestGitHubPluginRelease(
					repoRef.owner,
					repoRef.repo,
					callbacks.fetchImpl,
				).catch(() => undefined);
				if (release === undefined) return;
				const nextAvailable = release.tag !== state.entry.releaseTag;
				if (state.latestVersion !== release.version || state.updateAvailable !== nextAvailable) {
					state.latestVersion = release.version;
					state.updateAvailable = nextAvailable;
					changed = true;
				}
				return;
			}
			const gitUrl = normalizeGitUrl(state.entry.source);
			let localCommit = state.entry.commit;
			if (localCommit === undefined) {
				localCommit = await readGitHeadCommit(state.entry.installPath);
				if (localCommit !== undefined) {
					state.entry.commit = localCommit;
					changed = true;
				}
			}
			const remoteCommit = await readRemoteHeadCommit(callbacks.pluginsDir, gitUrl);
			if (remoteCommit === undefined) {
				return;
			}
			const nextAvailable = localCommit !== undefined ? remoteCommit !== localCommit : true;
			if (state.latestCommit !== remoteCommit || state.updateAvailable !== nextAvailable) {
				state.latestCommit = remoteCommit;
				state.updateAvailable = nextAvailable;
				changed = true;
			}
		}),
	);
	return changed;
}

/** 批量更新全部已检出新版本的托管插件。 */
export async function updateAllOutdatedPlugins(callbacks: PluginInstallCallbacks): Promise<string[]> {
	const candidates = [...callbacks.plugins.entries()]
		.filter(
			([, state]) =>
				(state.entry.source.startsWith("github:") || state.entry.source.startsWith("git:")) &&
				state.updateAvailable === true,
		)
		.map(([id]) => id);
	const updatedIds: string[] = [];
	for (const id of candidates) {
		try {
			await updateSinglePlugin(callbacks, id);
			updatedIds.push(id);
		} catch (error) {
			warnLog("plugins", `Failed to update plugin '${id}'`, { error });
		}
	}
	return updatedIds;
}
