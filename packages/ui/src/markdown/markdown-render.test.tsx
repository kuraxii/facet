/**
 * 正文里的公式、流程图、表格与代码块渲染测试。
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "./Markdown.tsx";

function render(text: string, isStreaming = false): string {
	return renderToStaticMarkup(createElement(Markdown, { text, isStreaming }));
}

describe("公式与流程图", () => {
	it("块级公式渲染 KaTeX 容器", () => {
		const html = render("$$\na^2+b^2=c^2\n$$");
		expect(html).toContain("katex-display");
	});

	it("行内公式渲染 KaTeX 容器", () => {
		const html = render("行内 $a^2+b^2$ 结束");
		expect(html).toContain("katex");
	});

	it("mermaid 围栏走自己的卡片", () => {
		const html = render("```mermaid\ngraph TD\nA-->B\n```");
		expect(html).toContain("mermaid-card");
		expect(html).toContain("mermaid-source");
	});

	it("写坏的公式与流程图不让正文渲染失败", () => {
		const broken = render("$$\n\\notacommand{$\n$$\n\n```mermaid\n这不是流程图\n```\n\n后面的正文");
		expect(broken).toContain("katex-error");
		expect(broken).toContain("mermaid-card");
		expect(broken).toContain("后面的正文");
	});
});

describe("代码块与流式兜底", () => {
	/** 数卡片里的行数。 */
	function codeLineCount(html: string): number {
		return html.match(/code-card-line/g)?.length ?? 0;
	}

	it("结尾的换行不再多出一行", () => {
		expect(codeLineCount(render("```ts\nconst a = 1;\n```"))).toBe(1);
		expect(codeLineCount(render("```ts\nconst a = 1;\nconst b = 2;\n```"))).toBe(2);
	});

	it("流式未闭合的代码围栏也能正常渲染成卡片", () => {
		const html = render("```ts\nconst a = 1;", true);
		expect(html).toContain("code-card");
		expect(codeLineCount(html)).toBe(1);
	});

	it("复制按钮用图标，带无障碍名", () => {
		const html = render("```ts\nconst a = 1;\n```");
		expect(html).toContain('aria-label="复制代码"');
		expect(html).toContain("<svg");
	});
});

describe("表格与分块结构", () => {
	it("GFM 表格包在 .md-table-wrap 里", () => {
		const html = render("| A | B |\n| - | - |\n| 1 | 2 |");
		expect(html).toContain("md-table-wrap");
		expect(html).toContain("<table>");
	});

	it("多段正文拆成独立的 .md-block", () => {
		const html = render("第一段\n\n第二段");
		expect(html.match(/class="md-block"/g)?.length).toBe(2);
	});
});
