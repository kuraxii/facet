import type { ContextRef } from "@facet/protocol";
import { describe, expect, it } from "vitest";
import {
	buildMentionCandidates,
	buildMentionMetaMap,
	rankMentionCandidates,
	splitUserBubbleMentions,
} from "./mention-refs.ts";

describe("mention-refs", () => {
	it("合并已挂载的 ContextRef 与工作区文件，跳过重复工作区项并保留可打开路径", () => {
		const refs: ContextRef[] = [
			{ kind: "file", path: "src/app.ts" },
			{ kind: "file", path: "/home/user/Desktop/分析报告.pdf" },
			{ kind: "element", pageUrl: "https://example.com", selector: "#btn", name: "提交按钮" },
			{ kind: "element", pageUrl: "https://example.com", selector: "#btn2", name: "提交按钮" },
		];
		const candidates = buildMentionCandidates(refs, ["src/app.ts", "README.md"]);

		expect(candidates.map((item) => [item.token, item.label, item.openablePath ?? null])).toEqual([
			["src/app.ts", "app.ts", "src/app.ts"],
			["/home/user/Desktop/分析报告.pdf", "分析报告.pdf", null],
			["提交按钮", "提交按钮", null],
			["提交按钮-2", "提交按钮", null],
			["README.md", "README.md", "README.md"],
		]);
	});

	it("按标签前缀、包含与详情排序候选并保留结构化引用图标来源", () => {
		const candidates = buildMentionCandidates(
			[
				{
					kind: "browser-comment",
					pageUrl: "https://example.com",
					selector: "button.save",
					body: "对齐",
					name: "保存",
				},
			],
			["src/save-dialog.ts", "README.md"],
		);
		const ranked = rankMentionCandidates(candidates, "save");
		expect(ranked.map((item) => item.token)).toEqual(["src/save-dialog.ts", "保存"]);
	});

	it("用户消息气泡分段只把已知引用和路径形如 @dir/file 的片段转为胶囊，放过邮箱与普通 @名字", () => {
		const meta = buildMentionMetaMap(
			buildMentionCandidates(
				[{ kind: "element", pageUrl: "https://example.com", selector: "#btn", name: "提交按钮" }],
				["src/app.ts"],
			),
		);
		const segments = splitUserBubbleMentions(
			"联系 a@b.com 或 @alice，看 @src/app.ts、@/tmp/外置.pdf 和 @提交按钮 对不对",
			meta,
		);
		expect(segments).toEqual([
			{ kind: "text", text: "联系 a@b.com 或 @alice，看 " },
			{
				kind: "mention",
				raw: "@src/app.ts",
				token: "src/app.ts",
				label: "app.ts",
				title: "src/app.ts",
				source: "workspace",
				openablePath: "src/app.ts",
			},
			{ kind: "text", text: "、" },
			{
				kind: "mention",
				raw: "@/tmp/外置.pdf",
				token: "/tmp/外置.pdf",
				label: "外置.pdf",
				title: "/tmp/外置.pdf",
				source: "workspace",
			},
			{ kind: "text", text: " 和 " },
			{
				kind: "mention",
				raw: "@提交按钮",
				token: "提交按钮",
				label: "提交按钮",
				title: "#btn\nhttps://example.com",
				source: "element",
			},
			{ kind: "text", text: " 对不对" },
		]);
	});
});
