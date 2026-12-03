/**
 * 新建会话引导页「项目选择器」的纯逻辑：合并项目条目、解析展示名与空/scratch 判定。
 */
import { baseName, isScratchCwd, samePath } from "./sidebar-model.ts";

/** 项目选择器的一条候选项。 */
export interface DraftProjectOption {
	/** 项目目录绝对路径 */
	path: string;
	/** 自定义展示名；缺省时回退取目录末段名 */
	name?: string | undefined;
}

/**
 * 归一化并生成项目清单。
 *
 * 优先采用主机持久化的 `projects`（支持别名与无会话项目）；未提供时回退到由会话反推的
 * `directories`，兼容只读历史版本端或静态测试桩。
 */
export function resolveDraftProjects(
	projects: readonly DraftProjectOption[] | undefined,
	directories: readonly string[],
): DraftProjectOption[] {
	const source: readonly DraftProjectOption[] = projects ?? directories.map((path) => ({ path }));
	const seen: DraftProjectOption[] = [];
	for (const entry of source) {
		if (entry.path.length === 0 || isScratchCwd(entry.path)) {
			continue;
		}
		if (seen.some((existing) => samePath(existing.path, entry.path))) {
			continue;
		}
		const trimmed = entry.name?.trim();
		seen.push({
			path: entry.path,
			name: trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined,
		});
	}
	return seen;
}

/**
 * 解析当前 `cwd` 在界面上的项目展示名；属于未选定或 scratch 目录时返回 `undefined`。
 */
export function resolveProjectDisplayName(
	cwd: string | undefined,
	projects?: readonly DraftProjectOption[],
): string | undefined {
	if (cwd === undefined || cwd.length === 0 || isScratchCwd(cwd)) {
		return undefined;
	}
	const matched = projects?.find((entry) => samePath(entry.path, cwd));
	const trimmed = matched?.name?.trim();
	if (trimmed !== undefined && trimmed.length > 0) {
		return trimmed;
	}
	return baseName(cwd) || cwd;
}
