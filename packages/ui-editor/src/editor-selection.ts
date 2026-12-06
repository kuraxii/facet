/**
 * CodeMirror 选区到 1 起闭区间行号与文本的纯转换函数。
 */
import type { EditorState } from "@codemirror/state";

/** 编辑器主选区的文本与起止行号（1-based）。 */
export interface EditorSelectionRange {
	/** 选区文本 */
	readonly text: string;
	/** 起始行号 */
	readonly start: number;
	/** 结束行号 */
	readonly end: number;
}

/**
 * 读取编辑器主选区的文本与 1 起行号范围；空选区或纯空白选区返回 `undefined`。
 */
export function resolveEditorSelectionRange(state: EditorState): EditorSelectionRange | undefined {
	const main = state.selection.main;
	if (main.empty) {
		return undefined;
	}
	const text = state.sliceDoc(main.from, main.to);
	if (text.trim().length === 0) {
		return undefined;
	}
	const start = state.doc.lineAt(main.from).number;
	// 整行拖选时终点常停在下一行行首偏移 0，回退一格避免把空受累的下一行计入行号
	const endOffset = main.to > main.from && state.doc.lineAt(main.to).from === main.to ? main.to - 1 : main.to;
	const end = Math.max(start, state.doc.lineAt(endOffset).number);
	return { text, start, end };
}
