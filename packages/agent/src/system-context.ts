/**
 * 系统上下文变更的作用域定义与纯判定函数。
 *
 * 影响会话系统提示词、可用技能、扩展或 MCP 连接状态的配置落盘后，统一以作用域事件通知上层
 * 同步活跃会话，避免在每个 RPC 处理器里散落重载调用。
 */
import { normalizeProjectPath } from "./projects.ts";

/** 系统上下文变更的作用域：`global` 影响全部会话，`project` 只影响同目录会话。 */
export type SystemContextScope = { kind: "global" } | { kind: "project"; cwd: string };

/** 系统上下文变更监听器。 */
export type SystemContextListener = (scope: SystemContextScope) => void;

/** 判断指定作用域的系统上下文变更是否影响目标会话目录。 */
export function matchesSystemContextScope(scope: SystemContextScope, sessionCwd: string): boolean {
	if (scope.kind === "global") {
		return true;
	}
	if (scope.cwd.trim().length === 0 || sessionCwd.trim().length === 0) {
		return false;
	}
	return normalizeProjectPath(sessionCwd) === normalizeProjectPath(scope.cwd);
}

/** 无序比较两个字符串列表的集合内容是否相同。 */
export function sameStringSet(
	left: readonly string[] | undefined,
	right: readonly string[] | undefined,
): boolean {
	const leftSet = new Set(left ?? []);
	const rightSet = new Set(right ?? []);
	if (leftSet.size !== rightSet.size) {
		return false;
	}
	for (const item of leftSet) {
		if (!rightSet.has(item)) {
			return false;
		}
	}
	return true;
}
