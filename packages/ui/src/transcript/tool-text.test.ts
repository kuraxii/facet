import { describe, expect, it } from "vitest";
import {
	askQuestionCardData,
	editPatch,
	foldOutput,
	scriptCode,
	toolDetail,
	toolKind,
	toolStatusText,
	toolTarget,
	visibleToolOutput,
	writeContent,
} from "./tool-text.ts";

describe("工具状态文字", () => {
	it("成功与失败不写字,只留耗时", () => {
		expect(toolStatusText("done", 220)).toBe("220ms");
		expect(toolStatusText("done", 2400)).toBe("2.4s");
		expect(toolStatusText("failed", 40)).toBe("40ms");
	});

	it("没有耗时就不显示", () => {
		expect(toolStatusText("done", undefined)).toBe("");
		expect(toolStatusText("failed", undefined)).toBe("");
	});

	it("执行中保留状态字样", () => {
		expect(toolStatusText("running", undefined)).toBe("执行中");
		expect(toolStatusText("running", 100)).toBe("执行中");
	});

	it("未执行写出来,耗时无意义", () => {
		expect(toolStatusText("skipped", undefined)).toBe("未执行");
		expect(toolStatusText("skipped", 100)).toBe("未执行");
	});
});

describe("工具参数摘要", () => {
	it("按常见字段取一句话", () => {
		expect(toolTarget({ command: "pnpm test" })).toBe("pnpm test");
		expect(toolTarget({ path: "src/config.ts" })).toBe("src/config.ts");
		expect(toolTarget({ pattern: "useEffect" })).toBe("useEffect");
	});

	it("取不到时返回空串", () => {
		expect(toolTarget(undefined)).toBe("");
		expect(toolTarget({ other: 1 })).toBe("");
	});

	it("普通长度命令保留全文，超长摘要才截断", () => {
		const medium = `gh run view 50525379214 --log-failed ${"a".repeat(63)}`;
		expect(medium.length).toBe(100);
		expect(toolTarget({ command: medium })).toBe(medium);

		const long = "a".repeat(300);
		expect(toolTarget({ command: long }).endsWith("…")).toBe(true);
	});
});

describe("长输出折叠", () => {
	it("按行数截断并报出隐藏行数", () => {
		const output = Array.from({ length: 30 }, (_, index) => `line ${index}`).join("\n");
		const folded = foldOutput(output, 10);
		expect(folded.preview.split("\n")).toHaveLength(10);
		expect(folded.hiddenLines).toBe(20);
	});

	it("短输出不折叠", () => {
		const folded = foldOutput("a\nb", 10);
		expect(folded.hiddenLines).toBe(0);
		expect(folded.preview).toBe("a\nb");
	});
});

describe("脚本类工具", () => {
	it("短名是 Codemode，按命令类图标显示", () => {
		expect(toolKind("codemode")).toEqual({ label: "Codemode", category: "command" });
	});

	it("摘要取脚本第一行有内容的代码，跳过空行与注释", () => {
		expect(toolTarget({ code: "\n// 先说明\nconst a = await tools.bash({ command: 'ls' });" })).toBe(
			"const a = await tools.bash({ command: 'ls' });",
		);
	});

	it("整段只有注释时摘要为空", () => {
		expect(toolTarget({ code: "// 什么都没做" })).toBe("");
	});

	it("取整段代码，行上摘要只取第一行", () => {
		const code = "const a = 1;\nconst b = 2;";
		expect(scriptCode({ code })).toBe(code);
		expect(toolTarget({ code })).toBe("const a = 1;");
	});

	it("去掉首尾空行，代码缩进照原样保留", () => {
		expect(scriptCode({ code: "\n\n  if (a) {\n    b();\n  }\n\n" })).toBe("  if (a) {\n    b();\n  }");
	});

	it("没有代码字段时不当脚本", () => {
		expect(scriptCode({ command: "ls" })).toBeUndefined();
		expect(scriptCode("ls")).toBeUndefined();
	});
});

describe("参数摘要对应的完整内容", () => {
	it("脚本类工具给整段代码，摘要只给第一行", () => {
		const code = "const a = 1;\nawait tools.bash({ command: 'ls' });";
		expect(toolDetail({ code })).toBe(code);
		expect(toolTarget({ code })).toBe("const a = 1;");
	});

	it("普通工具给没截断的原值", () => {
		const command = `ls ${"a/".repeat(150)}`;
		expect(toolDetail({ command })).toBe(command);
		expect(toolTarget({ command }).endsWith("…")).toBe(true);
	});

	it("没有可展示的参数时为空", () => {
		expect(toolDetail({})).toBe("");
		expect(toolDetail(undefined)).toBe("");
	});
});

