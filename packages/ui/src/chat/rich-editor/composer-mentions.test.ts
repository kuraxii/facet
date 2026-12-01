import {
	deleteCharBackward,
	deleteCharForward,
	history,
	isolateHistory,
	redo,
	undo,
} from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { ContextRef, TextMention } from "@facet/protocol";
import { describe, expect, it } from "vitest";
import { composerDecorationsExtension } from "./composer-decorations.ts";
import { addMentionEffect, composerMentionsExtension, mentionsField } from "./composer-mentions.ts";

const SAMPLE_REFS: ContextRef[] = [
	{ id: "r1", placement: "inline", kind: "file", path: "src/app.ts" },
	{
		id: "r2",
		placement: "chip",
		kind: "element",
		pageUrl: "https://example.com",
		selector: "#btn",
		name: "提交登录",
	},
];

function createTestView(initialDoc = "", initialMentions: readonly TextMention[] = []) {
	const parent = document.createElement("div");
	document.body.appendChild(parent);
	const state = EditorState.create({
		doc: initialDoc,
		extensions: [
			history(),
			composerMentionsExtension(initialMentions),
			composerDecorationsExtension({
				knownCommands: new Set(),
				refs: SAMPLE_REFS,
			}),
		],
	});
	const view = new EditorView({ state, parent });
	return {
		view,
		parent,
		cleanup: () => {
			view.destroy();
			parent.remove();
		},
	};
}

function insertCapsule(view: EditorView, at: number, text: string, refId: string): void {
	const end = at + text.length;
	view.dispatch({
		changes: { from: at, to: at, insert: text },
		selection: { anchor: end },
		effects: addMentionEffect.of({ start: at, end, refId }),
		annotations: isolateHistory.of("full"),
		userEvent: "input.complete",
	});
}

