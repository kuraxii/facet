import { describe, expect, it } from "vitest";
import { formatContextRef } from "./context-ref-label.ts";

describe("formatContextRef", () => {
	it("格式化文件与文件评论引用，带出文件名、行段与评论摘要", () => {
		expect(formatContextRef({ kind: "file", path: "src/routes/login.tsx", start: 40, end: 58 })).toEqual({
			label: "login.tsx:40-58",
			detail: undefined,
			title: "src/routes/login.tsx:40-58",
			iconKind: "file",
		});

		expect(
			formatContextRef({
				kind: "file-comment",
				path: "src/app.ts",
				start: 12,
				end: 12,
				body: "这里可能为空",
			}),
		).toEqual({
			label: "app.ts:12",
			detail: "这里可能为空",
			title: "src/app.ts:12\n这里可能为空",
			iconKind: "file-comment",
		});
	});

	it("格式化引文与说明引用", () => {
		expect(
			formatContextRef({
				kind: "quote",
				id: "q_1",
				source: "terminal",
				label: "build",
				text: "error TS2322",
			}),
		).toEqual({
			label: "build",
			detail: "error TS2322",
			title: "error TS2322",
			iconKind: "quote",
		});

		expect(
			formatContextRef({
				kind: "note",
				origin: "host",
				label: "本机",
				subject: "当前工作主机",
			}),
		).toEqual({
			label: "本机",
			detail: "当前工作主机",
			title: "当前工作主机",
			iconKind: "note",
		});
	});
});
