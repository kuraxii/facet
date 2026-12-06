import type { ContextRef } from "@facet/protocol";
import { describe, expect, it } from "vitest";
import type { ScopedStorage } from "../local-storage.ts";
import { DRAFT_REFS_KEY, readPersistedDraftRefs, writePersistedDraftRefs } from "./composer-drafts.ts";

function memoryStorage(): ScopedStorage {
	const map = new Map<string, string>();
	return {
		getItem: (key) => map.get(key) ?? null,
		setItem: (key, value) => map.set(key, value),
		removeItem: (key) => map.delete(key),
	};
}

describe("composer-drafts", () => {
	it("读写持久化结构化引用，并在清空后移除存储键", () => {
		const storage = memoryStorage();
		const refs: ContextRef[] = [
			{ kind: "file", path: "src/app.ts", start: 1, end: 8 },
			{
				kind: "file-comment",
				path: "src/app.ts",
				start: 2,
				end: 4,
				body: "按钮错位",
			},
		];

		writePersistedDraftRefs(storage, new Map([["s1.jsonl", refs]]));
		expect(storage.getItem(DRAFT_REFS_KEY)).toBeTruthy();
		expect(readPersistedDraftRefs(storage).get("s1.jsonl")).toEqual(refs);

		writePersistedDraftRefs(storage, new Map());
		expect(storage.getItem(DRAFT_REFS_KEY)).toBeNull();
	});
});
