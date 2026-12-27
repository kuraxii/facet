/**
 * 声明式原生插件页纯逻辑单测。
 */
import type { ModelInfo } from "@facet/protocol";
import { describe, expect, it } from "vitest";
import {
	buildDeclarativeModelOptions,
	extractRpcActionFeedback,
	modelKeyFromRef,
	modelRefFromKey,
	toSafeSvgImageSrc,
} from "./plugin-declarative-model.ts";

describe("toSafeSvgImageSrc", () => {
	it("将安全 SVG 编码为 data URL", () => {
		const src = toSafeSvgImageSrc('<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>');
		expect(src).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
	});

	it("拒绝非 SVG 或包含脚本与事件属性的载荷", () => {
		expect(toSafeSvgImageSrc("<div>not svg</div>")).toBeUndefined();
		expect(toSafeSvgImageSrc("<svg><script>alert(1)</script></svg>")).toBeUndefined();
		expect(toSafeSvgImageSrc('<svg onload="alert(1)"></svg>')).toBeUndefined();
		expect(toSafeSvgImageSrc("<svg><foreignObject></foreignObject></svg>")).toBeUndefined();
		expect(toSafeSvgImageSrc('<svg><a href="javascript:alert(1)"></a></svg>')).toBeUndefined();
	});
});

describe("buildDeclarativeModelOptions", () => {
	const models: ModelInfo[] = [
		{
			id: "gpt-4o",
			name: "GPT-4o",
			provider: "openai",
			api: "openai-responses",
			reasoning: false,
			input: ["text"],
			contextWindow: 128000,
			maxTokens: 4096,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		},
	];

	it("按自动化页格式生成选项并保留不在可用列表里的已保存模型", () => {
		const opts = buildDeclarativeModelOptions(
			models,
			{ provider: "legacy", id: "old-model" },
			"跟随默认模型",
		);
		expect(opts).toEqual([
			{ value: "", label: "跟随默认模型" },
			{ value: "openai/gpt-4o", label: "GPT-4o (openai)" },
			{ value: "legacy/old-model", label: "old-model (legacy)" },
		]);
		expect(modelKeyFromRef({ provider: "openai", id: "gpt-4o" })).toBe("openai/gpt-4o");
		expect(modelRefFromKey("openai/gpt-4o")).toEqual({ provider: "openai", id: "gpt-4o" });
		expect(modelRefFromKey("")).toBeNull();
	});
});

describe("extractRpcActionFeedback", () => {
	it("提取轻提示、打开会话与安全外链指令并忽略非法字段", () => {
		expect(
			extractRpcActionFeedback({
				toast: { message: "已保存", tone: "ok" },
				openSessionFile: "/tmp/s.jsonl",
				openUrl: "https://accounts.google.com/o/oauth2/auth",
			}),
		).toEqual({
			toast: { message: "已保存", tone: "ok" },
			openSessionFile: "/tmp/s.jsonl",
			openUrl: "https://accounts.google.com/o/oauth2/auth",
		});
		expect(extractRpcActionFeedback({ openUrl: "javascript:alert(1)" })).toEqual({});
		expect(extractRpcActionFeedback({ toast: { message: " " } })).toEqual({});
		expect(extractRpcActionFeedback(null)).toEqual({});
	});
});
