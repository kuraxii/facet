/**
 * 新建会话引导页的上下文记忆（纯逻辑，不依赖 React 或 DOM）。
 *
 * 按主机端点记住上次使用的项目目录、Agent 与模型参数，并把这条记忆回填到引导页的选择器上，
 * 切主机或重启后不用重新选一遍。
 */
import type { ThinkingLevel } from "@facet/protocol";

const DRAFT_CONTEXT_KEY = "facet.draftContext.v1";

/** 单台主机记住的新建会话参数。 */
export interface DraftContextMemory {
	/** 项目目录（空串或未设表示未关联项目） */
	cwd?: string;
	/** Agent 标识 */
	agentId?: string;
	/** Pi 模型提供方 */
	modelProvider?: string;
	/** Pi 模型标识 */
	modelId?: string;
	/** Pi 思考档位 */
	thinkingLevel?: ThinkingLevel;
}

/** 持久化的新建会话上下文仓库。 */
export interface DraftContextStore {
	/** 各端点最后一次选择的上下文 */
	byEndpoint: Record<string, DraftContextMemory>;
}

/** 最小存储契约。 */
export interface DraftContextStorage {
	getItem: (key: string) => string | null;
	setItem: (key: string, value: string) => void;
}

/**
 * 从本地存储读取新建上下文仓库，损坏时回退为空白仓库。
 *
 * 只认 `byEndpoint`：更早版本在这里还存过一份最近上下文列表，那部分已经移除，读到时直接忽略，
 * 下次写入就自然消失。
 */
export function readDraftContextStore(storage: DraftContextStorage): DraftContextStore {
	try {
		const raw = storage.getItem(DRAFT_CONTEXT_KEY);
		if (raw === null) {
			return { byEndpoint: {} };
		}
		const parsed = JSON.parse(raw) as unknown;
		if (typeof parsed !== "object" || parsed === null) {
			return { byEndpoint: {} };
		}
		const obj = parsed as { byEndpoint?: unknown };
		const byEndpoint: Record<string, DraftContextMemory> = {};
		if (typeof obj.byEndpoint === "object" && obj.byEndpoint !== null) {
			for (const [k, v] of Object.entries(obj.byEndpoint as Record<string, unknown>)) {
				if (typeof v === "object" && v !== null) {
					byEndpoint[k] = { ...(v as DraftContextMemory) };
				}
			}
		}
		return { byEndpoint };
	} catch {
		return { byEndpoint: {} };
	}
}

/** 将新建上下文仓库落盘。 */
export function writeDraftContextStore(storage: DraftContextStorage, store: DraftContextStore): void {
	storage.setItem(DRAFT_CONTEXT_KEY, JSON.stringify(store));
}

/** 更新某台主机的记住参数（返回新对象）。 */
export function updateEndpointDraftMemory(
	store: DraftContextStore,
	endpoint: string,
	patch: Partial<DraftContextMemory>,
): DraftContextStore {
	const current = store.byEndpoint[endpoint] ?? {};
	const nextEntry: DraftContextMemory = { ...current, ...patch };
	return {
		...store,
		byEndpoint: {
			...store.byEndpoint,
			[endpoint]: nextEntry,
		},
	};
}

/**
 * 从某台主机的记忆回填到引导页选择器的值。
 *
 * 字段缺省表示「匹配不上」，调用方保持它自己的默认值（未选择项目 / 首个可用 Agent）。
 */
export interface DraftSelectionTarget {
	/** 匹配到的项目目录 */
	cwd?: string;
	/** 匹配到的 Agent 标识 */
	agentId?: string;
}

/** 参与匹配的候选集合：值只有落在集合里才算匹配得上。 */
export interface DraftSelectionOptions {
	/** 目标主机上的项目目录 */
	cwds: readonly string[];
	/** 当前可用且启用的 Agent 标识 */
	agentIds: readonly string[];
}

/**
 * 把一台主机记住的上下文逐字段匹配到引导页的选择器。
 *
 * 只回填立得住的字段：项目目录已从清单里消失、Agent 已被禁用时那个字段就留空，避免把选择器
 * 带到一个不存在的值上。
 */
export function matchDraftContext(
	memory: DraftContextMemory | undefined,
	options: DraftSelectionOptions,
): DraftSelectionTarget {
	if (memory === undefined) {
		return {};
	}
	const target: DraftSelectionTarget = {};
	if (memory.cwd !== undefined && memory.cwd.length > 0 && options.cwds.includes(memory.cwd)) {
		target.cwd = memory.cwd;
	}
	if (memory.agentId !== undefined && options.agentIds.includes(memory.agentId)) {
		target.agentId = memory.agentId;
	}
	return target;
}
