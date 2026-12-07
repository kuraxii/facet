import type { AgentDefaults, ModelInfo, ThinkingLevel } from "@facet/protocol";
import { describe, expect, it } from "vitest";
import { pickDraftModel } from "./draft-model.ts";

/** 造一条模型条目，只写用例关心的字段。 */
function model(provider: string, id: string, thinkingLevels?: ThinkingLevel[]): ModelInfo {
	return {
		provider,
		id,
		name: id,
		api: "openai-completions",
		reasoning: thinkingLevels !== undefined && thinkingLevels.length > 1,
		contextWindow: 1000,
		maxTokens: 100,
		input: ["text"],
		...(thinkingLevels === undefined ? {} : { thinkingLevels }),
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	};
}

const models: ModelInfo[] = [
	model("newapi", "deepseek-flash", ["off", "low", "high", "max"]),
	model("linx-ipc", "worker", ["off", "max"]),
	model("plain", "text-only", []),
];

describe("pickDraftModel", () => {
	it("没有记住的选择时用主机给的默认模型与档位", () => {
		const defaults: AgentDefaults = {
			initialModel: { provider: "linx-ipc", id: "worker" },
			initialThinkingLevel: "max",
		};
		const picked = pickDraftModel({ memory: undefined, defaults, models });
		expect(picked.model?.id).toBe("worker");
		expect(picked.thinkingLevel).toBe("max");
	});

	it("记住的选择优先于主机默认，档位跟着它走", () => {
		const defaults: AgentDefaults = {
			initialModel: { provider: "linx-ipc", id: "worker" },
			initialThinkingLevel: "max",
		};
		const picked = pickDraftModel({
			memory: { modelProvider: "newapi", modelId: "deepseek-flash", thinkingLevel: "low" },
			defaults,
			models,
		});
		expect(picked.model?.id).toBe("deepseek-flash");
		expect(picked.thinkingLevel).toBe("low");
	});

	it("记住的模型已不在清单里时回到主机默认，档位仍按记住的算", () => {
		const defaults: AgentDefaults = {
			initialModel: { provider: "linx-ipc", id: "worker" },
			initialThinkingLevel: "max",
		};
		const picked = pickDraftModel({
			memory: { modelProvider: "newapi", modelId: "gone", thinkingLevel: "low" },
			defaults,
			models,
		});
		expect(picked.model?.id).toBe("worker");
		// worker 只支持 off / max，low 往上最近的是 max
		expect(picked.thinkingLevel).toBe("max");
	});

	it("只记住档位、还没选过模型时，档位不被主机默认顶掉", () => {
		const defaults: AgentDefaults = {
			initialModel: { provider: "linx-ipc", id: "worker" },
			initialThinkingLevel: "max",
		};
		const picked = pickDraftModel({
			memory: { agentId: "pi", thinkingLevel: "off" },
			defaults,
			models,
		});
		expect(picked.model?.id).toBe("worker");
		expect(picked.thinkingLevel).toBe("off");
	});

	it("记住的档位在当前模型上不支持时夹紧到它支持的那一档", () => {
		const defaults: AgentDefaults = {
			initialModel: { provider: "newapi", id: "deepseek-flash" },
			initialThinkingLevel: "high",
		};
		const picked = pickDraftModel({
			memory: { modelProvider: "linx-ipc", modelId: "worker", thinkingLevel: "high" },
			defaults,
			models,
		});
		expect(picked.model?.id).toBe("worker");
		expect(picked.thinkingLevel).toBe("max");
	});

	it("模型不支持的档位按最近的可用档夹紧，不回到空白", () => {
		const defaults: AgentDefaults = {
			initialModel: { provider: "linx-ipc", id: "worker" },
			initialThinkingLevel: "high",
		};
		const picked = pickDraftModel({ memory: undefined, defaults, models });
		// high 往上最近的可用档是 max
		expect(picked.thinkingLevel).toBe("max");
	});

	it("不会思考的模型落到 off", () => {
		const defaults: AgentDefaults = {
			initialModel: { provider: "plain", id: "text-only" },
			initialThinkingLevel: "medium",
		};
		const picked = pickDraftModel({ memory: undefined, defaults, models });
		expect(picked.thinkingLevel).toBe("off");
	});

	it("主机没有可用模型时留空，不拿清单外的值兜底", () => {
		const picked = pickDraftModel({
			memory: { modelProvider: "newapi", modelId: "deepseek-flash" },
			defaults: {
				initialModel: { provider: "newapi", id: "deepseek-flash" },
				initialThinkingLevel: "low",
			},
			models: [],
		});
		expect(picked.model).toBeUndefined();
		expect(picked.thinkingLevel).toBeUndefined();
	});
});
