import { describe, expect, it } from "vitest";
import { patchBodyLines } from "../transcript/diff-lines.ts";
import { resolvePatchLineRange } from "./patch-selection.ts";

describe("patch-selection", () => {
	it("从逆向或正向选区下标汇总 1 起闭区间行号与代码文本", () => {
		const patch = [
			"diff --git a/src/a.ts b/src/a.ts",
			"index 111..222 100644",
			"--- a/src/a.ts",
			"+++ b/src/a.ts",
			"@@ -10,4 +10,4 @@",
			" const a = 1;",
			"-const b = 2;",
			"+const b = 3;",
			" return a + b;",
		].join("\n");
		const lines = patchBodyLines(patch);
		// 跳过 @@ hunk 头，选中第 11 行的删行与第 11 行的增行以及第 12 行上下文
		expect(resolvePatchLineRange(lines, 3, 2)).toEqual({
			start: 11,
			end: 11,
			text: "const b = 2;\nconst b = 3;",
		});
		expect(resolvePatchLineRange(lines, 0, 4)).toEqual({
			start: 10,
			end: 12,
			text: "const a = 1;\nconst b = 2;\nconst b = 3;\nreturn a + b;",
		});
	});

	it("仅选中 hunk 头时只返回原文且不编造行号", () => {
		const lines = patchBodyLines("@@ -1,1 +1,1 @@\n-old\n+new");
		expect(resolvePatchLineRange(lines, 0, 0)).toEqual({
			text: "@@ -1,1 +1,1 @@",
		});
	});
});