describe("composer-mentions CM6 偏移绑定与撤销闭环", () => {
	it("紧贴胶囊左/右侧输入英文、中文与标点不串位、不被吸进胶囊", () => {
		const { view, cleanup } = createTestView();
		try {
			insertCapsule(view, 0, "src/app.ts", "r1");
			expect(view.state.field(mentionsField)).toEqual([{ start: 0, end: 10, refId: "r1" }]);

			// 紧贴左侧插入中文和空格
			view.dispatch({
				changes: { from: 0, to: 0, insert: "请查看 " },
				userEvent: "input",
			});
			expect(view.state.doc.toString()).toBe("请查看 src/app.ts");
			expect(view.state.field(mentionsField)).toEqual([{ start: 4, end: 14, refId: "r1" }]);

			// 紧贴右侧插入中文标点与英文
			const rightPos = view.state.doc.length;
			view.dispatch({
				changes: { from: rightPos, to: rightPos, insert: "，check!" },
				userEvent: "input",
			});
			expect(view.state.doc.toString()).toBe("请查看 src/app.ts，check!");
			const [mention] = view.state.field(mentionsField);
			expect(mention).toEqual({ start: 4, end: 14, refId: "r1" });
			if (mention === undefined) {
				throw new Error("未找到胶囊偏移");
			}
			expect(view.state.doc.sliceString(mention.start, mention.end)).toBe("src/app.ts");
			expect(view.dom.querySelectorAll(".composer-mention")).toHaveLength(1);
		} finally {
			cleanup();
		}
	});

	it("单键整块删：末尾按 Backspace、开头按 Delete 同步清空文本与 mentionsField", () => {
		const { view, cleanup } = createTestView();
		try {
			insertCapsule(view, 0, "src/app.ts", "r1");
			view.dispatch({
				changes: { from: 0, to: 0, insert: "看 " },
				userEvent: "input",
			});
			const rightPos = view.state.doc.length;
			view.dispatch({
				changes: { from: rightPos, to: rightPos, insert: " 吧" },
				userEvent: "input",
			});
			// 文档: "看 src/app.ts 吧", 胶囊在 [2, 12)
			const m = view.state.field(mentionsField)[0];
			expect(m).toEqual({ start: 2, end: 12, refId: "r1" });
			if (m === undefined) {
				throw new Error("未找到胶囊偏移");
			}

			// 光标在胶囊右端按 Backspace
			view.dispatch({ selection: { anchor: m.end } });
			deleteCharBackward(view);
			expect(view.state.doc.toString()).toBe("看  吧");
			expect(view.state.field(mentionsField)).toEqual([]);

			// undo 恢复胶囊后再测试左端按 Delete
			undo(view);
			expect(view.state.doc.toString()).toBe("看 src/app.ts 吧");
			expect(view.state.field(mentionsField)).toEqual([{ start: 2, end: 12, refId: "r1" }]);

			view.dispatch({ selection: { anchor: 2 } });
			deleteCharForward(view);
			expect(view.state.doc.toString()).toBe("看  吧");
			expect(view.state.field(mentionsField)).toEqual([]);
		} finally {
			cleanup();
		}
	});

	it("部分选区与跨多胶囊选区删除/替换均扩张为整块清除，无残余字符", () => {
		const { view, cleanup } = createTestView();
		try {
			// 构造: "ab" + src/app.ts + " 和 " + 提交登录 + "xy"
			view.dispatch({ changes: { from: 0, insert: "ab" } });
			insertCapsule(view, 2, "src/app.ts", "r1");
			const mid = view.state.doc.length;
			view.dispatch({ changes: { from: mid, insert: " 和 " } });
			insertCapsule(view, view.state.doc.length, "提交登录", "r2");
			const tail = view.state.doc.length;
			view.dispatch({ changes: { from: tail, insert: "xy" } });

			// r1 在 [2, 12), r2 在 [15, 19)
			expect(view.state.field(mentionsField)).toEqual([
				{ start: 2, end: 12, refId: "r1" },
				{ start: 15, end: 19, refId: "r2" },
			]);

			// 1. 选区覆盖 "b" + 半个胶囊 [1, 5) 替换为 "Z" -> 必须扩张为整块清除 r1 ([1, 12))
			view.dispatch({
				changes: { from: 1, to: 5, insert: "Z" },
				selection: { anchor: 1, head: 5 },
				userEvent: "input",
			});
			expect(view.state.doc.toString()).toBe("aZ 和 提交登录xy");
			expect(view.state.field(mentionsField)).toEqual([{ start: 5, end: 9, refId: "r2" }]);

			// undo 还原两个胶囊后，再测跨两个胶囊删除（从 r1 中间到 r2 中间: [6, 17)）
			undo(view);
			expect(view.state.doc.toString()).toBe("absrc/app.ts 和 提交登录xy");
			expect(view.state.field(mentionsField)).toHaveLength(2);

			view.dispatch({
				changes: { from: 6, to: 17, insert: "" },
				userEvent: "delete",
			});
			expect(view.state.doc.toString()).toBe("abxy");
			expect(view.state.field(mentionsField)).toEqual([]);
			expect(view.state.selection.main.head).toBe(2);
		} finally {
			cleanup();
		}
	});

	it("删除后 undo / redo 闭环：元数据、装饰、再次前置打字同步全程正确", () => {
		const { view, cleanup } = createTestView();
		try {
			insertCapsule(view, 0, "提交登录", "r2");
			expect(view.dom.querySelector(".composer-mention")?.textContent).toBe("@提交登录");

			// 整块删除
			view.dispatch({ selection: { anchor: 4 } });
			deleteCharBackward(view);
			expect(view.state.doc.toString()).toBe("");
			expect(view.state.field(mentionsField)).toEqual([]);
			expect(view.dom.querySelector(".composer-mention")).toBeNull();

			// undo 复活
			undo(view);
			expect(view.state.doc.toString()).toBe("提交登录");
			expect(view.state.field(mentionsField)).toEqual([{ start: 0, end: 4, refId: "r2" }]);
			expect(view.dom.querySelector(".composer-mention")?.textContent).toBe("@提交登录");

			// redo 再次删除
			redo(view);
			expect(view.state.doc.toString()).toBe("");
			expect(view.state.field(mentionsField)).toEqual([]);
			expect(view.dom.querySelector(".composer-mention")).toBeNull();

			// 再次 undo 后紧贴左侧打字，验证复活后的胶囊偏移仍能正常同步
			undo(view);
			expect(view.state.field(mentionsField)).toEqual([{ start: 0, end: 4, refId: "r2" }]);
			view.dispatch({ changes: { from: 0, to: 0, insert: "点击" }, userEvent: "input" });
			expect(view.state.doc.toString()).toBe("点击提交登录");
			expect(view.state.field(mentionsField)).toEqual([{ start: 2, end: 6, refId: "r2" }]);
		} finally {
			cleanup();
		}
	});

	it("连续多步撤销：插入胶囊 -> 前方输入文字 -> 删掉胶囊 -> 后方输入文字", () => {
		const { view, cleanup } = createTestView();
		try {
			// 1. 插入胶囊
			insertCapsule(view, 0, "src/app.ts", "r1");
			expect(view.state.field(mentionsField)).toEqual([{ start: 0, end: 10, refId: "r1" }]);

			// 2. 前方输入文字（单独隔离避免和下一轮键盘时间合并，验证正常独立撤销步）
			view.dispatch({
				changes: { from: 0, to: 0, insert: "看 " },
				annotations: isolateHistory.of("before"),
				userEvent: "input",
			});
			expect(view.state.doc.toString()).toBe("看 src/app.ts");
			expect(view.state.field(mentionsField)).toEqual([{ start: 2, end: 12, refId: "r1" }]);

			// 3. 删掉胶囊
			view.dispatch({ selection: { anchor: 12 } });
			deleteCharBackward(view);
			expect(view.state.doc.toString()).toBe("看 ");
			expect(view.state.field(mentionsField)).toEqual([]);

			// 4. 后方输入文字
			view.dispatch({
				changes: { from: 2, to: 2, insert: "这里报错" },
				userEvent: "input",
			});
			expect(view.state.doc.toString()).toBe("看 这里报错");
			expect(view.state.field(mentionsField)).toEqual([]);

			// 连续 undo 4 次，逐步严格校验
			undo(view); // 撤第4步: 后方文字
			expect(view.state.doc.toString()).toBe("看 ");
			expect(view.state.field(mentionsField)).toEqual([]);

			undo(view); // 撤第3步: 删掉的胶囊复活，偏移必须是 [2, 12)
			expect(view.state.doc.toString()).toBe("看 src/app.ts");
			expect(view.state.field(mentionsField)).toEqual([{ start: 2, end: 12, refId: "r1" }]);

			undo(view); // 撤第2步: 前方文字消失，胶囊同步回退到 [0, 10)
			expect(view.state.doc.toString()).toBe("src/app.ts");
			expect(view.state.field(mentionsField)).toEqual([{ start: 0, end: 10, refId: "r1" }]);

			undo(view); // 撤第1步: 插入胶囊消失
			expect(view.state.doc.toString()).toBe("");
			expect(view.state.field(mentionsField)).toEqual([]);

			// redo 回去检查对称性
			redo(view);
			expect(view.state.field(mentionsField)).toEqual([{ start: 0, end: 10, refId: "r1" }]);
			redo(view);
			expect(view.state.field(mentionsField)).toEqual([{ start: 2, end: 12, refId: "r1" }]);
		} finally {
			cleanup();
		}
	});
});
