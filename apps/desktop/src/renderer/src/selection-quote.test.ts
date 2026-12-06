import type { ContextRef } from "@facet/protocol";
import { describe, expect, it, vi } from "vitest";
import { appendQuoteToComposer } from "./selection-quote.ts";

describe("appendQuoteToComposer", () => {
	it("将选区构建为 QuoteRef 芯片写入输入区并聚焦", () => {
		const addRef = vi.fn();
		const focus = vi.fn();
		const pendingRefs: ContextRef[] = [{ id: "ref-1", kind: "quote", source: "message", text: "a" }];

		const inserted = appendQuoteToComposer(
			{ pendingRefs, addRef },
			{ current: { focus, placeCaretAtEnd: vi.fn(), insertMention: vi.fn() } },
			{
				text: "  hello world \r\n",
				source: "terminal",
				ref: "term-1",
				label: "zsh",
			},
		);

		expect(inserted).toBe(true);
		expect(addRef).toHaveBeenCalledWith(
			expect.objectContaining({
				kind: "quote",
				source: "terminal",
				ref: "term-1",
				label: "zsh",
				text: "  hello world",
			}),
		);
		expect(addRef.mock.calls[0]?.[0]?.id).not.toBe("ref-1");
		expect(focus).toHaveBeenCalledTimes(1);
	});

	it("空白选区不写入引用且不抢焦点", () => {
		const addRef = vi.fn();
		const focus = vi.fn();

		const inserted = appendQuoteToComposer(
			{ pendingRefs: [], addRef },
			{ current: { focus, placeCaretAtEnd: vi.fn(), insertMention: vi.fn() } },
			{ text: "   \n  ", source: "file", ref: "a.ts" },
		);

		expect(inserted).toBe(false);
		expect(addRef).not.toHaveBeenCalled();
		expect(focus).not.toHaveBeenCalled();
	});
});
