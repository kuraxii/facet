/**
 * 主机侧扩展与技能包（pi package）管理封装。
 *
 * 复用 pi SDK 的 `DefaultPackageManager`（`commandOutput: "capture"`，避免在守护进程里阻塞等待终端交互），
 * 提供包列表与资源计数、安装、卸载与更新；同时在 `listHostPackages` 中汇总包级解析/安装诊断。
 */
import {
	DefaultPackageManager,
	type ResolvedPaths,
	type ResolvedResource,
	type SettingsManager,
} from "@earendil-works/pi-coding-agent";
import type { PackageInfo, PackageListResult } from "@facet/protocol";

/** `DefaultPackageManager.listConfiguredPackages()` 返回的单条配置项形状。 */
export interface ConfiguredPackageEntry {
	/** 包来源标识 */
	source: string;
	/** 配置作用域 */
	scope: "user" | "project";
	/** 是否带过滤规则 */
	filtered: boolean;
	/** 本地已安装路径 */
	installedPath?: string;
}

function createPackageManager(agentDir: string, settingsManager: SettingsManager): DefaultPackageManager {
	return new DefaultPackageManager({
		cwd: agentDir,
		agentDir,
		settingsManager,
		commandOutput: "capture",
	});
}

function countBySource(resources: readonly ResolvedResource[], source: string): number {
	let count = 0;
	for (const item of resources) {
		if (item.enabled && item.metadata.origin === "package" && item.metadata.source === source) {
			count += 1;
		}
	}
	return count;
}

/** 将已配置包与解析结果拼装成面向协议层的 `PackageListResult`。 */
export function buildPackageListResult(
	configured: readonly ConfiguredPackageEntry[],
	resolved: ResolvedPaths,
): PackageListResult {
	const failureBySource = new Map<string, string>();
	const issues: string[] = [];
	for (const failure of resolved.installFailures ?? []) {
		failureBySource.set(failure.source, failure.message);
		issues.push(`${failure.source}: ${failure.message}`);
	}

	const packages: PackageInfo[] = configured
		.map((pkg): PackageInfo => {
			const issue = failureBySource.get(pkg.source);
			return {
				source: pkg.source,
				scope: pkg.scope,
				installed: pkg.installedPath !== undefined,
				...(pkg.installedPath === undefined ? {} : { installedPath: pkg.installedPath }),
				filtered: pkg.filtered,
				extensionCount: countBySource(resolved.extensions, pkg.source),
				skillCount: countBySource(resolved.skills, pkg.source),
				promptCount: countBySource(resolved.prompts, pkg.source),
				themeCount: countBySource(resolved.themes, pkg.source),
				...(issue === undefined ? {} : { issue }),
			};
		})
		.sort((a, b) => a.source.localeCompare(b.source));

	return { packages, issues };
}

/** 列出当前主机配置的扩展与技能包、各包启用的资源数量及安装诊断。 */
export async function listHostPackages(
	agentDir: string,
	settingsManager: SettingsManager,
): Promise<PackageListResult> {
	const manager = createPackageManager(agentDir, settingsManager);
	const configured = manager.listConfiguredPackages();
	// 查询列表时不自动触发网络下载，缺包直接跳过并在诊断里如实呈现
	const resolved = await manager.resolve(async () => "skip");
	return buildPackageListResult(configured, resolved);
}

/** 安装扩展/技能包并写入全局 settings，返回最新清单。 */
export async function installHostPackage(
	agentDir: string,
	settingsManager: SettingsManager,
	source: string,
): Promise<PackageListResult> {
	const trimmed = source.trim();
	if (trimmed.length === 0) {
		throw new Error("Package source is required");
	}
	const manager = createPackageManager(agentDir, settingsManager);
	await manager.installAndPersist(trimmed, { local: false });
	return await listHostPackages(agentDir, settingsManager);
}

/** 卸载扩展/技能包并从全局 settings 移除，返回最新清单。 */
export async function removeHostPackage(
	agentDir: string,
	settingsManager: SettingsManager,
	source: string,
): Promise<PackageListResult> {
	const trimmed = source.trim();
	if (trimmed.length === 0) {
		throw new Error("Package source is required");
	}
	const manager = createPackageManager(agentDir, settingsManager);
	await manager.removeAndPersist(trimmed, { local: false });
	return await listHostPackages(agentDir, settingsManager);
}

/** 更新指定或全部已配置的扩展/技能包，返回最新清单。 */
export async function updateHostPackages(
	agentDir: string,
	settingsManager: SettingsManager,
	source?: string,
): Promise<PackageListResult> {
	const trimmed = source?.trim();
	const manager = createPackageManager(agentDir, settingsManager);
	await manager.update(trimmed && trimmed.length > 0 ? trimmed : undefined);
	return await listHostPackages(agentDir, settingsManager);
}
