import { describe, expect, it } from "vitest";
import { isBlankModelRow, mergeFetchedModels, modelRow, rewriteModelRow } from "./provider-model-row.ts";

describe("从上游拉回同一标识的模型", () => {
	const row = modelRow({
		id: "deepseek-flash",
		name: "我自己起的名字",
		contextWindow: 64000,
		maxTokens: 4096,
		thinkingLevels: ["off", "high"],
	});

	it("整行按拉回来的那份重写", () => {
		const next = rewriteModelRow(row, {
			id: "deepseek-flash",
			name: "DeepSeek V4.1 Flash 1017",
			contextWindow: 1048576,
			maxTokens: 393216,
			thinkingLevels: ["off", "low", "high", "max"],
			input: ["text", "image"],
		});
		expect(next.key).toBe(row.key);
		expect(next.model).toEqual({
			id: "deepseek-flash",
			name: "DeepSeek V4.1 Flash 1017",
			contextWindow: 1048576,
			maxTokens: 393216,
			thinkingLevels: ["off", "low", "high", "max"],
			input: ["text", "image"],
		});
	});

	it("信息库里查不到时窗口与档位跟着清空", () => {
		const next = rewriteModelRow(row, { id: "deepseek-flash" });
		expect(next.model).toEqual({ id: "deepseek-flash", name: "我自己起的名字" });
	});

	it("展示名没给过就保留原来的,空名字存不进 models.json", () => {
		const named = modelRow({ id: "deepseek-flash", name: "原名" });
		expect(rewriteModelRow(named, { id: "deepseek-flash" }).model.name).toBe("原名");
		expect(rewriteModelRow(modelRow({ id: "x" }), { id: "x" }).model.name).toBeUndefined();
	});
});

describe("从上游拉回清单并合并当前表", () => {
	it("空白占位行会在拉到模型后自动移除", () => {
		const blank = modelRow();
		expect(isBlankModelRow(blank)).toBe(true);

		const merged = mergeFetchedModels(
			[blank],
			[
				{ id: "gpt-4o", name: "GPT-4o" },
				{ id: "o3", name: "o3" },
			],
		);
		expect(merged.map((item) => item.model)).toEqual([
			{ id: "gpt-4o", name: "GPT-4o" },
			{ id: "o3", name: "o3" },
		]);
	});

	it("已填过展示名等其它字段的半成品行会被保留", () => {
		const partial = modelRow({ id: "", name: "手填草稿" });
		const imageOnly = modelRow({ id: "", input: ["text", "image"] });
		expect(isBlankModelRow(partial)).toBe(false);
		expect(isBlankModelRow(imageOnly)).toBe(false);

		const merged = mergeFetchedModels([partial, modelRow(), imageOnly], [{ id: "gpt-4o", name: "GPT-4o" }]);
		expect(merged.map((item) => item.model)).toEqual([
			{ id: "", name: "手填草稿" },
			{ id: "", input: ["text", "image"] },
			{ id: "gpt-4o", name: "GPT-4o" },
		]);
	});

	it("拉回为空时保留原来的空白占位行", () => {
		const blank = modelRow();
		expect(mergeFetchedModels([blank], [])).toEqual([blank]);
	});
});
