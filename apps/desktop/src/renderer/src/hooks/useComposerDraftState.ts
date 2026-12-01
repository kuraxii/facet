/**
 * 输入区草稿文本、内联引用偏移表及扩展编辑器写回状态的持久化 Hook。
 */
import type { HostHandshake, SessionView } from "@facet/client-core";
import type { TextMention } from "@facet/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ScopedStorage } from "../local-storage.ts";
import {
	DRAFT_SAVE_DEBOUNCE_MS,
	defaultDraftStorage,
	readDrafts,
	readPersistedDraftMentions,
	writeDrafts,
	writePersistedDraftMentions,
} from "./composer-drafts.ts";

const EMPTY_MENTIONS: readonly TextMention[] = [];

export interface UseComposerDraftStateOptions {
	readonly draftKey: string;
	readonly session: SessionView | undefined;
	readonly host: HostHandshake | undefined;
	readonly storage: ScopedStorage | undefined;
	readonly forgetImages: (file: string) => void;
	readonly forgetRefs: (file: string) => void;
}

export interface UseComposerDraftStateResult {
	readonly draft: string;
	readonly draftMentions: readonly TextMention[];
	readonly getLatestDraft: (key?: string) => string;
	readonly getLatestMentions: (key?: string) => readonly TextMention[];
	readonly updateDraft: (change: string | ((current: string) => string)) => void;
	readonly updateDraftContent: (text: string, mentions: readonly TextMention[]) => void;
	readonly forgetDraft: (file: string) => void;
}

export function useComposerDraftState(options: UseComposerDraftStateOptions): UseComposerDraftStateResult {
	const { draftKey, session, host, storage, forgetImages, forgetRefs } = options;
	const [drafts, setDrafts] = useState<Record<string, string>>(() => readDrafts(storage));
	const [draftMentionsByKey, setDraftMentionsByKey] = useState<ReadonlyMap<string, readonly TextMention[]>>(
		() => readPersistedDraftMentions(storage, drafts),
	);

	const draft = drafts[draftKey] ?? "";
	const draftMentions = draftMentionsByKey.get(draftKey) ?? EMPTY_MENTIONS;
	const draftKeyRef = useRef(draftKey);
	draftKeyRef.current = draftKey;

	const latestDraftsRef = useRef(drafts);
	latestDraftsRef.current = drafts;
	const latestMentionsRef = useRef(draftMentionsByKey);
	latestMentionsRef.current = draftMentionsByKey;

	const getLatestDraft = useCallback((key?: string) => {
		return latestDraftsRef.current[key ?? draftKeyRef.current] ?? "";
	}, []);
	const getLatestMentions = useCallback((key?: string) => {
		return latestMentionsRef.current.get(key ?? draftKeyRef.current) ?? EMPTY_MENTIONS;
	}, []);

	const updateDraftContent = useCallback(
		(text: string, mentions: readonly TextMention[]) => {
			setDrafts((current) => {
				const next = { ...current };
				if (text.length === 0) {
					delete next[draftKey];
				} else {
					next[draftKey] = text;
				}
				return next;
			});
			setDraftMentionsByKey((current) => {
				const next = new Map(current);
				if (text.length === 0 || mentions.length === 0) {
					next.delete(draftKey);
				} else {
					next.set(draftKey, [...mentions]);
				}
				return next;
			});
		},
		[draftKey],
	);

	const updateDraft = useCallback(
		(change: string | ((current: string) => string)) => {
			setDrafts((current) => {
				const prevText = current[draftKey] ?? "";
				const value = typeof change === "function" ? change(prevText) : change;
				const next = { ...current };
				if (value.length === 0) {
					delete next[draftKey];
				} else {
					next[draftKey] = value;
				}
				return next;
			});
			if (typeof change === "string") {
				setDraftMentionsByKey((current) => {
					if (!current.has(draftKey)) {
						return current;
					}
					const next = new Map(current);
					next.delete(draftKey);
					return next;
				});
			}
		},
		[draftKey],
	);

	useEffect(() => {
		const timer = window.setTimeout(() => {
			writeDrafts(storage, drafts);
			writePersistedDraftMentions(storage, draftMentionsByKey);
		}, DRAFT_SAVE_DEBOUNCE_MS);
		return () => window.clearTimeout(timer);
	}, [draftMentionsByKey, drafts, storage]);

	useEffect(() => {
		return () => {
			writeDrafts(storage, latestDraftsRef.current);
			writePersistedDraftMentions(storage, latestMentionsRef.current);
		};
	}, [storage]);

	const forgetDraft = useCallback(
		(file: string) => {
			setDrafts((current) => {
				if (!Object.hasOwn(current, file)) {
					return current;
				}
				const next = { ...current };
				delete next[file];
				return next;
			});
			setDraftMentionsByKey((current) => {
				if (!current.has(file)) {
					return current;
				}
				const next = new Map(current);
				next.delete(file);
				return next;
			});
			forgetImages(file);
			forgetRefs(file);
		},
		[forgetImages, forgetRefs],
	);

	const editorUpdate = session?.state.extensionUi.editor;
	const editorSource =
		host === undefined || session === undefined
			? undefined
			: `facet.extensionEditor.${host.hostId}.${session.channel}`;
	const editorDraftKey = session?.state.file;
	useEffect(() => {
		if (
			editorUpdate === undefined ||
			editorSource === undefined ||
			editorDraftKey === undefined ||
			host?.role === "viewer"
		) {
			return;
		}
		const extStorage = storage ?? defaultDraftStorage();
		if (extStorage?.getItem(editorSource) === editorUpdate.id) return;
		setDrafts((current) => ({ ...current, [editorDraftKey]: editorUpdate.text }));
		setDraftMentionsByKey((current) => {
			if (!current.has(editorDraftKey)) {
				return current;
			}
			const next = new Map(current);
			next.delete(editorDraftKey);
			return next;
		});
		extStorage?.setItem(editorSource, editorUpdate.id);
	}, [editorUpdate, editorSource, editorDraftKey, host?.role, storage]);

	return {
		draft,
		draftMentions,
		getLatestDraft,
		getLatestMentions,
		updateDraft,
		updateDraftContent,
		forgetDraft,
	};
}
