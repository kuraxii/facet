/**
 * 新建会话面板显示哪个模型与哪一档思考（纯逻辑，不依赖 React）。
 *
 * 面板要把「这条会话开局时会用的模型」显示出来，取值只有两个来源：主机给出的实际开局配置
 * （`agentDefaults` 的 `initialModel` / `initialThinkingLevel`），以及本机记住的上次选择。候选清单
 * 是主机给的可用模型，记住的模型不在清单里就当没选过，避免显示一个这台主机上没有的模型。
 *
 * 模型与档位分别取值：档位是这台主机上的偏好，不跟着模型记忆走。只在记到模型时才认档位，
 * 会让「先改档位、还没选过模型」的那一次选择在下一次重算时被主机的默认值顶掉。
 */
import type { AgentDefaults, ModelInfo, ThinkingLevel } from "@facet/protocol";
import type { DraftContextMemory } from "@facet/ui";

/** 七档，从低到高。夹紧档位时按这个顺序找最近的可用档。 */
const LEVEL_ORDER: readonly ThinkingLevel[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

/** 面板要显示的模型与思考档位。 */
export interface DraftModelPick {
	/** 模型；主机上没有可用模型时为空 */
	model: ModelInfo | undefined;
	/** 思考档位，总是具体的一档；没有可用模型时为空 */
	thinkingLevel: ThinkingLevel | undefined;
}

/** 取值的输入。 */
export interface DraftModelInput {
	/** 本机记住的上次选择 */
	memory: DraftContextMemory | undefined;
	/** 主机上 pi 的默认设置与它实际开局的那一对 */
	defaults: AgentDefaults;
	/** 主机此刻可用的模型清单 */
	models: readonly ModelInfo[];
}

/**
 * 算出面板要显示的模型与档位。
 *
 * 记忆下来的选择优先于主机的默认设置：用户在面板里挑过，下次进来还是那个模型、那一档。
 * 两处各自回退，档位最后按选出的模型能力夹紧成它支持的一档，界面不会停在「由模型决定」上。
 * 重算因此是幂等的：只要记忆还在，同一份输入总是算出同一个结果，用户刚做的选择不会被顶回默认。
 */
export function pickDraftModel(input: DraftModelInput): DraftModelPick {
	const initialModel = input.defaults.initialModel ?? input.defaults.model;
	const initialLevel = input.defaults.initialThinkingLevel ?? input.defaults.thinkingLevel;
	const remembered = findModel(input.models, input.memory?.modelProvider, input.memory?.modelId);
	const model = remembered ?? findModel(input.models, initialModel?.provider, initialModel?.id);
	return { model, thinkingLevel: clampLevel(model, input.memory?.thinkingLevel ?? initialLevel) };
}

/** 按提供方与标识在清单里找模型，任一项缺省都算没选过。 */
function findModel(
	models: readonly ModelInfo[],
	provider: string | undefined,
	id: string | undefined,
): ModelInfo | undefined {
	if (provider === undefined || id === undefined) {
		return undefined;
	}
	return models.find((item) => item.provider === provider && item.id === id);
}

/**
 * 把档位夹到模型支持的那一档。
 *
 * 与 pi 的 `clampThinkingLevel` 同一条规则：支持就原样，否则先往上找，再往下找，都没有就从
 * 最低一档起。不会思考的模型交回 `off`，主机没给档位清单时不动传进来的值。
 */
function clampLevel(
	model: ModelInfo | undefined,
	level: ThinkingLevel | undefined,
): ThinkingLevel | undefined {
	if (model === undefined) {
		return undefined;
	}
	const levels = model.thinkingLevels;
	if (levels === undefined) {
		return level;
	}
	if (levels.length === 0) {
		return "off";
	}
	if (level !== undefined && levels.includes(level)) {
		return level;
	}
	const start = level === undefined ? 0 : LEVEL_ORDER.indexOf(level);
	for (let index = start; index < LEVEL_ORDER.length; index += 1) {
		const candidate = LEVEL_ORDER[index];
		if (candidate !== undefined && levels.includes(candidate)) {
			return candidate;
		}
	}
	for (let index = start - 1; index >= 0; index -= 1) {
		const candidate = LEVEL_ORDER[index];
		if (candidate !== undefined && levels.includes(candidate)) {
			return candidate;
		}
	}
	return levels[0];
}
