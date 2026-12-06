import { describe, expect, it } from "vitest";
import { formatContextRef } from "./context-ref-label.ts";

describe("formatContextRef", () => {
	it("格式化文件与文件评论引用，带出文件名与 #L 行段且评论正文仅进悬浮提示", () => {
		expect(formatContextRef({ kind: "file", path: "src/routes/login.tsx", start: 40, end: 58 })).toEqual({
			label: "login.tsx#L40-58",
			name: "login.tsx",
			suffix: "#L40-58",
			detail: undefined,
			title: "src/routes/login.tsx",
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
			label: "app.ts#L12",
			name: "app.ts",
			suffix: "#L12",
			detail: undefined,
			title: "src/app.ts\n这里可能为空",
			iconKind: "file-comment",
		});

		expect(
			formatContextRef(
				{ kind: "file", path: "/repo/app/src/routes/login.tsx", start: 40, end: 58 },
				"/repo/app",
			),
		).toEqual({
			label: "login.tsx#L40-58",
			name: "login.tsx",
			suffix: "#L40-58",
			detail: undefined,
			title: "src/routes/login.tsx",
			iconKind: "file",
		});

		expect(formatContextRef({ kind: "file", path: "/outside/notes.md", start: 3 }, "/repo/app")).toEqual({
			label: "notes.md#L3",
			name: "notes.md",
			suffix: "#L3",
			detail: undefined,
			title: "/outside/notes.md",
			iconKind: "file",
		});
	});

	it("格式化引文与说明引用，消息引文直接显示摘录而不加角色前缀", () => {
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
				kind: "quote",
				id: "q_2",
				source: "message",
				label: "Assistant",
				text: "代码与预览区的结构化引文及行内评论",
			}),
		).toEqual({
			label: "代码与预览区的结构化引文及行内评论",
			detail: undefined,
			title: "代码与预览区的结构化引文及行内评论",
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
