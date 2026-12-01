/**
 * 输入区结构化上下文引用的状态与持久化管理。
 *
 * 结构化引用按会话草稿键分开保存，重启时通过 `composer-drafts.ts` 自动剥去无从配对的
 * `imageId`；在途发送只清理发出去的那批快照，避免慢回执期间把用户新拾取的引用误删。
 */
import type { ContextRef } from "@facet/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ScopedStorage } from "../local-storage.ts";
import {
	DRAFT_SAVE_DEBOUNCE_MS,
	readPersistedDraftRefs,
	writePersistedDraftRefs,
} from "./composer-drafts.ts";

const EMPTY_REFS: readonly ContextRef[] = [];

export interface UseComposerRefsResult {
	pendingRefs: readonly ContextRef[];
	addRef: (ref: ContextRef) => void;
	removeRef: (index: number) => void;
	clearRefs: (key: string, sentCount?: number) => void;
	restoreRefs: (refs: readonly ContextRef[]) => void;
	forgetRefs: (file: string) => void;
	takePendingRefs: () => ContextRef[];
}

export function useComposerRefs(draftKey: string, storage: ScopedStorage | undefined): UseComposerRefsResult {
	const [draftRefs, setDraftRefs] = useState<ReadonlyMap<string, readonly ContextRef[]>>(() =>
		readPersistedDraftRefs(storage),
	);

	const pendingRefs = draftRefs.get(draftKey) ?? EMPTY_REFS;

	const latestRefs = useRef(draftRefs);
	latestRefs.current = draftRefs;
	useEffect(() => {
		const timer = window.setTimeout(() => {
			writePersistedDraftRefs(storage, draftRefs);
		}, DRAFT_SAVE_DEBOUNCE_MS);
		return () => window.clearTimeout(timer);
	}, [draftRefs, storage]);

	useEffect(() => {
		return () => {
			writePersistedDraftRefs(storage, latestRefs.current);
		};
	}, [storage]);

	const addRef = useCallback(
		(ref: ContextRef) => {
			setDraftRefs((current) => {
				const next = new Map(current);
				next.set(draftKey, [...(next.get(draftKey) ?? []), ref]);
				return next;
			});
		},
		[draftKey],
	);

	const removeRef = useCallback(
		(index: number) => {
			setDraftRefs((current) => {
				const list = current.get(draftKey);
				if (list === undefined || index < 0 || index >= list.length) {
					return current;
				}
				const rest = list.filter((_, itemIndex) => itemIndex !== index);
				const next = new Map(current);
				if (rest.length === 0) {
					next.delete(draftKey);
				} else {
					next.set(draftKey, rest);
				}
				return next;
			});
		},
		[draftKey],
	);

	const clearRefs = useCallback((key: string, sentCount?: number) => {
		setDraftRefs((current) => {
			const list = current.get(key);
			if (list === undefined) {
				return current;
			}
			const next = new Map(current);
			if (sentCount === undefined || sentCount >= list.length) {
				next.delete(key);
			} else {
				next.set(key, list.slice(sentCount));
			}
			return next;
		});
	}, []);

	const restoreRefs = useCallback(
		(refs: readonly ContextRef[]) => {
			if (refs.length === 0) {
				return;
			}
			setDraftRefs((current) => {
				const next = new Map(current);
				next.set(draftKey, [...refs, ...(next.get(draftKey) ?? [])]);
				return next;
			});
		},
		[draftKey],
	);

	const forgetRefs = useCallback(
		(file: string) => {
			clearRefs(file);
		},
		[clearRefs],
	);

	const takePendingRefs = useCallback((): ContextRef[] => {
		if (pendingRefs.length === 0) {
			return [];
		}
		const taken = [...pendingRefs];
		clearRefs(draftKey);
		return taken;
	}, [clearRefs, draftKey, pendingRefs]);

	return {
		pendingRefs,
		addRef,
		removeRef,
		clearRefs,
		restoreRefs,
		forgetRefs,
		takePendingRefs,
	};
}
