/**
 * 跨主机联合会话标识与活跃目标。
 *
 * 多主机并发运行时，不同主机上可能存在同名目录或路径相同的会话文件；全部选中态、
 * 草稿与归档索引统一使用 `(endpoint, file)` 联合标识。
 */

import { isScratchCwd } from "@facet/ui";

/** `(endpoint, file)` 联合键，形式为 `<endpoint>::<file>`。 */
export type SessionKey = `${string}::${string}`;

/** 当前主工作区正在查看的会话目标。 */
export interface ActiveTarget {
	/** 所属主机端点（本机为 `local`） */
	readonly endpoint: string;
	/** 会话文件或 ACP 定位符 */
	readonly file: string;
}

/** 生成 `(endpoint, file)` 联合会话键。 */
export function toSessionKey(endpoint: string, file: string): SessionKey {
	return `${endpoint}::${file}`;
}

/** 比较两个活跃目标是否指向同一台主机的同一条会话。 */
export function sameTarget(left: ActiveTarget | undefined, right: ActiveTarget | undefined): boolean {
	if (left === right) {
		return true;
	}
	if (left === undefined || right === undefined) {
		return false;
	}
	return left.endpoint === right.endpoint && left.file === right.file;
}

/**
 * 新建会话引导页的落点：主机与项目目录成对存在，切主机天然清零目录。
 */
export interface DraftTarget {
	/** 目标主机端点（本机为 `local`） */
	readonly endpoint: string;
	/** 该主机上选定的项目目录；`undefined` 表示无项目 */
	readonly cwd: string | undefined;
}

/** 切换引导页目标主机，并原子性地清空上一台主机的项目目录。 */
export function switchDraftHost(current: DraftTarget, endpoint: string): DraftTarget {
	if (current.endpoint === endpoint) {
		return current;
	}
	return { endpoint, cwd: undefined };
}

/** 设置当前引导页主机的项目目录；空串与 scratch 目录统一收口为 `undefined`。 */
export function setDraftProject(current: DraftTarget, cwd: string | undefined): DraftTarget {
	const nextCwd = cwd !== undefined && cwd.length > 0 && !isScratchCwd(cwd) ? cwd : undefined;
	if (current.cwd === nextCwd) {
		return current;
	}
	return { endpoint: current.endpoint, cwd: nextCwd };
}
