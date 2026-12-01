/**
 * CodeMirror 6 输入区扩展装配：快捷键、换行列表续写、历史回溯、纯文本粘贴与点击胶囊。
 */
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { type Compartment, EditorState, Prec, Transaction } from "@codemirror/state";
import { drawSelection, EditorView, keymap } from "@codemirror/view";
import type { ContextRef, TextMention } from "@facet/protocol";
import type { RefObject } from "react";
import { FACET_FILE_DRAG_MIME } from "../../common/file-drag.ts";
import { isComposingKey } from "../../keys.ts";
import { type HistoryNavState, stepHistoryDown, stepHistoryUp } from "../history-nav.ts";
import type { ActiveAutocomplete, AutocompleteHandle } from "./ComposerAutocomplete.tsx";
import { composerDecorationsExtension } from "./composer-decorations.ts";
import { composerMentionsExtension, mentionsField, setMentionsEffect } from "./composer-mentions.ts";
import { mentionTrigger, slashTrigger } from "./composer-triggers.ts";
import { computeListNewlineEdit } from "./list-continuation.ts";

/** 发送键位路由。 */
export interface ComposerKeyRoutes {
	/** 此刻能不能发送 */
	canSend: boolean;
	/** true 表示 Shift+回车才是发送键位 */
	shiftEnterToSend: boolean;
	/** 发出当前内容 */
	onSend: () => void;
}

/** `ComposerEditor` 供 CM6 回调读取的动态上下文快照。 */
export interface ComposerEditorRuntime {
	routes: ComposerKeyRoutes;
	workspaceFiles: ReadonlySet<string>;
	refs: readonly ContextRef[];
	knownCommands: ReadonlySet<string>;
	hasMentions: boolean;
	hasCommands: boolean;
	history: readonly string[];
	onOpenMentionFile: ((filePath: string) => void) | undefined;
	onDocChange: (nextText: string, nextMentions: readonly TextMention[]) => void;
	onStateChange: (state: EditorState, docChanged: boolean, selectionSet: boolean) => void;
}

/** 供编辑器创建 `EditorState` 时传入的可变引用与隔间。 */
export interface CreateComposerStateInput {
	readonly docText: string;
	readonly initialMentions?: readonly TextMention[];
	readonly placeholder: string;
	readonly clickable: boolean;
	readonly contentAttrsSlot: Compartment;
	readonly runtimeRef: RefObject<ComposerEditorRuntime>;
	readonly autocompleteRef: RefObject<AutocompleteHandle | null>;
	readonly navStateRef: RefObject<HistoryNavState>;
	readonly importedHistoryRef: RefObject<string | null>;
}

export function detectAutocomplete(
	state: EditorState,
	hasMentions: boolean,
	knownCommands: ReadonlySet<string>,
	hasCommands: boolean,
): ActiveAutocomplete {
	const sel = state.selection.main;
	if (!sel.empty) {
		return null;
	}
	const head = sel.head;
	if (hasCommands) {
		const match = slashTrigger(state.sliceDoc(0, head), head, knownCommands);
		if (match !== null) {
			return { kind: "command", match };
		}
	}
	if (hasMentions) {
		const line = state.doc.lineAt(head);
		const match = mentionTrigger(line.text.slice(0, head - line.from), head);
		if (match !== null) {
			return { kind: "mention", match };
		}
	}
	return null;
}

export function contentAttributesFor(placeholder: string, clickable: boolean): Record<string, string> {
	return {
		class: clickable ? "composer-editor is-mention-clickable" : "composer-editor",
		"aria-label": placeholder,
		"aria-multiline": "true",
		spellcheck: "false",
	};
}

function handleAutocompleteKey(event: KeyboardEvent, ac: AutocompleteHandle): boolean {
	if (event.key === "ArrowUp") {
		event.preventDefault();
		ac.moveSelection(-1);
		return true;
	}
	if (event.key === "ArrowDown") {
		event.preventDefault();
		ac.moveSelection(1);
		return true;
	}
	if (event.key === "Enter" || (event.key === "Tab" && !event.shiftKey)) {
		event.preventDefault();
		return ac.confirmSelection();
	}
	if (event.key === "Escape") {
		event.preventDefault();
		ac.dismiss();
		return true;
	}
	return false;
}

function handleEnterKey(event: KeyboardEvent, view: EditorView, routes: ComposerKeyRoutes): boolean {
	const isSendCombo = routes.shiftEnterToSend ? event.shiftKey : !event.shiftKey;
	if (isSendCombo) {
		event.preventDefault();
		if (!event.repeat && routes.canSend) {
			routes.onSend();
		}
		return true;
	}
	event.preventDefault();
	const sel = view.state.selection.main;
	if (sel.empty) {
		const line = view.state.doc.lineAt(sel.head);
		const before = line.text.slice(0, sel.head - line.from);
		const after = line.text.slice(sel.head - line.from);
		const listEdit = computeListNewlineEdit(before, after);
		if (listEdit !== undefined) {
			const from = line.from + listEdit.replaceFromLineOffset;
			const to = line.from + listEdit.replaceToLineOffset;
			view.dispatch({
				changes: { from, to, insert: listEdit.insert },
				selection: { anchor: from + listEdit.insert.length },
				userEvent: "input",
			});
			return true;
		}
	}
	view.dispatch(view.state.replaceSelection("\n"), { userEvent: "input" });
	return true;
}

