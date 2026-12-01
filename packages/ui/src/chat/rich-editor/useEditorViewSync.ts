/**
 * CM6 EditorView 按 `draftKey` 切换隔离撤销栈与外部改值同步 Hook。
 */
import type { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { ContextRef, TextMention } from "@facet/protocol";
import { type RefObject, useLayoutEffect } from "react";
import { type HistoryNavState, resetHistoryNav } from "../history-nav.ts";
import { sameTextMentions } from "../mention-refs.ts";
import type { AutocompleteHandle } from "./ComposerAutocomplete.tsx";
import { setDecorationConfig } from "./composer-decorations.ts";
import {
	type ComposerEditorRuntime,
	contentAttributesFor,
	createComposerEditorState,
} from "./composer-extensions.ts";
import { mentionsField } from "./composer-mentions.ts";

const DRAFT_HISTORY_LIMIT = 50;
const DEFAULT_DRAFT_KEY = "facet.composer.default";

export interface UseEditorViewSyncOptions {
	readonly viewRef: RefObject<EditorView | null>;
	readonly stateCacheRef: RefObject<Map<string, EditorState>>;
	readonly activeDraftKeyRef: RefObject<string>;
	readonly lastEmittedRef: RefObject<{ text: string; mentions: readonly TextMention[] }>;
	readonly navStateRef: RefObject<HistoryNavState>;
	readonly importedHistoryRef: RefObject<string | null>;
	readonly autocompleteRef: RefObject<AutocompleteHandle | null>;
	readonly contentAttrsSlot: RefObject<Compartment>;
	readonly runtimeRef: RefObject<ComposerEditorRuntime>;
	readonly draftKey: string | undefined;
	readonly value: string;
	readonly resolvedMentions: readonly TextMention[];
	readonly isMentionsControlled: boolean;
	readonly placeholder: string;
	readonly onOpenMentionFile: ((filePath: string) => void) | undefined;
	readonly knownCommands: ReadonlySet<string>;
	readonly effectiveRefs: readonly ContextRef[];
	readonly workspaceFiles: ReadonlySet<string>;
	readonly hasMentionTargets: boolean;
	readonly hasCommands: boolean;
	readonly refreshTrigger: (
		state: EditorState,
		hasMentions: boolean,
		nextCommands: ReadonlySet<string>,
		hasCommands: boolean,
	) => void;
}

export function useEditorViewSync(options: UseEditorViewSyncOptions): void {
	const {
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
		hasCommands,
		refreshTrigger,
	} = options;

	// biome-ignore lint/correctness/useExhaustiveDependencies: 仅在 draftKey 切换时换状态；同会话改值由下方效应处理
	useLayoutEffect(() => {
		const view = viewRef.current;
		if (view === null) {
			return;
		}
		const nextKey = draftKey ?? DEFAULT_DRAFT_KEY;
		if (activeDraftKeyRef.current === nextKey) {
			return;
		}
		activeDraftKeyRef.current = nextKey;
		navStateRef.current = resetHistoryNav();
		importedHistoryRef.current = null;
		lastEmittedRef.current = { text: value, mentions: resolvedMentions };

		const cache = stateCacheRef.current;
		const existing = cache.get(nextKey);
		let nextState: EditorState;
		if (
			existing !== undefined &&
			existing.doc.toString() === value &&
			(!isMentionsControlled || sameTextMentions(existing.field(mentionsField), resolvedMentions))
		) {
			cache.delete(nextKey);
			cache.set(nextKey, existing);
			nextState = existing;
		} else {
			nextState = createComposerEditorState({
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
			cache.set(nextKey, nextState);
			for (const oldest of cache.keys()) {
				if (cache.size <= DRAFT_HISTORY_LIMIT) {
					break;
				}
				cache.delete(oldest);
			}
		}
		view.setState(nextState);
		view.dispatch({
			effects: [
				setDecorationConfig.of({ knownCommands, refs: effectiveRefs, workspaceFiles }),
				contentAttrsSlot.current.reconfigure(
					EditorView.contentAttributes.of(contentAttributesFor(placeholder, onOpenMentionFile !== undefined)),
				),
			],
		});
		refreshTrigger(view.state, hasMentionTargets, knownCommands, hasCommands);
	}, [draftKey]);
}

export function editorCacheDefaultKey(): string {
	return DEFAULT_DRAFT_KEY;
}
