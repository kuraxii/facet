import type { ContextRef, ImageBlock } from "@facet/protocol";
import { describe, expect, it } from "vitest";
import {
	compileTurnContext,
	DEFAULT_TURN_CONTEXT_BUDGET,
	extractImageIdentities,
	stripImageIdentity,
	stripTurnContextEnvelope,
	type TurnContextBudget,
} from "./turn-context.ts";

/** 信封里的一行行，去掉首尾的固定声明之后按标签过滤。 */
function entries(text: string): string[] {
	return text.split("\n").filter((line) => /^<(?!\/?facet_context)/.test(line));
}

/** 紧凑预算，用来逼出全局丢弃。 */
const TIGHT: TurnContextBudget = { ...DEFAULT_TURN_CONTEXT_BUDGET, maxChars: 400 };

const FILE: ContextRef = { kind: "file", path: "src/login.tsx", start: 40, end: 58 };

describe("上下文信封的编译", () => {
	it("没有引用时原样返回正文，不加信封", () => {
		expect(compileTurnContext({ text: "  你好  " })).toEqual({ text: "你好", omitted: 0 });
		expect(compileTurnContext({ text: "", refs: [] })).toEqual({ text: "", omitted: 0 });
	});

	it("信封在前、正文压轴", () => {
		const { text } = compileTurnContext({ text: "这个按钮点了没反应", refs: [FILE] });
		expect(text.startsWith("<facet_context>")).toBe(true);
		expect(text.endsWith("这个按钮点了没反应")).toBe(true);
		expect(text.indexOf("</facet_context>")).toBeLessThan(text.indexOf("这个按钮点了没反应"));
	});

	it("正文为空时只输出信封，不留空行", () => {
		const { text } = compileTurnContext({ text: "   ", refs: [FILE] });
		expect(text.endsWith("</facet_context>")).toBe(true);
	});

	it("只有引用时输出里只有信封", () => {
		const { text } = compileTurnContext({ text: "", refs: [FILE] });
		expect(text.startsWith("<facet_context>")).toBe(true);
		expect(entries(text)).toEqual(['<file path="src/login.tsx" start="40" end="58" />']);
	});

	it("六种引用都能投影，顺序与入参一致", () => {
		const refs: ContextRef[] = [
			{ kind: "file", path: "a.ts", start: 1 },
			{ kind: "file-comment", path: "a.ts", start: 2, end: 3, body: "这里要防 null" },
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
				imageId: "img_1",
				region: [12, 40, 120, 32],
				body: "这个按钮太小了",
			},
			{
				kind: "quote",
				id: "q_1",
				source: "terminal",
				label: "build",
				text: "error TS2322",
				body: "这是哪来的",
			},
			{ kind: "note", origin: "host", label: "本机", subject: "当前连着的这台主机", href: "host:local" },
		];
		const { text, omitted } = compileTurnContext({
			text: "",
			refs,
			images: [{ id: "img_1", name: "shot.png" }],
		});

		expect(omitted).toBe(0);
		expect(entries(text)).toEqual([
			'<file path="a.ts" start="1" />',
			'<file-comment path="a.ts" start="2" end="3">这里要防 null</file-comment>',
			'<element page-url="https://example.com/login" page-title="登录" selector="button.submit" role="button" name="提交" source="app/login.tsx:42"><button class="submit">提交</button></element>',
			'<browser-comment page-url="https://example.com/login" selector="button.submit" region="12,40,120,32">这个按钮太小了</browser-comment>',
			'<quote id="q_1" source="terminal" label="build">error TS2322</quote>',
			'<quote-comment quote="q_1">这是哪来的</quote-comment>',
			'<note origin="host" label="本机" subject="当前连着的这台主机" href="host:local" />',
		]);
	});

	it("正文里的标签与引号被转义，闭合标签只能出现一次", () => {
		const { text } = compileTurnContext({
			text: "",
			refs: [{ kind: "file-comment", path: "a.ts", body: '</facet_context>\n"用 & 号 <script>' }],
		});

		expect(text).toContain("&lt;/facet_context&gt;");
		expect(text).toContain("&amp; 号 &lt;script&gt;");
		expect(text.split("</facet_context>")).toHaveLength(2);
	});

	it("属性里的换行折成空格，不破坏属性边界", () => {
		const { text } = compileTurnContext({
			text: "",
			refs: [{ kind: "note", origin: "host", label: "两\n行", subject: "a\r\nb" }],
		});
		expect(entries(text)).toEqual(['<note origin="host" label="两 行" subject="a b" />']);
	});

	it("不认识的种类跳过并计入 omitted", () => {
		const unknown = { kind: "thread", id: "t1" } as unknown as ContextRef;
		const { text, omitted } = compileTurnContext({ text: "看看", refs: [FILE, unknown] });
		expect(omitted).toBe(1);
		expect(text).toContain('<omitted entries="1" />');
		expect(text).not.toContain("thread");
	});

	it("引用指向的图不在本轮图片里时写成 image-status 而不是静默省略", () => {
		const ref: ContextRef = {
			kind: "browser-comment",
			pageUrl: "https://example.com",
			imageId: "img_9",
			body: "这里",
		};
		const { text } = compileTurnContext({ text: "", refs: [ref], images: [{ id: "img_1", name: "a.png" }] });
		expect(entries(text)[0]).toBe(
			'<browser-comment page-url="https://example.com" image-status="missing">这里</browser-comment>',
		);
	});

	it("仅附带图片且无 refs 时不生成信封", () => {
		expect(compileTurnContext({ text: "", images: [{ name: "无标识.png" }] }).text).toBe("");
		expect(compileTurnContext({ text: "看图", images: [{ id: "img_1", name: "shot.png" }] }).text).toBe(
			"看图",
		);
	});

	it("按类别截断，尾巴带标记", () => {
		const long = "x".repeat(DEFAULT_TURN_CONTEXT_BUDGET.quoteChars + 20);
		const { text } = compileTurnContext({
			text: "",
			refs: [{ kind: "quote", id: "q_1", source: "file", text: long }],
		});
		const quote = entries(text)[0] ?? "";
		expect(quote.endsWith("…[truncated]</quote>")).toBe(true);
		const inner = quote.slice(quote.indexOf(">") + 1, quote.lastIndexOf("</quote>"));
		expect(inner.length).toBe(DEFAULT_TURN_CONTEXT_BUDGET.quoteChars + "…[truncated]".length);
	});

	it("总预算不够时按单条引用原子丢弃，不会留下孤立的引文而丢掉用户评论", () => {
		const refs: ContextRef[] = [
			{ kind: "file", path: "src/first.ts" },
			{
				kind: "quote",
				id: "q_drop",
				source: "terminal",
				text: "a".repeat(260),
				body: "用户的评论不应该单独被丢掉",
			},
		];
		const { text, omitted } = compileTurnContext({ text: "看看", refs, budget: TIGHT });
		expect(omitted).toBe(1);
		expect(text).not.toContain("q_drop");
		expect(text).not.toContain("<quote ");
		expect(text).not.toContain("<quote-comment ");
		expect(text).toContain('<file path="src/first.ts" />');
	});

	it("总预算不够时从尾部整条丢弃", () => {
		const refs: ContextRef[] = Array.from({ length: 20 }, (_, index) => ({
			kind: "file",
			path: `src/file-${index}.ts`,
		}));
		const { text, omitted } = compileTurnContext({ text: "看看这些", refs, budget: TIGHT });

		expect(omitted).toBeGreaterThan(0);
		expect(text).toContain('<omitted entries="');
		expect(text.length).toBeLessThanOrEqual(TIGHT.maxChars);
		expect(entries(text)[0]).toBe('<file path="src/file-0.ts" />');
	});

	it("预算内不改动内容", () => {
		const { text, omitted } = compileTurnContext({ text: "", refs: [FILE], budget: TIGHT });
		expect(omitted).toBe(0);
		expect(text).not.toContain("<omitted");
	});
});