function handleHistoryArrow(
	event: KeyboardEvent,
	view: EditorView,
	input: Pick<CreateComposerStateInput, "runtimeRef" | "navStateRef" | "importedHistoryRef">,
): boolean {
	if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) {
		return false;
	}
	const docText = view.state.doc.toString();
	const sel = view.state.selection.main;
	const nav = input.navStateRef.current;
	const historyList = input.runtimeRef.current.history;

	const step =
		event.key === "ArrowUp"
			? (nav.index === null && docText.trim().length > 0) ||
				(nav.index !== null && view.state.doc.lineAt(sel.head).number !== 1)
				? undefined
				: stepHistoryUp(nav, historyList, docText)
			: nav.index === null || view.state.doc.lineAt(sel.head).number !== view.state.doc.lines
				? undefined
				: stepHistoryDown(nav, historyList);

	if (step === undefined || step.text === null) {
		return false;
	}
	event.preventDefault();
	input.navStateRef.current = step.state;
	input.importedHistoryRef.current = step.text;
	view.dispatch({
		changes: { from: 0, to: docText.length, insert: step.text },
		selection: { anchor: step.text.length },
		effects: setMentionsEffect.of([]),
		annotations: Transaction.addToHistory.of(false),
	});
	return true;
}

/** 创建一个完整配置好的 CM6 `EditorState`。 */
export function createComposerEditorState(input: CreateComposerStateInput): EditorState {
	const runtime = input.runtimeRef.current;
	return EditorState.create({
		doc: input.docText,
		selection: { anchor: input.docText.length },
		extensions: [
			history(),
			drawSelection(),
			keymap.of([...defaultKeymap, ...historyKeymap]),
			EditorView.lineWrapping,
			input.contentAttrsSlot.of(
				EditorView.contentAttributes.of(contentAttributesFor(input.placeholder, input.clickable)),
			),
			composerMentionsExtension(input.initialMentions ?? []),
			composerDecorationsExtension({
				knownCommands: runtime.knownCommands,
				refs: runtime.refs,
				workspaceFiles: runtime.workspaceFiles,
			}),
			Prec.highest(
				EditorView.domEventHandlers({
					keydown: (event, view) => {
						if (view.composing || isComposingKey(event)) {
							return false;
						}
						const ac = input.autocompleteRef.current;
						if (ac?.isOpen) {
							return handleAutocompleteKey(event, ac);
						}
						if (event.key === "Enter") {
							return handleEnterKey(event, view, input.runtimeRef.current.routes);
						}
						if (event.key === "ArrowUp" || event.key === "ArrowDown") {
							return handleHistoryArrow(event, view, input);
						}
						return false;
					},
					paste: (event, view) => {
						const data = event.clipboardData;
						if (data === null || data.files.length > 0) {
							return false;
						}
						const text = data.getData("text/plain");
						if (text.length === 0) {
							return false;
						}
						event.preventDefault();
						view.dispatch(view.state.replaceSelection(text.replace(/\r\n?/g, "\n")), {
							userEvent: "input.paste",
						});
						return true;
					},
					dragover: (event) => {
						const data = event.dataTransfer;
						if (data === null) {
							return false;
						}
						if (data.types.includes(FACET_FILE_DRAG_MIME) || data.types.includes("Files")) {
							event.preventDefault();
							return true;
						}
						return false;
					},
					drop: (event) => {
						const data = event.dataTransfer;
						if (data === null) {
							return false;
						}
						// 内部项目文件引用或外部系统文件都交由外层 Composer 处理，阻止 CM6 默认把文件内容当作文本插进输入框
						if (
							data.types.includes(FACET_FILE_DRAG_MIME) ||
							data.files.length > 0 ||
							data.types.includes("Files")
						) {
							event.preventDefault();
							return true;
						}
						return false;
					},
					click: (event, view) => {
						const open = input.runtimeRef.current.onOpenMentionFile;
						if (open === undefined || !(event.target instanceof HTMLElement)) {
							return false;
						}
						const mentionEl = event.target.closest<HTMLElement>(".composer-mention");
						if (
							mentionEl !== null &&
							mentionEl.dataset.openable !== "0" &&
							mentionEl.dataset.filePath !== undefined &&
							view.state.selection.main.empty
						) {
							open(mentionEl.dataset.filePath);
						}
						return false;
					},
				}),
			),
			EditorView.updateListener.of((update) => {
				const mentionsChanged =
					update.state.field(mentionsField, false) !== update.startState.field(mentionsField, false);
				input.runtimeRef.current.onStateChange(update.state, update.docChanged, update.selectionSet);
				if (update.docChanged || mentionsChanged) {
					input.runtimeRef.current.onDocChange(
						update.state.doc.toString(),
						update.state.field(mentionsField),
					);
				}
			}),
		],
	});
}
