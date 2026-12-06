import { describe, expect, it } from "vitest";
import { buildQuoteRef, extractQuoteSourceFromElement, normalizeQuoteText } from "./quote.ts";

describe("quote", () => {
	it("normalizeQuoteText 统一换行并裁掉首尾空行和行尾空白", () => {
		expect(normalizeQuoteText("\n  第一行  \r\n  \r\n  第二行  \n\n")).toBe("  第一行\n\n  第二行");
		expect(normalizeQuoteText("   \n\t\n  ")).toBe("");
	});

	it("buildQuoteRef 构建结构化 QuoteRef 并在空白文本时返回 undefined", () => {
		expect(
			buildQuoteRef({
				text: "\nerror TS2322\n",
				source: "terminal",
				ref: "term-1",
				label: "zsh",
			}),
		).toEqual({
			id: expect.stringMatching(/^r_\d+$/),
			kind: "quote",
			source: "terminal",
			ref: "term-1",
			label: "zsh",
			text: "error TS2322",
		});

		expect(buildQuoteRef({ text: "  \n ", source: "message" })).toBeUndefined();
	});

	it("extractQuoteSourceFromElement 按就近元素提取 source、ref、label 与目标输入区", () => {
		const sideRoot = document.createElement("div");
		sideRoot.dataset.quoteComposer = "side";
		const row = document.createElement("div");
		row.dataset.quoteSource = "message";
		row.dataset.quoteRef = "entry-42";
		row.dataset.quoteLabel = "助手回复";
		const textNode = document.createElement("span");
		row.append(textNode);
		sideRoot.append(row);

		expect(extractQuoteSourceFromElement(textNode)).toEqual({
			source: "message",
			ref: "entry-42",
			label: "助手回复",
			target: "side",
		});

		const bare = document.createElement("div");
		expect(extractQuoteSourceFromElement(bare)).toBeUndefined();
	});
});
