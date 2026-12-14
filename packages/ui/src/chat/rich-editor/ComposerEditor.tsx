/**
 * 基于 CodeMirror 6 的聊天输入区编辑器。
 *
 * 底层真值始终是可读纯文本字符串 + `mentions` UTF-16 偏移表：不渲染复杂 Markdown 块、
 * 不转义任何字符；文首 `/命令` 与精确锚定的 `mentions` 区间渲染为原子胶囊装饰，
 * 并通过 `transactionFilter` + `invertedEffects` 保证触碰整块删除与撤销/重做闭环。
 */
import { Compartment, type EditorState, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { ContextRef, SlashCommand, TextMention } from "@facet/protocol";
import type { ReactNode, Ref, RefObject } from "react";
import {
	useCallback,
	useEffect,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { type HistoryNavState, normalizeHistory, resetHistoryNav } from "../history-nav.ts";
import type { MentionDirEntry } from "../mention-path.ts";
import { buildMentionCandidates, type MentionCandidate, sameTextMentions } from "../mention-refs.ts";
import {
	type ActiveAutocomplete,
	type AutocompleteHandle,
	ComposerAutocomplete,
} from "./ComposerAutocomplete.tsx";
import { setDecorationConfig } from "./composer-decorations.ts";
import {
	type ComposerEditorRuntime,
	type ComposerKeyRoutes,
	contentAttributesFor,
	createComposerEditorState,
	detectAutocomplete,
} from "./composer-extensions.ts";
import { dispatchMentionInsertion, setMentionsEffect } from "./composer-mentions.ts";
import { useEditorInlineRefs } from "./useEditorInlineRefs.ts";
import { editorCacheDefaultKey, useEditorViewSync } from "./useEditorViewSync.ts";

export type { ComposerKeyRoutes } from "./composer-extensions.ts";

/** 输入区对外的命令式句柄。 */
export interface ComposerHandle {
	/** 聚焦输入区 */
	focus: () => void;
	/** 把光标放到内容末尾 */
	placeCaretAtEnd: () => void;
	/** 在光标处插一枚结构化文件胶囊，写入干净路径并绑定 `refId` 偏移 */
	insertMention: (filePath: string) => void;
}

/** 输入域参数。 */
export interface ComposerEditorProps {
	/** 当前内容文本 */
	value: string;
	/** 正文中内联胶囊对应的 UTF-16 偏移区间 */
	mentions?: readonly TextMention[];
	/** 纯文本变化回调（保持单参以兼容只关心字符串的用法） */
	onChange: (value: string) => void;
	/** 文本与 `mentions` 同步变更的原子回调 */
	onDraftChange?: ((value: string, mentions: readonly TextMention[]) => void) | undefined;
	/** 为内联选中的工作区文件注册或复用 `placement: "inline"` 的结构化引用 */
	onEnsureInlineFileRef?: ((filePath: string) => ContextRef) | undefined;
	/** 占位符文案，同时作为输入域的 `aria-label` */
	placeholder: string;
	/** 发送按键落点 */
	routes: ComposerKeyRoutes;
	/** 输入区可以触发的命令 */
	commands?: readonly SlashCommand[];
	/** 选中一条界面自己处理的命令 */
	onRunCommand?: ((command: SlashCommand, args: string) => void) | undefined;
	/** 可 `@` 引用的文件路径 */
	mentionFiles?: readonly string[];
	/** `@` 菜单打开时重新拉取工作区文件清单 */
	onRefreshMentionFiles?: (() => void) | undefined;
	/** 按相对目录前缀动态列举目录项（支持 `@../` 访问上级目录） */
	onListMentionDirectory?: ((dirPrefix: string) => Promise<readonly MentionDirEntry[]>) | undefined;
	/** 当前会话工作目录：用于将 `../` 选中的工作区外文件解析为绝对路径 */
	cwd?: string | undefined;
	/** 当前消息关联的 `ContextRef`（包含顶部芯片与仅正文内联引用） */
	refs?: readonly ContextRef[];
	/** 当前草稿的键（会话文件），撤销栈按它隔离保存 */
	draftKey?: string;
	/** 点工作区文件胶囊时打开对应文件 */
	onOpenMentionFile?: ((filePath: string) => void) | undefined;
	/** 当前会话里已发消息，从旧到新：`↑`/`↓` 按它回溯 */
	sentHistory?: readonly string[];
	/** 补全菜单挂载容器（`.composer` 外框） */
	menuContainerRef?: RefObject<HTMLElement | null>;
	/** 对外命令式句柄 */
	handleRef?: Ref<ComposerHandle>;
	/** 底层 EditorView 实例，供单测或程序化交互使用 */
	editorRef?: RefObject<EditorView | null>;
}

const DEFAULT_DRAFT_KEY = editorCacheDefaultKey();
const EMPTY_COMMANDS: readonly SlashCommand[] = [];
const EMPTY_FILES: readonly string[] = [];
const EMPTY_REFS: readonly ContextRef[] = [];
const EMPTY_MENTIONS: readonly TextMention[] = [];
const EMPTY_HISTORY: readonly string[] = [];

function sameAutocomplete(a: ActiveAutocomplete, b: ActiveAutocomplete): boolean {
	if (a === b) {
		return true;
	}
	if (a === null || b === null || a.kind !== b.kind) {
		return false;
	}
	return a.match.from === b.match.from && a.match.to === b.match.to && a.match.query === b.match.query;
}

/** 聊天输入区编辑器。 */
export function ComposerEditor({
	value,
	mentions,
	onChange,
	onDraftChange,
	onEnsureInlineFileRef,
	placeholder,
	routes,
	commands = EMPTY_COMMANDS,
	onRunCommand,
	mentionFiles = EMPTY_FILES,
	onRefreshMentionFiles,
	onListMentionDirectory,
	cwd,
	refs = EMPTY_REFS,
	draftKey,
	onOpenMentionFile,
	sentHistory = EMPTY_HISTORY,
	menuContainerRef,
	handleRef,
	editorRef,
}: ComposerEditorProps): ReactNode {
	const isMentionsControlled = mentions !== undefined;
	const resolvedMentions = mentions ?? EMPTY_MENTIONS;
	const hostRef = useRef<HTMLDivElement>(null);
	const viewRef = useRef<EditorView | null>(null);
	const stateCacheRef = useRef(new Map<string, EditorState>());
	const activeDraftKeyRef = useRef(draftKey ?? DEFAULT_DRAFT_KEY);
	const lastEmittedRef = useRef<{ text: string; mentions: readonly TextMention[] }>({
		text: value,
		mentions: resolvedMentions,
	});
	const importedHistoryRef = useRef<string | null>(null);
	const navStateRef = useRef<HistoryNavState>(resetHistoryNav());
	const autocompleteRef = useRef<AutocompleteHandle | null>(null);
	const contentAttrsSlot = useRef(new Compartment());

	const { effectiveRefs, ensureInlineFile, clearLocalInlineRefs } = useEditorInlineRefs(
		refs,
		onEnsureInlineFileRef,
	);
	const [trigger, setTrigger] = useState<ActiveAutocomplete>(null);
	/** 已生效的触发状态：`@` 菜单是不是刚打开，按它和前一次比较，不依赖异步的 setState 回调 */
	const triggerRef = useRef<ActiveAutocomplete>(null);
	const onRefreshMentionFilesRef = useRef(onRefreshMentionFiles);
	onRefreshMentionFilesRef.current = onRefreshMentionFiles;

	const workspaceFiles = useMemo(() => new Set(mentionFiles), [mentionFiles]);
	const mentionCandidates = useMemo(
		() => buildMentionCandidates(effectiveRefs, mentionFiles),
		[effectiveRefs, mentionFiles],
	);
	const hasMentionTargets = mentionCandidates.length > 0 || onListMentionDirectory !== undefined;
	const knownCommands = useMemo(() => new Set(commands.map((command) => command.name)), [commands]);
	const normalizedHistory = useMemo(() => normalizeHistory(sentHistory), [sentHistory]);

	const refreshTrigger = useCallback(
		(state: EditorState, hasMentions: boolean, nextCommands: ReadonlySet<string>, hasCommands: boolean) => {
			const next = detectAutocomplete(state, hasMentions, nextCommands, hasCommands);
			const previous = triggerRef.current;
			triggerRef.current = next;
			// 只在 `@` 菜单刚打开这一刻重列文件，菜单里继续输入查询串不重复拉取
			if (next?.kind === "mention" && previous?.kind !== "mention") {
				onRefreshMentionFilesRef.current?.();
			}
			setTrigger((current) => (sameAutocomplete(current, next) ? current : next));
		},
		[],
	);

	const onChangeRef = useRef(onChange);
	onChangeRef.current = onChange;
	const onDraftChangeRef = useRef(onDraftChange);
	onDraftChangeRef.current = onDraftChange;

	const runtimeRef = useRef<ComposerEditorRuntime>({
		routes,
		workspaceFiles,
		refs: effectiveRefs,
		knownCommands,
		hasMentions: hasMentionTargets,
		hasCommands: commands.length > 0,
		history: normalizedHistory,
		onOpenMentionFile,
		onDocChange: (nextText, nextMentions) => {
			if (
				nextText === lastEmittedRef.current.text &&
				sameTextMentions(nextMentions, lastEmittedRef.current.mentions)
			) {
				return;
			}
			lastEmittedRef.current = { text: nextText, mentions: nextMentions };
			if (nextText === importedHistoryRef.current) {
				importedHistoryRef.current = null;
			} else {
				navStateRef.current = resetHistoryNav();
			}
			// 已提供结构化双参回调时走单一原子通道，避免再触发旧版纯文本 onChange 清掉刚写入的 mentions
			if (onDraftChangeRef.current !== undefined) {
				onDraftChangeRef.current(nextText, nextMentions);
			} else {
				onChangeRef.current(nextText);
			}
		},
		onStateChange: (state, docChanged, selectionSet) => {
			stateCacheRef.current.set(activeDraftKeyRef.current, state);
			if (docChanged || selectionSet) {
				const cur = runtimeRef.current;
				refreshTrigger(state, cur.hasMentions, cur.knownCommands, cur.hasCommands);
			}
		},
	});
	runtimeRef.current.routes = routes;
	runtimeRef.current.workspaceFiles = workspaceFiles;
	runtimeRef.current.refs = effectiveRefs;
	runtimeRef.current.knownCommands = knownCommands;
	runtimeRef.current.hasMentions = hasMentionTargets;
	runtimeRef.current.hasCommands = commands.length > 0;
	runtimeRef.current.history = normalizedHistory;
	runtimeRef.current.onOpenMentionFile = onOpenMentionFile;

	// 挂载唯一 EditorView 实例，并按会话 key 缓存撤销栈
	// biome-ignore lint/correctness/useExhaustiveDependencies: 视图只在挂载时创建一次，后续通过 dispatch/setState 同步
	useLayoutEffect(() => {
		const host = hostRef.current;
		if (host === null) {
			return;
		}
		const initialKey = draftKey ?? DEFAULT_DRAFT_KEY;
		activeDraftKeyRef.current = initialKey;
		const initialState = createComposerEditorState({
			docText: value,
			initialMentions: resolvedMentions,
			placeholder,
			clickable: onOpenMentionFile !== undefined,
			contentAttrsSlot: contentAttrsSlot.current,
			runtimeRef,
			autocompleteRef,
			navStateRef,
			importedHistoryRef,
		});
		stateCacheRef.current.set(initialKey, initialState);
		const view = new EditorView({ state: initialState, parent: host });
		viewRef.current = view;
		if (editorRef !== undefined) {
			editorRef.current = view;
		}
		return () => {
			if (editorRef !== undefined) {
				editorRef.current = null;
			}
			viewRef.current = null;
			view.destroy();
		};
	}, []);

	useEditorViewSync({
		viewRef,
		stateCacheRef,
		activeDraftKeyRef,
		lastEmittedRef,
		navStateRef,
		importedHistoryRef,
		autocompleteRef,
		contentAttrsSlot,
		runtimeRef,
		draftKey,
		value,
		resolvedMentions,
		isMentionsControlled,
		placeholder,
		onOpenMentionFile,
		knownCommands,
		effectiveRefs,
		workspaceFiles,
		hasMentionTargets,
		hasCommands: commands.length > 0,
		refreshTrigger,
	});

	// 同一会话下的外部改值（清空、历史回退重编等）同步进文档与 mentionsField
	useLayoutEffect(() => {
		const view = viewRef.current;
		if (view === null) {
			return;
		}
		const textChanged = value !== lastEmittedRef.current.text;
		const mentionsChanged =
			isMentionsControlled && !sameTextMentions(resolvedMentions, lastEmittedRef.current.mentions);
		if (!textChanged && !mentionsChanged) {
			return;
		}
		lastEmittedRef.current = {
			text: value,
			mentions: isMentionsControlled ? resolvedMentions : textChanged ? [] : lastEmittedRef.current.mentions,
		};
		if (value.length === 0) {
			clearLocalInlineRefs();
		}
		view.dispatch({
			...(textChanged ? { changes: { from: 0, to: view.state.doc.length, insert: value } } : {}),
			...(textChanged ? { selection: { anchor: value.length } } : {}),
			...(mentionsChanged || textChanged ? { effects: setMentionsEffect.of(resolvedMentions) } : {}),
			annotations: Transaction.addToHistory.of(false),
		});
	}, [clearLocalInlineRefs, isMentionsControlled, resolvedMentions, value]);

	// 占位符、点击态或引用/目录/命令清单变化时重配视图装饰
	useEffect(() => {
		const view = viewRef.current;
		if (view === null) {
			return;
		}
		view.dispatch({
			effects: [
				setDecorationConfig.of({ knownCommands, refs: effectiveRefs, workspaceFiles }),
				contentAttrsSlot.current.reconfigure(
					EditorView.contentAttributes.of(contentAttributesFor(placeholder, onOpenMentionFile !== undefined)),
				),
			],
		});
		refreshTrigger(view.state, hasMentionTargets, knownCommands, commands.length > 0);
	}, [
		commands.length,
		effectiveRefs,
		hasMentionTargets,
		knownCommands,
		onOpenMentionFile,
		placeholder,
		refreshTrigger,
		workspaceFiles,
	]);

	const applyAutocompleteText = useCallback((from: number, to: number, insert: string) => {
		const view = viewRef.current;
		if (view === null) {
			return;
		}
		view.dispatch({
			changes: { from, to, insert },
			selection: { anchor: from + insert.length },
			userEvent: "input.complete",
		});
	}, []);

	const applyAutocompleteMention = useCallback(
		(from: number, to: number, candidate: MentionCandidate) => {
			const view = viewRef.current;
			if (view === null) {
				return;
			}
			let refId = candidate.refId;
			let nextRefs = runtimeRef.current.refs;
			if (refId === undefined) {
				const targetPath = candidate.openablePath ?? candidate.insertText;
				const ensured = ensureInlineFile(targetPath, runtimeRef.current.refs);
				refId = ensured.refId;
				nextRefs = ensured.refs;
				runtimeRef.current.refs = nextRefs;
			}
			dispatchMentionInsertion(view, {
				from,
				to,
				insertText: candidate.insertText,
				refId,
				userEvent: "input.complete",
				extraEffects: [
					setDecorationConfig.of({
						knownCommands: runtimeRef.current.knownCommands,
						refs: nextRefs,
						workspaceFiles: runtimeRef.current.workspaceFiles,
					}),
				],
			});
		},
		[ensureInlineFile],
	);

	useImperativeHandle(
		handleRef,
		() => ({
			focus: () => viewRef.current?.focus(),
			placeCaretAtEnd: () => {
				const view = viewRef.current;
				if (view === null) {
					return;
				}
				view.focus();
				view.dispatch({ selection: { anchor: view.state.doc.length } });
			},
			insertMention: (filePath: string) => {
				const view = viewRef.current;
				if (view === null) {
					return;
				}
				const ensured = ensureInlineFile(filePath, runtimeRef.current.refs);
				runtimeRef.current.refs = ensured.refs;
				view.focus();
				const sel = view.state.selection.main;
				dispatchMentionInsertion(view, {
					from: sel.from,
					to: sel.to,
					insertText: filePath,
					refId: ensured.refId,
					userEvent: "input",
					extraEffects: [
						setDecorationConfig.of({
							knownCommands: runtimeRef.current.knownCommands,
							refs: ensured.refs,
							workspaceFiles: runtimeRef.current.workspaceFiles,
						}),
					],
				});
			},
		}),
		[ensureInlineFile],
	);

	return (
		<>
			<div ref={hostRef} className="composer-cm-host" />
			{value.length === 0 ? (
				<div className="composer-placeholder" aria-hidden="true">
					{placeholder}
				</div>
			) : null}
			<ComposerAutocomplete
				trigger={trigger}
				commands={commands}
				mentionFiles={mentionFiles}
				candidates={mentionCandidates}
				onListMentionDirectory={onListMentionDirectory}
				cwd={cwd}
				menuContainerRef={menuContainerRef}
				onRunCommand={onRunCommand}
				onApplyText={applyAutocompleteText}
				onApplyMention={applyAutocompleteMention}
				handleRef={autocompleteRef}
			/>
		</>
	);
}