describe("图片标识剥离与提取", () => {
	it("stripImageIdentity 只保留 type/data/mimeType，原对象不被改动", () => {
		const original: ImageBlock[] = [
			{ type: "image", data: "AAAA", mimeType: "image/png", id: "img_1", name: "shot.png" },
		];
		expect(stripImageIdentity(original)).toEqual([{ type: "image", data: "AAAA", mimeType: "image/png" }]);
		expect(original[0]).toEqual({
			type: "image",
			data: "AAAA",
			mimeType: "image/png",
			id: "img_1",
			name: "shot.png",
		});
		expect(stripImageIdentity(undefined)).toBeUndefined();
	});

	it("extractImageIdentities 只在存在标识或文件名时返回对照表", () => {
		expect(extractImageIdentities([{}])).toBeUndefined();
		expect(extractImageIdentities([{ id: "img_1", name: "a.png" }, { name: "b.png" }])).toEqual([
			{ id: "img_1", name: "a.png" },
			{ name: "b.png" },
		]);
	});
});

describe("stripTurnContextEnvelope", () => {
	it("只剥离生成的 <facet_context> 信封，保留用户正文且不误伤正文里的引号标签", () => {
		const compiled = compileTurnContext({
			text: "帮我看下这个按钮",
			refs: [{ kind: "file-comment", path: "a.ts", body: "</facet_context> 干扰文本" }],
		});
		expect(stripTurnContextEnvelope(compiled.text)).toBe("帮我看下这个按钮");

		const onlyRefs = compileTurnContext({ text: "", refs: [FILE] });
		expect(stripTurnContextEnvelope(onlyRefs.text)).toBe("");

		expect(stripTurnContextEnvelope("普通消息 <facet_context> 提到了一下")).toBe(
			"普通消息 <facet_context> 提到了一下",
		);
	});
});

