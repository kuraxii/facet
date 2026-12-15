/**
 * 自定义提供方保存/删除后的在线会话与默认模型同步。
 *
 * `models.json` 更新并刷新 `ModelRuntime` 后，已打开的 Pi 会话仍持有旧的 `Model` 实例快照，
 * 界面上的当前模型芯片、思考档位与后续请求参数不会自动变化；若同时修改了 `Model ID`，
 * 已打开会话与全局默认模型还会继续指向已失效的旧标识。
 *
 * 本模块提供纯函数替换推导与针对 `SessionHub` 在线会话的广播同步。
 */
import { type ModelRef, PI_AGENT_ID } from "@facet/protocol";
import { warnLog } from "../log.ts";
import type { RpcContext } from "./context.ts";

/** 模型替换推导的输入。 */
export interface ModelReplacementInput {
	/** 刚被修改或删除的提供方标识 */
	readonly providerId: string;
	/** 当前会话或默认设置正在使用的模型标识 */
	readonly currentModelId: string;
	/** 变更前该提供方的模型标识顺序 */
	readonly beforeIds: readonly string[];
	/** 变更后该提供方的模型标识顺序 */
	readonly afterIds: readonly string[];
	/** 提供方被删除或清空时的全局兜底模型 */
	readonly fallback?: ModelRef;
}

/** 模型替换推导结果。 */
export interface ModelReplacementResult {
	/** 目标模型引用 */
	readonly ref: ModelRef;
	/** 模型标识本身发生变更时需要写盘持久化；仅改展示名或参数时不污染会话记录 */
	readonly persist: boolean;
}

/**
 * 推导某个提供方变更后，原使用 `currentModelId` 的会话应切换到的模型。
 *
 * 1. `Model ID` 仍在变更后清单内：保持同 ID，仅重绑刷新后的新模型对象（`persist: false`）；
 * 2. `Model ID` 被原位重命名（清单长度不变且同下标出现新 ID）：精确跟随该行的新 ID；
 * 3. `Model ID` 被删但同提供方仍有其他模型：退到同提供方的首个模型；
 * 4. 整个提供方被删除：退到全局可用兜底模型（若有）。
 */
export function resolveModelReplacement(input: ModelReplacementInput): ModelReplacementResult | undefined {
	const { providerId, currentModelId, beforeIds, afterIds, fallback } = input;
	if (afterIds.includes(currentModelId)) {
		return { ref: { provider: providerId, id: currentModelId }, persist: false };
	}
	if (afterIds.length > 0) {
		const oldIndex = beforeIds.indexOf(currentModelId);
		const inPlace = oldIndex >= 0 && beforeIds.length === afterIds.length ? afterIds[oldIndex] : undefined;
		const nextId = inPlace ?? afterIds[0];
		if (nextId !== undefined) {
			return { ref: { provider: providerId, id: nextId }, persist: true };
		}
	}
	return fallback === undefined ? undefined : { ref: fallback, persist: true };
}

/**
 * 提供方配置落盘并刷新运行时目录后，同步全局默认模型与所有空闲中的在线 Pi 会话。
 *
 * 每条在线会话通过 `agent.setModel` 换上新的 `Model` 实例并广播 `session/modelChanged`，
 * 界面芯片、思考档位、图片能力与后续上游请求立刻生效。
 */
export async function syncProviderModels(
	context: RpcContext,
	providerId: string,
	beforeIds: readonly string[],
): Promise<void> {
	const afterIds = context.factory.models(providerId).map((model) => model.id);
	let fallback: ModelRef | undefined;
	if (afterIds.length === 0) {
		const available = await context.factory.availableModels().catch(() => []);
		const first = available[0];
		if (first !== undefined) {
			fallback = { provider: first.provider, id: first.id };
		}
	}

	// 1. 同步 pi 全局默认模型：仅当默认模型属于该提供方且旧 ID 已失效时改写
	const defaults = context.factory.agentDefaults();
	if (defaults.model?.provider === providerId && !afterIds.includes(defaults.model.id)) {
		const replacement = resolveModelReplacement({
			providerId,
			currentModelId: defaults.model.id,
			beforeIds,
			afterIds,
			...(fallback === undefined ? {} : { fallback }),
		});
		if (replacement !== undefined) {
			try {
				await context.factory.setAgentDefaults({ model: replacement.ref });
			} catch (error) {
				warnLog("models", "Failed to sync default model after provider update", { providerId, error });
			}
		}
	}

	// 2. 同步所有已打开且空闲的 Pi 会话：重绑最新 Model 对象并触发 session/modelChanged 广播
	for (const agent of context.hub.openAgents()) {
		if (agent.agentId !== PI_AGENT_ID || agent.isBusy) {
			continue;
		}
		const current = agent.snapshot().model;
		if (current === undefined || current.provider !== providerId) {
			continue;
		}
		const replacement = resolveModelReplacement({
			providerId,
			currentModelId: current.id,
			beforeIds,
			afterIds,
			...(fallback === undefined ? {} : { fallback }),
		});
		if (replacement === undefined) {
			continue;
		}
		try {
			await agent.setModel(replacement.ref, { persist: replacement.persist });
		} catch (error) {
			warnLog("models", "Failed to sync open session model after provider update", {
				sessionId: agent.id,
				providerId,
				error,
			});
		}
	}
}
