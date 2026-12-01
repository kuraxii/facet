import type { ContextRef } from "@facet/protocol";
import { describe, expect, it } from "vitest";
import {
	buildMentionCandidates,
	createRefId,
	rankMentionCandidates,
	splitUserBubbleSegments,
} from "./mention-refs.ts";

describe("mention-refs", () => {
	it("合并已挂载 ContextRef 与工作区文件，不强制 @ 前缀，且区分同名元素各自 refId", () => {
		const refs: ContextRef[] = [
			{ id: "r1", placement: "chip", kind: "file", path: "src/app.ts" },
			{ id: "r2", placement: "chip", kind: "file", path: "/home/user/Desktop/分析报告.pdf" },
			{
				id: "r3",
				placement: "chip",
				kind: "element",
				pageUrl: "https://example.com",
				selector: "#a",
				name: "提交按钮",
			},
			{
				id: "r4",
				placement: "chip",
				kind: "element",
				pageUrl: "https://example.com",
				selector: "#b",
				name: "提交按钮",
			},
		];
		const candidates = buildMentionCandidates(refs, ["src/app.ts", "README.md"]);

		expect(
			candidates.map((item) => [item.refId ?? null, item.insertText, item.label, item.openablePath ?? null]),
		).toEqual([
			["r1", "src/app.ts", "app.ts", "src/app.ts"],
			["r2", "/home/user/Desktop/分析报告.pdf", "分析报告.pdf", null],
			["r3", "提交按钮", "提交按钮", null],
			["r4", "提交按钮", "提交按钮", null],
			[null, "README.md", "README.md", "README.md"],
		]);
	});

	it("按标签前缀、包含与详情排序候选并保留来源类别", () => {
		const candidates = buildMentionCandidates(
			[
				{
					id: "r1",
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
		expect(ranked.map((item) => item.insertText)).toEqual(["src/save-dialog.ts", "保存"]);
	});

	it("用户气泡严格按 mentions 偏移切片渲染胶囊，允许含空格、同类重名且放过纯文本 @", () => {
		const refs: ContextRef[] = [
			{ id: "r1", placement: "inline", kind: "file", path: "src/app.ts" },
			{
				id: "r2",
				placement: "inline",
				kind: "quote",
				source: "terminal",
				label: "build error",
				text: "TS2322",
			},
			{
				id: "r3",
				placement: "chip",
				kind: "element",
				pageUrl: "https://example.com",
				selector: "#btn",
				name: "提交按钮",
			},
		];
		const text = "联系 @alice 看 src/app.ts、build error 与 提交按钮";
		const s1 = text.indexOf("src/app.ts");
		const s2 = text.indexOf("build error");
		const s3 = text.indexOf("提交按钮");

		const segments = splitUserBubbleSegments(
			text,
			[
				{ start: s1, end: s1 + 10, refId: "r1" },
				{ start: s2, end: s2 + 11, refId: "r2" },
				{ start: s3, end: s3 + 4, refId: "r3" },
			],
			refs,
			new Set(["src/app.ts"]),
		);

		expect(segments).toEqual([
			{ kind: "text", text: "联系 @alice 看 " },
			{
				kind: "mention",
				refId: "r1",
				label: "app.ts",
				title: "src/app.ts",
				source: "file",
				openablePath: "src/app.ts",
			},
			{ kind: "text", text: "、" },
			{
				kind: "mention",
				refId: "r2",
				label: "build error",
				title: "TS2322",
				source: "quote",
			},
			{ kind: "text", text: " 与 " },
			{
				kind: "mention",
				refId: "r3",
				label: "提交按钮",
				title: "#btn\nhttps://example.com",
				source: "element",
			},
		]);
	});

	it("createRefId 生成唯一标识", () => {
		const a = createRefId();
		const b = createRefId(new Set([a]));
		expect(a).not.toBe(b);
	});
});
