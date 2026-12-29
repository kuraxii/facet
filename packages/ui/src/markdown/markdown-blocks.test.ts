/**
 * Markdown 顶层块切分器与流式收尾兜底的单元测试。
 */
import { describe, expect, it } from "vitest";
import { blockMayContainMath, closeStreamingMarkdown, splitMarkdownBlocks } from "./markdown-blocks.ts";

describe("splitMarkdownBlocks", () => {
	it("按空行切分普通段落、标题与代码块", () => {
		const source = [
			"# 标题",
			"",
			"第一段文字。",
			"",
			"```ts",
			"const a = 1;",
			"",
			"const b = 2;",
			"```",
			"",
			"收尾段落。",
		].join("\n");
		const blocks = splitMarkdownBlocks(source);
		expect(blocks).toHaveLength(4);
		expect(blocks[0]?.text).toBe("# 标题");
		expect(blocks[1]?.text).toBe("第一段文字。");
		expect(blocks[2]?.text).toBe("```ts\nconst a = 1;\n\nconst b = 2;\n```");
		expect(blocks[2]?.startLine).toBe(4);
		expect(blocks[3]?.text).toBe("收尾段落。");
	});

	it("空字符串返回空数组", () => {
		expect(splitMarkdownBlocks("")).toEqual([]);
	});

	it("不切碎 $$ 块级公式内的空行", () => {
		const source = "前文\n\n$$\na + b\n\n= c\n$$\n\n后文";
		const blocks = splitMarkdownBlocks(source);
		expect(blocks).toHaveLength(3);
		expect(blocks[1]?.text).toBe("$$\na + b\n\n= c\n$$");
	});

	it("不切碎嵌套 HTML 块内的空行", () => {
		const source = "<div>\n第一行\n\n第二行\n</div>\n\n外层段落";
		const blocks = splitMarkdownBlocks(source);
		expect(blocks).toHaveLength(2);
		expect(blocks[0]?.text).toContain("第二行");
		expect(blocks[1]?.text).toBe("外层段落");
	});

	it("引用式链接定义附加到各块尾部保证解析不丢失", () => {
		const source = "看 [文档][doc]\n\n另一段\n\n[doc]: https://example.com";
		const blocks = splitMarkdownBlocks(source);
		expect(blocks[0]?.text).toContain("[doc]: https://example.com");
		expect(blocks[1]?.text).toContain("[doc]: https://example.com");
	});

	it("存在脚注时保持整篇单块以确保编号一致", () => {
		const source = "正文[^1]\n\n另一段\n\n[^1]: 脚注说明";
		const blocks = splitMarkdownBlocks(source);
		expect(blocks).toHaveLength(1);
		expect(blocks[0]?.text).toBe(source);
	});

	it("只追加新段落时前面的块文本与 startLine 完全不变", () => {
		const first = splitMarkdownBlocks("第一段\n\n```js\nconst a = 1;\n```");
		const grown = splitMarkdownBlocks("第一段\n\n```js\nconst a = 1;\n```\n\n第二段正在写");
		expect(grown[0]).toEqual(first[0]);
		expect(grown[1]).toEqual(first[1]);
		expect(grown[2]?.text).toBe("第二段正在写");
	});
});

describe("closeStreamingMarkdown", () => {
	it("为未闭合的反引号或波浪号围栏补上闭合行", () => {
		expect(closeStreamingMarkdown("```ts\nconst a = 1;")).toBe("```ts\nconst a = 1;\n```");
		expect(closeStreamingMarkdown("~~~~py\nprint(1)")).toBe("~~~~py\nprint(1)\n~~~~");
	});

	it("已闭合围栏或普通文本原样返回", () => {
		const closed = "```ts\nconst a = 1;\n```";
		expect(closeStreamingMarkdown(closed)).toBe(closed);
		expect(closeStreamingMarkdown("普通段落")).toBe("普通段落");
	});
});

describe("blockMayContainMath", () => {
	it("仅在可能含公式时返回 true", () => {
		expect(blockMayContainMath("普通文本")).toBe(false);
		expect(blockMayContainMath("价格 $a^2$")).toBe(true);
		expect(blockMayContainMath("公式 \\(x\\)")).toBe(true);
		expect(blockMayContainMath("公式 \\[x\\]")).toBe(true);
	});
});
