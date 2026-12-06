import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { resolveEditorSelectionRange } from "./editor-selection.ts";

describe("resolveEditorSelectionRange", () => {
	it("returns undefined for empty or whitespace-only selection", () => {
		const emptyState = EditorState.create({ doc: "hello\nworld", selection: { anchor: 0 } });
		expect(resolveEditorSelectionRange(emptyState)).toBeUndefined();

		const wsState = EditorState.create({
			doc: "hello   \nworld",
			selection: { anchor: 5, head: 9 },
		});
		expect(resolveEditorSelectionRange(wsState)).toBeUndefined();
	});

	it("returns 1-based inclusive line numbers and avoids off-by-one trailing newline", () => {
		const multiLine = EditorState.create({
			doc: "line 1\nline 2\nline 3",
			selection: { anchor: 0, head: "line 1\nline 2\n".length },
		});
		expect(resolveEditorSelectionRange(multiLine)).toEqual({
			text: "line 1\nline 2\n",
			start: 1,
			end: 2,
		});

		const partial = EditorState.create({
			doc: "line 1\nline 2\nline 3",
			selection: { anchor: 7, head: 16 },
		});
		expect(resolveEditorSelectionRange(partial)).toEqual({
			text: "line 2\nli",
			start: 2,
			end: 3,
		});
	});
});