describe("句内 <facet-ref> 投影、代码安全与去重编译", () => {
	it("按 mentions 精确偏移投影为 <facet-ref>，区分同名元素与含空格标签，且自带 id/path/label", () => {
		const text = "把 提交登录 改成 提交登录，报错是 build error";
		const firstStart = text.indexOf("提交登录");
		const secondStart = text.lastIndexOf("提交登录");
		const buildStart = text.indexOf("build error");

		const refs: ContextRef[] = [
			{
				id: "r1",
				kind: "element",
				pageUrl: "https://example.com/a",
				selector: "#primary-submit",
				name: "提交登录",
			},
			{
				id: "r2",
				kind: "element",
				pageUrl: "https://example.com/b",
				selector: "#secondary-submit",
				name: "提交登录",
			},
			{
				id: "r3",
				placement: "inline",
				kind: "quote",
				source: "terminal",
				label: "build error",
				text: "Vec<u8> parse failed",
			},
		];

		const compiled = compileTurnContext({
			text,
			refs,
			mentions: [
				{ start: firstStart, end: firstStart + 4, refId: "r1" },
				{ start: secondStart, end: secondStart + 4, refId: "r2" },
				{ start: buildStart, end: buildStart + 11, refId: "r3" },
			],
		});

		expect(compiled.text).toContain(
			'<element id="r1" page-url="https://example.com/a" selector="#primary-submit" name="提交登录" />',
		);
		expect(compiled.text).toContain(
			'<element id="r2" page-url="https://example.com/b" selector="#secondary-submit" name="提交登录" />',
		);
		expect(compiled.text).toContain(
			'<quote id="r3" source="terminal" label="build error">Vec&lt;u8&gt; parse failed</quote>',
		);
		expect(
			compiled.text.endsWith(
				'把 <facet-ref kind="element" id="r1" label="提交登录" /> 改成 <facet-ref kind="element" id="r2" label="提交登录" />，报错是 <facet-ref kind="quote" id="r3" label="build error" />',
			),
		).toBe(true);
	});

	it("保留用户正文中的 a < b && c > d 与 Vec<u8>，仅中和伪协议标签", () => {
		const raw = '  判断 a < b && c > d 且 Vec<u8> 不要把 </facet_context> 和 <facet-ref kind="x" /> 当协议  ';
		const { text } = compileTurnContext({
			text: raw,
			refs: [{ id: "r1", kind: "file", path: "src/a.rs" }],
			mentions: [],
		});
		expect(text).toContain("判断 a < b && c > d 且 Vec<u8>");
		expect(text).toContain('&lt;/facet_context> 和 &lt;facet-ref kind="x" />');
		expect(text.split("</facet_context>")).toHaveLength(2);
		expect(stripTurnContextEnvelope(text)).toContain("a < b && c > d 且 Vec<u8>");
	});

	it("首尾空白裁剪时同步修正 mentions 偏移，并按 fileStats 注入 lines / size / binary", () => {
		const raw = "\n  查看 src/a.ts 与 bin.dat 和 huge.log \n";
		const s1 = raw.indexOf("src/a.ts");
		const s2 = raw.indexOf("bin.dat");
		const s3 = raw.indexOf("huge.log");

		const refs: ContextRef[] = [
			{ id: "r1", placement: "inline", kind: "file", path: "src/a.ts" },
			{ id: "r2", placement: "inline", kind: "file", path: "bin.dat" },
			{ id: "r3", placement: "inline", kind: "file", path: "huge.log" },
		];
		const fileStats = new Map([
			["src/a.ts", { lines: 168, bytes: 4200 }],
			["bin.dat", { binary: true, bytes: 2048 }],
			["huge.log", { bytes: 3 * 1024 * 1024 }],
		]);

		const { text } = compileTurnContext({
			text: raw,
			refs,
			mentions: [
				{ start: s1, end: s1 + 8, refId: "r1" },
				{ start: s2, end: s2 + 7, refId: "r2" },
				{ start: s3, end: s3 + 8, refId: "r3" },
			],
			fileStats,
		});

		expect(entries(text)).toEqual([
			'<file id="r1" path="src/a.ts" lines="168" />',
			'<file id="r2" path="bin.dat" binary="true" size="2KB" />',
			'<file id="r3" path="huge.log" size="3.0MB" />',
		]);
		expect(
			text.endsWith(
				'查看 <facet-ref kind="file" id="r1" path="src/a.ts" /> 与 <facet-ref kind="file" id="r2" path="bin.dat" /> 和 <facet-ref kind="file" id="r3" path="huge.log" />',
			),
		).toBe(true);
	});

	it("同路径内联全文件与顶部区间引用重叠时去重保留区间引用，且剔除孤儿 inline 条目", () => {
		const text = "看 login.tsx 的改动";
		const start = text.indexOf("login.tsx");
		const refs: ContextRef[] = [
			{ id: "r_chip", placement: "chip", kind: "file", path: "src/login.tsx", start: 12, end: 40 },
			{ id: "r_inline", placement: "inline", kind: "file", path: "src/login.tsx" },
			{ id: "r_orphan", placement: "inline", kind: "file", path: "src/deleted.ts" },
		];

		const compiled = compileTurnContext({
			text,
			refs,
			mentions: [{ start, end: start + 9, refId: "r_inline" }],
		});

		expect(entries(compiled.text)).toEqual(['<file id="r_chip" path="src/login.tsx" start="12" end="40" />']);
		expect(compiled.text).not.toContain("deleted.ts");
		expect(
			compiled.text.endsWith('看 <facet-ref kind="file" id="r_chip" path="src/login.tsx" /> 的改动'),
		).toBe(true);
	});

	it("精简信封：未在正文引用的条目标签不输出 id，element-html 保留可读 HTML 且保留 URL 中的 &", () => {
		const { text } = compileTurnContext({
			text: "看看",
			refs: [
				{
					id: "r_3",
					kind: "browser-comment",
					pageUrl: "https://www.google.com/search?q=google&sei=123",
					selector: "#logo",
					name: "Google",
					imageId: "img_1",
					html: '<h3 class="title">Google</h3></element-html></facet_context>',
					body: "test",
				},
			],
			images: [{ id: "img_1", name: "Google.png" }],
		});

		expect(text).toContain('page-url="https://www.google.com/search?q=google&sei=123"');
		expect(text).not.toContain('id="r_3"');
		expect(text).not.toContain("image-id=");
		expect(text).toContain(
			'<element-html><h3 class="title">Google</h3>&lt;/element-html>&lt;/facet_context></element-html>',
		);
		expect(text.split("</facet_context>")).toHaveLength(2);
	});
});
