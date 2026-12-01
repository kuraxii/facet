/**
 * 输入区结构化上下文引用的状态与持久化管理。
 *
 * 按会话草稿键分开保存，统一保证每条引用拥有稳定 `id`；顶部芯片删除时若正文仍引用该
 * 条目则转为 `placement: "inline"`，在途发送按发出快照里的 `id` 精确核销，发送后与发送前
 * 自动清理孤儿内联条目。
 */
import { type ContextRef, pruneOrphanInlineRefs, type TextMention } from "@facet/protocol";
import { createRefId, ensureContextRefId } from "@facet/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ScopedStorage } from "../local-storage.ts";
import {
	DRAFT_SAVE_DEBOUNCE_MS,
	readPersistedDraftRefs,
	writePersistedDraftRefs,
} from "./composer-drafts.ts";

const EMPTY_REFS: readonly ContextRef[] = [];

function assignStableIds(refs: readonly ContextRef[], usedIds: Set<string>): ContextRef[] {
	return refs.map((ref) => {
		const withId = ensureContextRefId(ref, usedIds);
		usedIds.add(withId.id);
		return withId;
	});
}

export interface UseComposerRefsResult {
	pendingRefs: readonly ContextRef[];
	addRef: (ref: ContextRef) => void;
	ensureInlineFileRef: (filePath: string) => ContextRef;
	removeRef: (index: number, activeMentions?: readonly TextMention[]) => void;
	clearRefs: (key: string, sentRefIds?: ReadonlySet<string>, activeMentions?: readonly TextMention[]) => void;
	restoreRefs: (refs: readonly ContextRef[]) => void;
	forgetRefs: (file: string) => void;
	takePendingRefs: (activeMentions?: readonly TextMention[]) => ContextRef[];
}

export function useComposerRefs(draftKey: string, storage: ScopedStorage | undefined): UseComposerRefsResult {
	const [draftRefs, setDraftRefs] = useState<ReadonlyMap<string, readonly ContextRef[]>>(() => {
		const loaded = readPersistedDraftRefs(storage);
		const normalized = new Map<string, readonly ContextRef[]>();
		for (const [key, list] of loaded.entries()) {
			normalized.set(key, assignStableIds(list, new Set()));
		}
		return normalized;
	});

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
				const list = current.get(draftKey) ?? EMPTY_REFS;
				const used = new Set(list.map((item) => item.id).filter((id): id is string => id !== undefined));
				const nextRef = ensureContextRefId(ref, used);
				const next = new Map(current);
				next.set(draftKey, [...list, nextRef]);
				latestRefs.current = next;
				return next;
			});
		},
		[draftKey],
	);

	const ensureInlineFileRef = useCallback(
		(filePath: string): ContextRef => {
			const list = latestRefs.current.get(draftKey) ?? EMPTY_REFS;
			const existing = list.find(
				(item) =>
					item.kind === "file" &&
					item.placement === "inline" &&
					item.path === filePath &&
					item.id !== undefined,
			);
			if (existing !== undefined) {
				return existing;
			}
			const used = new Set(list.map((item) => item.id).filter((id): id is string => id !== undefined));
			const created: ContextRef = {
				id: createRefId(used),
				placement: "inline",
				kind: "file",
				path: filePath,
			};
			const nextMap = new Map(latestRefs.current);
			nextMap.set(draftKey, [...list, created]);
			latestRefs.current = nextMap;
			setDraftRefs(nextMap);
			return created;
		},
		[draftKey],
	);

	const removeRef = useCallback(
		(index: number, activeMentions: readonly TextMention[] = []) => {
			setDraftRefs((current) => {
				const list = current.get(draftKey);
				if (list === undefined || index < 0 || index >= list.length) {
					return current;
				}
				const target = list[index];
				if (target === undefined) {
					return current;
				}
				const stillReferenced =
					target.id !== undefined && activeMentions.some((mention) => mention.refId === target.id);
				const rest = stillReferenced
					? list.map((item, itemIndex) =>
							itemIndex === index ? { ...item, placement: "inline" as const } : item,
						)
					: list.filter((_, itemIndex) => itemIndex !== index);

				const next = new Map(current);
				if (rest.length === 0) {
					next.delete(draftKey);
				} else {
					next.set(draftKey, rest);
				}
				latestRefs.current = next;
				return next;
			});
		},
		[draftKey],
	);

	const clearRefs = useCallback(
		(key: string, sentRefIds?: ReadonlySet<string>, activeMentions: readonly TextMention[] = []) => {
			setDraftRefs((current) => {
				const list = current.get(key);
				if (list === undefined) {
					return current;
				}
				const next = new Map(current);
				if (sentRefIds === undefined) {
					next.delete(key);
				} else {
					const remaining = pruneOrphanInlineRefs(
						list.filter((item) => item.id === undefined || !sentRefIds.has(item.id)),
						activeMentions,
					);
					if (remaining.length === 0) {
						next.delete(key);
					} else {
						next.set(key, remaining);
					}
				}
				latestRefs.current = next;
				return next;
			});
		},
		[],
	);

	const restoreRefs = useCallback(
		(refs: readonly ContextRef[]) => {
			if (refs.length === 0) {
				return;
			}
			setDraftRefs((current) => {
				const existing = current.get(draftKey) ?? EMPTY_REFS;
				const used = new Set(existing.map((item) => item.id).filter((id): id is string => id !== undefined));
				const normalized = assignStableIds(refs, used);
				const existingIds = new Set(
					existing.map((item) => item.id).filter((id): id is string => id !== undefined),
				);
				const deduped = normalized.filter((item) => item.id === undefined || !existingIds.has(item.id));
				const next = new Map(current);
				next.set(draftKey, [...deduped, ...existing]);
				latestRefs.current = next;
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

	const takePendingRefs = useCallback(
		(activeMentions: readonly TextMention[] = []): ContextRef[] => {
			if (pendingRefs.length === 0) {
				return [];
			}
			const taken = pruneOrphanInlineRefs(pendingRefs, activeMentions);
			clearRefs(draftKey);
			return taken;
		},
		[clearRefs, draftKey, pendingRefs],
	);

	return {
		pendingRefs,
		addRef,
		ensureInlineFileRef,
		removeRef,
		clearRefs,
		restoreRefs,
		forgetRefs,
		takePendingRefs,
	};
}
