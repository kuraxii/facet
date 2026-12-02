/**
 * 全局多主机终端池的纯状态与计算逻辑。
 *
 * 终端不再绑定于单一会话或单一主机：每条终端按 `${endpoint}::${id}` 全局唯一索引，
 * 支持在同一条标签栏里同时挂载本机与多台远程主机的终端实例。本模块不碰 React 与 DOM，
 * 供 `useGlobalTerminals` 与单测共用。
 */
import type { TerminalInfo } from "@facet/protocol";

/** 全局终端池里的一条终端项。 */
export interface GlobalTerminalEntry {
	/** 全局唯一键 `${endpoint}::${info.id}` */
	readonly key: string;
	/** 所属主机端点 */
	readonly endpoint: string;
	/** 所属主机展示名 */
	readonly hostLabel: string;
	/** 是否本机 */
	readonly isLocal: boolean;
	/** 服务端终端信息 */
	readonly info: TerminalInfo;
}

/** 生成全局唯一的终端项键。 */
export function terminalEntryKey(endpoint: string, terminalId: string): string {
	return `${endpoint}::${terminalId}`;
}

/** 过滤主机重启前遗留的 `restored` 空壳记录，只保留当前运行期终端（含刚退出但仍可回看的）。 */
export function liveTerminalsOf(terminals: readonly TerminalInfo[]): TerminalInfo[] {
	return terminals.filter((item) => !item.restored);
}

/**
 * 用指定主机最新拉回的终端清单同步全局列表：
 * - 该主机原有且仍存活的项保持在原位并刷新其元信息与主机名；
 * - 该主机已消失或变成 `restored` 空壳的项被移除；
 * - 该主机新出现的存活终端追加到列表末尾；
 * - 其它主机的终端保持原样不动。
 */
export function syncHostTerminals(
	current: readonly GlobalTerminalEntry[],
	host: { endpoint: string; label: string; isLocal: boolean },
	terminals: readonly TerminalInfo[],
): GlobalTerminalEntry[] {
	const live = liveTerminalsOf(terminals);
	const liveById = new Map(live.map((item) => [item.id, item]));
	const next: GlobalTerminalEntry[] = [];

	for (const entry of current) {
		if (entry.endpoint !== host.endpoint) {
			next.push(entry);
			continue;
		}
		const fresh = liveById.get(entry.info.id);
		if (fresh === undefined) {
			continue;
		}
		liveById.delete(entry.info.id);
		next.push({
			...entry,
			hostLabel: host.label,
			info: fresh,
		});
	}

	for (const item of liveById.values()) {
		next.push({
			key: terminalEntryKey(host.endpoint, item.id),
			endpoint: host.endpoint,
			hostLabel: host.label,
			isLocal: host.isLocal,
			info: item,
		});
	}

	return next;
}

/** 将单个新建或更新的终端写入全局列表（已存在则原地刷新，否则追加到末尾）。 */
export function upsertHostTerminal(
	current: readonly GlobalTerminalEntry[],
	host: { endpoint: string; label: string; isLocal: boolean },
	info: TerminalInfo,
): GlobalTerminalEntry[] {
	if (info.restored) {
		return [...current];
	}
	const key = terminalEntryKey(host.endpoint, info.id);
	const index = current.findIndex((item) => item.key === key);
	const nextEntry: GlobalTerminalEntry = {
		key,
		endpoint: host.endpoint,
		hostLabel: host.label,
		isLocal: host.isLocal,
		info,
	};
	if (index < 0) {
		return [...current, nextEntry];
	}
	return [...current.slice(0, index), nextEntry, ...current.slice(index + 1)];
}

/** 原地记录某个终端的退出码（进程退出后保留标签，直到用户手动关闭）。 */
export function markTerminalExited(
	current: readonly GlobalTerminalEntry[],
	key: string,
	exitCode: number,
): GlobalTerminalEntry[] {
	return current.map((entry) =>
		entry.key === key && entry.info.exit === null
			? { ...entry, info: { ...entry.info, exit: { exitCode } } }
			: entry,
	);
}

/** 断开或删除某台主机时，清除属于该主机的全部终端项。 */
export function removeHostTerminals(
	current: readonly GlobalTerminalEntry[],
	endpoint: string,
): GlobalTerminalEntry[] {
	const next = current.filter((entry) => entry.endpoint !== endpoint);
	return next.length === current.length ? [...current] : next;
}

/** 移除单个终端项。 */
export function removeTerminalEntry(
	current: readonly GlobalTerminalEntry[],
	key: string,
): GlobalTerminalEntry[] {
	const next = current.filter((entry) => entry.key !== key);
	return next.length === current.length ? [...current] : next;
}

/** 关掉指定终端标签后计算下一条应激活的键（优先右侧相邻，其次左侧相邻）。 */
export function nextActiveKeyOnRemove(
	current: readonly GlobalTerminalEntry[],
	removingKey: string,
	activeKey: string | undefined,
): string | undefined {
	if (activeKey !== removingKey) {
		return activeKey !== undefined &&
			current.some((item) => item.key === activeKey && item.key !== removingKey)
			? activeKey
			: current.find((item) => item.key !== removingKey)?.key;
	}
	const index = current.findIndex((item) => item.key === removingKey);
	if (index < 0) {
		return current[current.length - 1]?.key;
	}
	return current[index + 1]?.key ?? current[index - 1]?.key;
}

/** 解析当前应高亮的终端键：优先保留 `preferredKey`，不在列表里时回退最后一条。 */
export function resolveActiveTerminalKey(
	current: readonly GlobalTerminalEntry[],
	preferredKey: string | undefined,
): string | undefined {
	if (preferredKey !== undefined && current.some((item) => item.key === preferredKey)) {
		return preferredKey;
	}
	return current[current.length - 1]?.key;
}

/** 从路径或 shell 提取简短的标签名：取目录最后一段，根路径或空串回落到 shell 可执行名。 */
export function terminalShortName(info: Pick<TerminalInfo, "cwd" | "shell">): string {
	const dirTail = info.cwd
		.split(/[\\/]+/)
		.filter((part) => part.length > 0)
		.at(-1);
	if (dirTail !== undefined) {
		return dirTail;
	}
	const shellTail = info.shell
		.split(/[\\/]+/)
		.filter((part) => part.length > 0)
		.at(-1);
	return shellTail ?? info.shell;
}

/** 自动按当前主机拉起首个默认终端所需的纯条件快照。 */
export interface AutoOpenGlobalTerminalInput {
	/** 工作区当前是否正展示着终端标签 */
	readonly isTerminalTabActive: boolean;
	/** 全局终端列表当前是否为空 */
	readonly entryCount: number;
	/** 当前目标主机是否允许打开终端 */
	readonly targetCanUseTerminal: boolean;
	/** 当前目标主机是否已完成本连接代次的清单同步 */
	readonly targetSynced: boolean;
	/** 当前停留在终端页期间用户是否刚手动关空了所有标签（避免关完立刻又弹一个） */
	readonly suppressed: boolean;
}

/** 判定进入空终端页时是否应当自动在当前主机打开一个终端。 */
export function shouldAutoOpenGlobalTerminal(input: AutoOpenGlobalTerminalInput): boolean {
	return (
		input.isTerminalTabActive &&
		input.entryCount === 0 &&
		input.targetCanUseTerminal &&
		input.targetSynced &&
		!input.suppressed
	);
}
