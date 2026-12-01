import { describe, expect, it } from "vitest";
import {
	type ContextRef,
	pruneOrphanInlineRefs,
	removeChipRefPreservingInlines,
	trimTextWithMentions,
} from "./context.ts";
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

	it("携带合法 id、placement 与 mentions 偏移表通过", () => {
		expect(
			checkTurn({
				text: "按 提交登录 和 build error 修复",
				refs: [
					{
						id: "r1",
						placement: "chip",
						kind: "element",
						pageUrl: "https://example.com",
						selector: "#submit",
						name: "提交登录",
					},
					{
						id: "r2",
						placement: "inline",
						kind: "quote",
						source: "terminal",
						label: "build error",
						text: "err",
					},
				],
				mentions: [
					{ start: 2, end: 6, refId: "r1" },
					{ start: 9, end: 20, refId: "r2" },
				],
			}),
		).toBe(true);
	});

	it("非法 ref.id、placement 或越界/重叠/空 refId 的 mentions 被拒", () => {
		expect(checkTurn({ text: "hello", refs: [{ id: "", kind: "file", path: "a.ts" }] })).toBe(false);
		expect(
			checkTurn({ text: "hello", refs: [{ id: "r1", placement: "footer", kind: "file", path: "a.ts" }] }),
		).toBe(false);
		expect(checkTurn({ text: "hello", mentions: [{ start: -1, end: 2, refId: "r1" }] })).toBe(false);
		expect(checkTurn({ text: "hello", mentions: [{ start: 2, end: 2, refId: "r1" }] })).toBe(false);
		expect(checkTurn({ text: "hello", mentions: [{ start: 0, end: 6, refId: "r1" }] })).toBe(false);
		expect(checkTurn({ text: "hello", mentions: [{ start: 0, end: 2, refId: "" }] })).toBe(false);
		expect(
			checkTurn({
				text: "hello world",
				mentions: [
					{ start: 0, end: 4, refId: "r1" },
					{ start: 3, end: 6, refId: "r2" },
				],
			}),
		).toBe(false);
	});
});

describe("mentions 与 refs 辅助清理函数", () => {
	it("trimTextWithMentions 在去掉首尾空白时同步修正偏移", () => {
		const raw = "  \n对比 login.tsx 与 提交登录 \n ";
		const start1 = raw.indexOf("login.tsx");
		const start2 = raw.indexOf("提交登录");
		const result = trimTextWithMentions(raw, [
			{ start: start2, end: start2 + 4, refId: "r2" },
			{ start: start1, end: start1 + 9, refId: "r1" },
		]);
		expect(result.text).toBe("对比 login.tsx 与 提交登录");
		expect(result.mentions.map((m) => result.text.slice(m.start, m.end))).toEqual(["login.tsx", "提交登录"]);
	});

	it("pruneOrphanInlineRefs 清理未被引用的 inline 条目并保留 chip", () => {
		const refs: ContextRef[] = [
			{ id: "r1", placement: "chip", kind: "file", path: "a.ts" },
			{ id: "r2", placement: "inline", kind: "file", path: "b.ts" },
			{ id: "r3", placement: "inline", kind: "file", path: "c.ts" },
			{ kind: "note", origin: "host", label: "x", subject: "s" },
		];
		const pruned = pruneOrphanInlineRefs(refs, [{ start: 0, end: 4, refId: "r2" }]);
		expect(pruned.map((item) => item.id ?? item.kind)).toEqual(["r1", "r2", "note"]);
	});

	it("removeChipRefPreservingInlines 删芯片时若正文仍引用则转为 inline，否则删除", () => {
		const refs: ContextRef[] = [
			{ id: "r1", placement: "chip", kind: "file", path: "a.ts" },
			{ id: "r2", placement: "inline", kind: "file", path: "b.ts" },
			{ id: "r3", kind: "file", path: "c.ts" },
		];
		const afterRemoveQuoted = removeChipRefPreservingInlines(refs, 0, [{ start: 0, end: 4, refId: "r1" }]);
		expect(afterRemoveQuoted).toHaveLength(3);
		expect(afterRemoveQuoted[0]?.placement).toBe("inline");

		const afterRemoveUnreferenced = removeChipRefPreservingInlines(refs, 1, [
			{ start: 0, end: 4, refId: "r1" },
		]);
		expect(afterRemoveUnreferenced.map((item) => item.id)).toEqual(["r1", "r2"]);
	});
});