describe("可见工具输出", () => {
	it("read 读取图片成功时隐藏占位说明", () => {
		expect(visibleToolOutput("read", "done", "Read image file [image/png]", 1)).toBe("");
		expect(visibleToolOutput("Read", "done", "Read image file [image/jpeg]", 2)).toBe("");
	});

	it("read 读取图片失败时保留错误文本", () => {
		expect(visibleToolOutput("read", "failed", "decode failed", 1)).toBe("decode failed");
	});

	it("read 无图片或其他工具带图片时保留原输出", () => {
		expect(visibleToolOutput("read", "done", "const x = 1;", 0)).toBe("const x = 1;");
		expect(visibleToolOutput("codemode", "done", "Script completed", 1)).toBe("Script completed");
	});
});

describe("write 写入正文提取", () => {
	it("优先提取 content 并保留原始缩进与换行", () => {
		const content = "  def f():\n    return 1\n";
		expect(writeContent({ path: "/tmp/a.py", content })).toBe(content);
	});

	it("缺少 content 时兼容 text 字段", () => {
		expect(writeContent({ path: "/tmp/a.txt", text: "hello" })).toBe("hello");
	});

	it("空串或无效参数返回 undefined", () => {
		expect(writeContent({ path: "/tmp/empty", content: "" })).toBeUndefined();
		expect(writeContent({ path: "/tmp/empty" })).toBeUndefined();
		expect(writeContent(undefined)).toBeUndefined();
	});
});

describe("edit 补丁提取", () => {
	it("优先使用 details.patch", () => {
		const patch = "--- a.py\n+++ a.py\n@@ -1,1 +1,1 @@\n-old\n+new\n";
		expect(editPatch({ patch, diff: "fallback" }, { edits: [{ oldText: "x", newText: "y" }] })).toBe(
			patch.trimEnd(),
		);
	});

	it("缺少 patch 时从 input.edits 拼接多块增删行", () => {
		const result = editPatch(undefined, {
			edits: [
				{ oldText: "a\nb", newText: "a\nc" },
				{ oldText: "d", newText: "e" },
			],
		});
		expect(result).toBe("-a\n-b\n+a\n+c\n@@\n-d\n+e");
	});

	it("兼容顶层 old_string / new_string 字段", () => {
		expect(editPatch(undefined, { old_string: "foo", new_string: "bar" })).toBe("-foo\n+bar");
	});

	it("没有 patch 与编辑参数时兜底 details.diff", () => {
		expect(editPatch({ diff: "-1\n+2\n" }, undefined)).toBe("-1\n+2");
	});

	it("全部缺失或为空时返回 undefined", () => {
		expect(editPatch(undefined, undefined)).toBeUndefined();
		expect(editPatch({}, { path: "/tmp/a.py" })).toBeUndefined();
	});
});

describe("ask_user_question 问答提取", () => {
	it("短名为 Ask 且头部摘要取第一道问题", () => {
		expect(toolKind("ask_user_question")).toEqual({ label: "Ask", category: "other" });
		expect(toolTarget({ questions: [{ question: "你想让我接下来做什么？" }] })).toBe(
			"你想让我接下来做什么？",
		);
	});

	it("提取单选、多选、备注与全局备注", () => {
		const data = askQuestionCardData(
			{
				answers: [
					{ questionIndex: 0, question: "下一步？", kind: "option", answer: "到此结束", notes: "无补充" },
					{
						questionIndex: 1,
						question: "包含哪些项？",
						kind: "multi",
						selected: ["A", "B"],
						answer: "自定义",
					},
				],
				globalNote: "尽快完成",
			},
			{ questions: [{ header: "方向" }, { header: "范围" }] },
		);
		expect(data).toEqual({
			items: [
				{ header: "方向", question: "下一步？", answer: "到此结束", notes: "无补充" },
				{ header: "范围", question: "包含哪些项？", answer: "A, B, 自定义" },
			],
			globalNote: "尽快完成",
		});
	});

	it("取消或无作答时返回 undefined", () => {
		expect(askQuestionCardData({ answers: [], cancelled: true }, undefined)).toBeUndefined();
		expect(askQuestionCardData(undefined, undefined)).toBeUndefined();
	});
});
