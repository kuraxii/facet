import type { ContextRef, ImageBlock } from "@facet/protocol";
import { describe, expect, it } from "vitest";
import {
	mergeClearedSteering,
	mergeQueuedTurns,
	partitionSteeringMirror,
	type QueuedMessageItem,
	syncSteeringMirror,
} from "./queue-state.ts";

const img = (id: string): ImageBlock => ({ type: "image", data: id, mimeType: "image/png" });
const fileRef: ContextRef = { kind: "file", path: "src/a.ts", start: 1, end: 5 };

describe("syncSteeringMirror", () => {
	it("保留未消费条目的图片附件并在消费后剔除", () => {
		const initial: QueuedMessageItem[] = [
			{ text: "第一句", images: [img("a")] },
			{ text: "第二句", images: [img("b")] },
		];
		expect(syncSteeringMirror(initial, ["第二句"])).toEqual([{ text: "第二句", images: [img("b")] }]);
		expect(syncSteeringMirror(initial, [])).toEqual([]);
	});

	it("兼容扩展直接入队的纯文本条目", () => {
		const initial: QueuedMessageItem[] = [{ text: "第一句", images: [img("a")] }];
		expect(syncSteeringMirror(initial, ["第一句", "扩展追加"])).toEqual([
			{ text: "第一句", images: [img("a")] },
			{ text: "扩展追加" },
		]);
	});
});

describe("mergeClearedSteering", () => {
	it("按 clearedTexts 顺序还原携带图片与引用的条目", () => {
		const mirror: QueuedMessageItem[] = [{ text: "a", images: [img("1")], refs: [fileRef] }, { text: "b" }];
		expect(mergeClearedSteering(mirror, ["a", "b"])).toEqual(mirror);
	});
});

describe("partitionSteeringMirror", () => {
	it("保留仍活跃的条目并按顺序给出已消费的条目供认领", () => {
		const mirror: QueuedMessageItem[] = [
			{ text: "第一句", images: [img("a")], refs: [fileRef] },
			{ text: "第二句", images: [img("b")] },
		];
		expect(partitionSteeringMirror(mirror, ["第二句"])).toEqual({
			kept: [{ text: "第二句", images: [img("b")] }],
			consumed: [{ text: "第一句", images: [img("a")], refs: [fileRef] }],
		});
		expect(partitionSteeringMirror(mirror, [])).toEqual({
			kept: [],
			consumed: mirror,
		});
	});
});

describe("mergeQueuedTurns", () => {
	it("合并多条排队的 followUp 时同步平移 mentions 偏移", () => {
		const merged = mergeQueuedTurns([
			{
				text: "先看 a.ts",
				refs: [{ id: "r1", placement: "inline", kind: "file", path: "src/a.ts" }],
				mentions: [{ start: 3, end: 7, refId: "r1" }],
			},
			{ text: "" },
			{
				text: "再改 b.ts",
				refs: [{ id: "r2", placement: "inline", kind: "file", path: "src/b.ts" }],
				mentions: [{ start: 3, end: 7, refId: "r2" }],
			},
		]);

		expect(merged.text).toBe("先看 a.ts\n\n再改 b.ts");
		expect(merged.mentions).toEqual([
			{ start: 3, end: 7, refId: "r1" },
			{ start: 12, end: 16, refId: "r2" },
		]);
		expect(merged.mentions.map((item) => merged.text.slice(item.start, item.end))).toEqual(["a.ts", "b.ts"]);
	});
});
