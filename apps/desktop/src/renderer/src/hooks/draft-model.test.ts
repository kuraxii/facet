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
	it("用主机给的默认模型与档位", () => {
		const defaults: AgentDefaults = {
			initialModel: { provider: "linx-ipc", id: "worker" },
			initialThinkingLevel: "max",
		};
		const picked = pickDraftModel({ defaults, models });
		expect(picked.model?.id).toBe("worker");
		expect(picked.thinkingLevel).toBe("max");
	});

	it("默认模型不在可用清单里时留空", () => {
		const defaults: AgentDefaults = {
			initialModel: { provider: "newapi", id: "gone" },
			initialThinkingLevel: "low",
		};
		const picked = pickDraftModel({ defaults, models });
		expect(picked.model).toBeUndefined();
		expect(picked.thinkingLevel).toBeUndefined();
	});

	it("模型不支持的档位按最近的可用档夹紧，不回到空白", () => {
		const defaults: AgentDefaults = {
			initialModel: { provider: "linx-ipc", id: "worker" },
			initialThinkingLevel: "high",
		};
		const picked = pickDraftModel({ defaults, models });
		// high 往上最近的可用档是 max
		expect(picked.thinkingLevel).toBe("max");
	});

	it("不会思考的模型落到 off", () => {
		const defaults: AgentDefaults = {
			initialModel: { provider: "plain", id: "text-only" },
			initialThinkingLevel: "medium",
		};
		const picked = pickDraftModel({ defaults, models });
		expect(picked.thinkingLevel).toBe("off");
	});

	it("主机没有可用模型时留空，不拿清单外的值兜底", () => {
		const picked = pickDraftModel({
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
