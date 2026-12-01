import type { ContextRef } from "@facet/protocol";
import { describe, expect, it } from "vitest";
import type { ScopedStorage } from "../local-storage.ts";
import {
	DRAFT_REFS_KEY,
	readPersistedDraftRefs,
	stripUnpersistedImageRefs,
	writePersistedDraftRefs,
} from "./composer-drafts.ts";

function memoryStorage(): ScopedStorage {
	const map = new Map<string, string>();
	return {
		getItem: (key) => map.get(key) ?? null,
		setItem: (key, value) => map.set(key, value),
		removeItem: (key) => map.delete(key),
	};
}

describe("composer-drafts", () => {
	it("持久化结构化引用时剥掉无字节可配对的 imageId 与 region", () => {
		const storage = memoryStorage();
		const refs: ContextRef[] = [
			{ kind: "file", path: "src/app.ts", start: 1, end: 8 },
			{
				kind: "browser-comment",
				pageUrl: "https://example.com",
				selector: "button.ok",
				imageId: "img_dead",
				region: [1, 2, 30, 40],
				body: "按钮错位",
			},
		];
		expect(stripUnpersistedImageRefs(refs)).toEqual([
			{ kind: "file", path: "src/app.ts", start: 1, end: 8 },
			{
				kind: "browser-comment",
				pageUrl: "https://example.com",
				selector: "button.ok",
				body: "按钮错位",
			},
		]);

		writePersistedDraftRefs(storage, new Map([["s1.jsonl", refs]]));
		expect(storage.getItem(DRAFT_REFS_KEY)).toBeTruthy();
		expect(readPersistedDraftRefs(storage).get("s1.jsonl")).toEqual([
			{ kind: "file", path: "src/app.ts", start: 1, end: 8 },
			{
				kind: "browser-comment",
				pageUrl: "https://example.com",
				selector: "button.ok",
				body: "按钮错位",
			},
		]);

		writePersistedDraftRefs(storage, new Map());
		expect(storage.getItem(DRAFT_REFS_KEY)).toBeNull();
	});
});
