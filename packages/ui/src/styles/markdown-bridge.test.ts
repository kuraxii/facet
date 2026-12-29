// @vitest-environment node
// 这份用例直接读仓库里的 CSS 文件，要有真实的文件系统与 `file:` URL。
/**
 * Markdown 样式表与色板变量的约束测试。
 *
 * 确认已彻底移除 `markstream-react` 残留选择器、主题色板不占用保留名 `--code-bg` / `--code-fg`，
 * 且块级末尾下边距通过 `.md-block:last-child` 收口，不会误伤中间段落。
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const markdown = stripComments(readFileSync(new URL("./markdown.css", import.meta.url), "utf8"));
const base = stripComments(readFileSync(new URL("./base.css", import.meta.url), "utf8"));
const theme = stripComments(readFileSync(new URL("./theme.css", import.meta.url), "utf8"));

/** 去掉注释：注释里可能提到历史类名，算进去就是假数。 */
function stripComments(source: string): string {
	return source.replace(/\/\*[\s\S]*?\*\//g, "");
}

describe("Markdown 样式约束", () => {
	it("不再残留 markstream-react 或 markdown-renderer 选择器", () => {
		expect(markdown).not.toContain("markstream-react");
		expect(markdown).not.toContain("markdown-renderer");
		expect(base).not.toContain("markstream-react");
	});

	it("色板不占用 `--code-bg` / `--code-fg`", () => {
		expect(theme).not.toMatch(/--code-(?:bg|fg):/);
	});

	it("不用 `.md p:last-child` 误伤中间段落，按末尾 `.md-block` 收口下边距", () => {
		expect(markdown).not.toContain(".md p:last-child");
		expect(markdown).toContain(".md > .md-block:last-child > :last-child");
	});
});
