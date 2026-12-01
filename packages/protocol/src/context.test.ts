import { describe, expect, it } from "vitest";
import type { ContextRef } from "./context.ts";
import { DISPATCH_CONTRACTS } from "./generated/checks.ts";

/**
 * 派发守卫对 `chat/turnStarted` 的判定。
 *
 * 结构化引用是入站数据：每一种 `kind` 的形状都要由生成守把关，不能等到编译层再碰运气。
 */
function checkTurn(input: Record<string, unknown>): boolean {
	const contract = DISPATCH_CONTRACTS["chat/turnStarted"];
	if (contract === undefined) throw new Error("契约缺失");
	return contract.check({ type: "chat/turnStarted", ...input });
}

/** 六种引用各一条，覆盖所有可派发的种类。 */
const REFS: ContextRef[] = [
	{ kind: "file", path: "src/app.ts", start: 10, end: 20 },
	{ kind: "file-comment", path: "src/app.ts", start: 12, end: 12, body: "这里要防 null" },
	{
		kind: "element",
		pageUrl: "https://example.com/login",
		pageTitle: "登录",
		selector: "button.submit",
		role: "button",
		name: "提交",
		source: "app/login.tsx:42",
		html: '<button class="submit">提交</button>',
	},
	{
		kind: "browser-comment",
		pageUrl: "https://example.com/login",
		selector: "button.submit",
		imageId: "img_ab12cd34",
		region: [12, 40, 120, 32],
		body: "这个按钮太小了",
	},
	{ kind: "quote", id: "q_1", source: "terminal", ref: "build", text: "error TS2322", body: "这是哪来的" },
	{ kind: "note", origin: "host", label: "本机", subject: "用户当前连着的这台主机", href: "host:local" },
];

describe("结构化上下文引用的入站守卫", () => {
	it("六种引用都能通过", () => {
		expect(checkTurn({ text: "", refs: REFS })).toBe(true);
	});

	it("不带 refs 与只带图片仍然通过", () => {
		expect(checkTurn({ text: "你好" })).toBe(true);
		expect(
			checkTurn({
				text: "",
				images: [{ type: "image", data: "AAAA", mimeType: "image/png", id: "img_1", name: "shot.png" }],
			}),
		).toBe(true);
	});

	it("未知 kind 被拒", () => {
		expect(checkTurn({ text: "", refs: [{ kind: "thread", id: "t1" }] })).toBe(false);
	});

	it("缺必填字段被拒", () => {
		const { body: _dropped, ...withoutBody } = REFS[3] as Extract<ContextRef, { kind: "browser-comment" }>;
		expect(checkTurn({ text: "", refs: [withoutBody] })).toBe(false);
	});

	it("字段类型不对被拒", () => {
		expect(checkTurn({ text: "", refs: [{ kind: "file", path: 7 }] })).toBe(false);
		expect(checkTurn({ text: "", refs: [{ ...REFS[3], region: ["1", "2", "3", "4"] }] })).toBe(false);
		expect(checkTurn({ text: "", refs: [{ ...REFS[5], body: 7 }] })).toBe(false);
	});

	it("region 非 4 元组或关键标识为空串被拒", () => {
		expect(checkTurn({ text: "", refs: [{ ...REFS[3], region: [] }] })).toBe(false);
		expect(checkTurn({ text: "", refs: [{ ...REFS[3], region: [1, 2, 3] }] })).toBe(false);
		expect(checkTurn({ text: "", refs: [{ ...REFS[3], region: [1, 2, 3, 4, 5] }] })).toBe(false);
		expect(checkTurn({ text: "", refs: [{ kind: "file", path: "" }] })).toBe(false);
		expect(checkTurn({ text: "", refs: [{ kind: "file-comment", path: "", body: "x" }] })).toBe(false);
		expect(checkTurn({ text: "", refs: [{ ...REFS[3], imageId: "" }] })).toBe(false);
		expect(checkTurn({ text: "", refs: [{ ...REFS[4], id: "" }] })).toBe(false);
		expect(
			checkTurn({
				text: "",
				images: [{ type: "image", data: "AAAA", mimeType: "image/png", id: "" }],
			}),
		).toBe(false);
	});

	it("条数超过上限被拒", () => {
		const many = Array.from({ length: 65 }, (_, index) => ({
			kind: "file" as const,
			path: `src/f${index}.ts`,
		}));
		expect(checkTurn({ text: "", refs: many })).toBe(false);
		expect(checkTurn({ text: "", refs: many.slice(0, 64) })).toBe(true);
	});
});
