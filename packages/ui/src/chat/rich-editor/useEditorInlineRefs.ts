/**
 * 输入框编辑器关联的结构化引用管理 hook。
 *
 * 负责为未自带 `id` 的外部 `refs` 分配稳定回退标识，并在外部未传 `onEnsureInlineFileRef` 时
 * 维护本地内联文件引用兜底列表，供 `ComposerEditor` 与装饰器按 `refId` 查表渲染。
 */
import type { ContextRef } from "@facet/protocol";
import { useCallback, useMemo, useRef, useState } from "react";
import { createRefId } from "../mention-refs.ts";

const EMPTY_REFS: readonly ContextRef[] = [];

export interface EditorInlineRefsResult {
	readonly effectiveRefs: readonly ContextRef[];
	readonly ensureInlineFile: (
		filePath: string,
		currentRefs: readonly ContextRef[],
	) => { readonly refId: string; readonly refs: readonly ContextRef[] };
	readonly clearLocalInlineRefs: () => void;
}

export function useEditorInlineRefs(
	refs: readonly ContextRef[],
	onEnsureInlineFileRef: ((filePath: string) => ContextRef) | undefined,
): EditorInlineRefsResult {
	const fallbackRefIdsRef = useRef(new WeakMap<ContextRef, string>());
	const normalizedExternalRefs = useMemo(() => {
		let needsAssign = false;
		const used = new Set(
			refs.map((item) => item.id).filter((id): id is string => id !== undefined && id.length > 0),
		);
		const next = refs.map((ref) => {
			if (ref.id !== undefined && ref.id.length > 0) {
				return ref;
			}
			needsAssign = true;
			let fallbackId = fallbackRefIdsRef.current.get(ref);
			if (fallbackId === undefined) {
				fallbackId = createRefId(used);
				fallbackRefIdsRef.current.set(ref, fallbackId);
			}
			used.add(fallbackId);
			return { ...ref, id: fallbackId };
		});
		return needsAssign ? next : refs;
	}, [refs]);

	const localInlineRefsRef = useRef<ContextRef[]>([]);
	const [localInlineRefs, setLocalInlineRefs] = useState<readonly ContextRef[]>(EMPTY_REFS);
	const effectiveRefs = useMemo(
		() =>
			localInlineRefs.length === 0 ? normalizedExternalRefs : [...normalizedExternalRefs, ...localInlineRefs],
		[localInlineRefs, normalizedExternalRefs],
	);

	const externalEnsureRef = useRef(onEnsureInlineFileRef);
	externalEnsureRef.current = onEnsureInlineFileRef;

	const ensureInlineFile = useCallback((filePath: string, currentRefs: readonly ContextRef[]) => {
		const handler = externalEnsureRef.current;
		if (handler !== undefined) {
			const created = handler(filePath);
			const id = created.id ?? createRefId();
			const withId: ContextRef = created.id === id ? created : { ...created, id };
			const nextRefs = currentRefs.some((item) => item.id === id) ? currentRefs : [...currentRefs, withId];
			return { refId: id, refs: nextRefs };
		}
		const existing = currentRefs.find(
			(item) => item.kind === "file" && item.placement === "inline" && item.path === filePath && item.id,
		);
		if (existing?.id !== undefined) {
			return { refId: existing.id, refs: currentRefs };
		}
		const usedIds = new Set(
			currentRefs.map((item) => item.id).filter((id): id is string => id !== undefined),
		);
		const created: ContextRef = {
			id: createRefId(usedIds),
			placement: "inline",
			kind: "file",
			path: filePath,
		};
		localInlineRefsRef.current = [...localInlineRefsRef.current, created];
		setLocalInlineRefs(localInlineRefsRef.current);
		return { refId: created.id as string, refs: [...currentRefs, created] };
	}, []);

	const clearLocalInlineRefs = useCallback(() => {
		if (localInlineRefsRef.current.length > 0) {
			localInlineRefsRef.current = [];
			setLocalInlineRefs(EMPTY_REFS);
		}
	}, []);

	return { effectiveRefs, ensureInlineFile, clearLocalInlineRefs };
}
