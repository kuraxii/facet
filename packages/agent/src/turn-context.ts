/**
 * 把用户指向的东西编译成模型能读的一段文本，并在边界剥离或恢复用户输入侧元数据。
 *
 * 纯函数：不读文件、不碰进程、不依赖 React 与 DOM，因此可以直接单测。投影结果不进协议、也不
 * 写进持久化正文——同一批引用在有视觉与无视觉、预算多少、图片送没送到的情况下要投成不同结果，
 * 所以每一次送给模型前都重新编译（设计见 `docs/composer-context.md` §5）。
 *
 * 输出是「一个信封 + 用户正文」：信封在前，正文压轴。四条理由：
 *
 * 1. 指令遵循：单向因果注意力下，生成第一个 token 前紧贴的是"要做什么"，而不是几百行报错与
 *    HTML。长上下文里，把材料放前面、问题放最后的遵循率明显更高（近因效应）。
 * 2. 指代消解：正文写"按上面的 review 和 img_1 改"时，读到那句话的瞬间，对应的条目已经
 *    编码进 KV cache；正文在前则全是悬空的后向指代。
 * 3. 注入面：信封里装的是页面 HTML、终端输出这类不可信数据，让它远离生成边界，受信任的
 *    用户正文收尾。
 * 4. 截断与顺序无关：预算在拼接之前按条目组裁，用户正文永远保留，因此不需要靠物理位置去
 *    保它。
 */
import {
	type ContextRef,
	type ImageBlock,
	pruneOrphanInlineRefs,
	type TextMention,
	trimTextWithMentions,
} from "@facet/protocol";
import type { FileLineMeta } from "./file-stat.ts";

/** 一整段信封的字符预算。 */
export interface TurnContextBudget {
	/** 信封正文（含所有条目与首尾声明）的总字符上限，超出的条目组从尾部丢弃 */
	maxChars: number;
	/** 单个元素外层 HTML 的字符上限 */
	elementHtmlChars: number;
	/** 单条引文原文的字符上限 */
	quoteChars: number;
	/** 单条用户评论的字符上限 */
	commentChars: number;
}

/** 缺省预算。按字符而不是 token 计：这里只需要一个粗粒度上限，精确预算归模型侧。 */
export const DEFAULT_TURN_CONTEXT_BUDGET: TurnContextBudget = {
	maxChars: 8000,
	elementHtmlChars: 1200,
	quoteChars: 1500,
	commentChars: 1500,
};

/**
 * 图片块里参与投影与回退还原的身份字段。
 *
 * 字节不进投影：模型拿到的图片在 `images` 数组里，这里只用标识与文件名建一张「哪块图叫什么」
 * 的对照表。
 */
export type ImageIdentity = Pick<ImageBlock, "id" | "name">;

/** 一次编译的输入。 */
export interface CompileTurnInput {
	/** 用户写的正文，可以为空（只带引用时就是这样） */
	text: string;
	/** 用户指向的东西 */
	refs?: readonly ContextRef[] | undefined;
	/** 正文中与 `refs` 通过 `refId` 绑定的 UTF-16 偏移区间 */
	mentions?: readonly TextMention[] | undefined;
	/** 这一轮会随消息发出的图片，顺序与 `images` 数组一致 */
	images?: readonly ImageIdentity[] | undefined;
	/** 文件路径到行数/体积探测结果的映射（由外部边界按需异步采集） */
	fileStats?: ReadonlyMap<string, FileLineMeta> | undefined;
	/** 缺省用 {@link DEFAULT_TURN_CONTEXT_BUDGET} */
	budget?: TurnContextBudget | undefined;
}

/** 编译结果。 */
export interface CompiledTurn {
	/** 信封 + 正文（或仅正文 / 仅信封），直接作为送往模型的 text */
	text: string;
	/** 没能投影出去的引用数（不含图片）：不认识的种类与被预算整组丢弃的都算 */
	omitted: number;
}

/** 截断标记。用方括号而不是省略号，模型能明确看出是这里断了。 */
const TRUNCATED = "…[truncated]";

/** 外壳固定行的字符长度，用于在预算判定时精确扣除包装开销。 */
const ENVELOPE_WRAPPER_CHARS = ["<facet_context>", "</facet_context>"].join("\n").length;

/** 整理属性值：折叠换行、转义引号与尖括号，保留 URL 中的 `&` 以便模型直接阅读。 */
function escapeAttribute(value: string): string {
	return value
		.replace(/"/g, "&quot;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/[\r\n\t]+/g, " ");
}

/** 转义文本节点（信封内非 HTML 文本）。 */
function escapeText(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** 保留 HTML 片段可读性，仅中和可能提前闭合外层容器或信封的结束标签。 */
function neutralizeClosingTags(tagName: string, value: string): string {
	return value.replace(new RegExp(`<(\\/(?:${tagName}|facet_context)\\b)`, "gi"), "&lt;$1");
}

/**
 * 用户正文外部的最小化协议标签中和。
 *
 * 不全量转义 `&` / `<` / `>`，完整保留 `a < b && c > d`、`Vec<u8>` 等代码表达式；仅把
 * 可能与协议保留标签冲突的字面 `<facet_context`、`</facet_context` 与 `<facet-ref` 的前导 `<` 中和。
 */
function escapeUserBodyProtocolTags(value: string): string {
	return value.replace(/<(\/?facet_context\b|facet-ref\b)/gi, "&lt;$1");
}

function formatByteSize(bytes: number): string {
	if (bytes < 1024) {
		return `${bytes}B`;
	}
	if (bytes < 1024 * 1024) {
		return `${Math.round(bytes / 1024)}KB`;
	}
	return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

function fileStatAttributes(
	filePath: string,
	fileStats: ReadonlyMap<string, FileLineMeta> | undefined,
): Attributes {
	const stat = fileStats?.get(filePath);
	if (stat === undefined) {
		return {};
	}
	if (stat.binary === true) {
		return {
			binary: "true",
			...(stat.bytes === undefined ? {} : { size: formatByteSize(stat.bytes) }),
		};
	}
	if (stat.lines !== undefined) {
		return { lines: stat.lines };
	}
	if (stat.bytes !== undefined) {
		return { size: formatByteSize(stat.bytes) };
	}
	return {};
}

/** 属性表。值为 `undefined` 或空串时整条属性不出现。 */
type Attributes = Record<string, string | number | undefined>;

function formatAttributes(attributes: Attributes): string {
	const parts: string[] = [];
	for (const [name, value] of Object.entries(attributes)) {
		if (value === undefined || value === "") continue;
		parts.push(` ${name}="${escapeAttribute(String(value))}"`);
	}
	return parts.join("");
}

/** 自闭合条目。 */
function selfClosing(name: string, attributes: Attributes): string {
	return `<${name}${formatAttributes(attributes)} />`;
}

/** 带文本的条目。 */
function withContent(name: string, attributes: Attributes, content: string): string {
	return `<${name}${formatAttributes(attributes)}>${escapeText(content)}</${name}>`;
}

/** 带原始 HTML 片段的条目：不做全量 `&lt;` 转义，仅中和闭合标签。 */
function withHtmlContent(name: string, attributes: Attributes, html: string): string {
	return `<${name}${formatAttributes(attributes)}>${neutralizeClosingTags(name, html)}</${name}>`;
}

/** 按字符上限截断，截断过的尾巴带标记。 */
function truncate(value: string, maxChars: number): string {
	const trimmed = value.trim();
	if (trimmed.length <= maxChars) return trimmed;
	return `${trimmed.slice(0, maxChars)}${TRUNCATED}`;
}

/** 标注框转属性值：`x,y,width,height`，非 4 元组忽略。 */
function formatRegion(region: readonly number[]): string | undefined {
	if (region.length !== 4) {
		return undefined;
	}
	return region.join(",");
}

interface ResolvedContextEntry {
	readonly ref: ContextRef;
	readonly anchorId: string | undefined;
}

function isPlainInlineFileRef(ref: ContextRef): ref is Extract<ContextRef, { kind: "file" }> {
	return (
		ref.kind === "file" &&
		ref.placement === "inline" &&
		ref.start === undefined &&
		ref.end === undefined &&
		ref.symbol === undefined
	);
}

function fileRefSpecificityScore(ref: ContextRef): number {
	if (ref.kind === "file-comment") {
		return 30;
	}
	if (ref.kind === "file") {
		let score = ref.placement !== "inline" ? 10 : 0;
		if (ref.start !== undefined || ref.end !== undefined || ref.symbol !== undefined) {
			score += 20;
		}
		return score;
	}
	return -1;
}

function nextSyntheticId(seen: Set<string>): string {
	let seq = 1;
	while (seen.has(`r${seq}`)) {
		seq += 1;
	}
	const candidate = `r${seq}`;
	seen.add(candidate);
	return candidate;
}

/**
 * 合并同路径重复引用（内联全文件与显式区间引用重叠时保留区间引用）并生成去重后的锚点 `id` 映射。
 */
function resolveContextEntries(
	refs: readonly ContextRef[],
	mentions: readonly TextMention[],
): {
	readonly entries: ResolvedContextEntry[];
	readonly byId: ReadonlyMap<string, ResolvedContextEntry>;
	readonly aliasIdMap: ReadonlyMap<string, string>;
	readonly referencedTargets: ReadonlySet<string>;
} {
	// 选出每个文件路径最具代表性的条目（区间/注释/芯片 > 仅内联全文件）
	const bestFileIndexByPath = new Map<string, number>();
	for (let i = 0; i < refs.length; i += 1) {
		const ref = refs[i];
		if (ref === undefined || (ref.kind !== "file" && ref.kind !== "file-comment")) {
			continue;
		}
		const prevIdx = bestFileIndexByPath.get(ref.path);
		if (prevIdx === undefined) {
			bestFileIndexByPath.set(ref.path, i);
			continue;
		}
		const prevRef = refs[prevIdx];
		if (prevRef !== undefined && fileRefSpecificityScore(ref) > fileRefSpecificityScore(prevRef)) {
			bestFileIndexByPath.set(ref.path, i);
		}
	}

	const referencedIds = new Set(mentions.map((item) => item.refId));
	const usedIds = new Set<string>();
	const resolvedByIndex = new Map<number, ResolvedContextEntry>();
	const droppedToBestIndex = new Map<number, number>();
	const entries: ResolvedContextEntry[] = [];

	// 先占位所有保留项的既有 id
	for (let i = 0; i < refs.length; i += 1) {
		const ref = refs[i];
		if (ref === undefined) {
			continue;
		}
		if (isPlainInlineFileRef(ref)) {
			const bestIdx = bestFileIndexByPath.get(ref.path);
			if (bestIdx !== undefined && bestIdx !== i) {
				droppedToBestIndex.set(i, bestIdx);
				continue;
			}
		}
		if (ref.id !== undefined && ref.id.length > 0 && !usedIds.has(ref.id)) {
			usedIds.add(ref.id);
		}
	}

	// 检查哪些代表项被已合并项引用到、需要确保分配稳定 id
	const bestNeedsId = new Set<number>();
	for (const [droppedIdx, bestIdx] of droppedToBestIndex) {
		const dropped = refs[droppedIdx];
		if (dropped?.id !== undefined && referencedIds.has(dropped.id)) {
			bestNeedsId.add(bestIdx);
		}
	}

	const localUsed = new Set<string>();
	for (let i = 0; i < refs.length; i += 1) {
		const ref = refs[i];
		if (ref === undefined || droppedToBestIndex.has(i)) {
			continue;
		}
		let anchorId: string | undefined;
		if (ref.id !== undefined && ref.id.length > 0 && !localUsed.has(ref.id)) {
			anchorId = ref.id;
			localUsed.add(anchorId);
		} else if (bestNeedsId.has(i)) {
			anchorId = nextSyntheticId(usedIds);
			localUsed.add(anchorId);
		}
		const entry: ResolvedContextEntry = { ref, anchorId };
		resolvedByIndex.set(i, entry);
		entries.push(entry);
	}

	const byId = new Map<string, ResolvedContextEntry>();
	for (const entry of entries) {
		if (entry.anchorId !== undefined) {
			byId.set(entry.anchorId, entry);
		}
	}

	const aliasIdMap = new Map<string, string>();
	for (const [droppedIdx, bestIdx] of droppedToBestIndex) {
		const dropped = refs[droppedIdx];
		const bestEntry = resolvedByIndex.get(bestIdx);
		if (dropped?.id !== undefined && bestEntry?.anchorId !== undefined) {
			aliasIdMap.set(dropped.id, bestEntry.anchorId);
		}
	}

	return { entries, byId, aliasIdMap, referencedTargets: collectReferencedTargets(mentions, aliasIdMap) };
}

function collectReferencedTargets(
	mentions: readonly TextMention[],
	aliasIdMap: ReadonlyMap<string, string>,
): ReadonlySet<string> {
	const targets = new Set<string>();
	for (const mention of mentions) {
		targets.add(aliasIdMap.get(mention.refId) ?? mention.refId);
	}
	return targets;
}

function refInlineLabel(ref: ContextRef, fallbackText: string): string {
	switch (ref.kind) {
		case "element":
		case "browser-comment":
			return ref.name ?? ref.selector ?? ref.pageTitle ?? fallbackText;
		case "quote":
			return ref.label ?? fallbackText;
		case "note":
			return ref.label;
		default:
			return fallbackText;
	}
}

function renderInlineFacetRef(entry: ResolvedContextEntry, rawSlice: string): string | undefined {
	const { ref, anchorId } = entry;
	switch (ref.kind) {
		case "file":
		case "file-comment":
			return selfClosing("facet-ref", {
				kind: ref.kind,
				id: anchorId,
				path: ref.path,
			});
		case "element":
		case "browser-comment":
		case "quote":
		case "note":
			return selfClosing("facet-ref", {
				kind: ref.kind,
				id: anchorId,
				label: refInlineLabel(ref, rawSlice),
			});
		default:
			return undefined;
	}
}

function compileUserBody(
	text: string,
	mentions: readonly TextMention[],
	byId: ReadonlyMap<string, ResolvedContextEntry>,
	aliasIdMap: ReadonlyMap<string, string>,
): string {
	if (mentions.length === 0) {
		return escapeUserBodyProtocolTags(text);
	}
	const parts: string[] = [];
	let cursor = 0;
	for (const mention of mentions) {
		if (mention.start < cursor || mention.end > text.length || mention.start >= mention.end) {
			continue;
		}
		if (mention.start > cursor) {
			parts.push(escapeUserBodyProtocolTags(text.slice(cursor, mention.start)));
		}
		const targetId = aliasIdMap.get(mention.refId) ?? mention.refId;
		const resolved = byId.get(targetId);
		const rawSlice = text.slice(mention.start, mention.end);
		const tag = resolved === undefined ? undefined : renderInlineFacetRef(resolved, rawSlice);
		parts.push(tag ?? escapeUserBodyProtocolTags(rawSlice));
		cursor = mention.end;
	}
	if (cursor < text.length) {
		parts.push(escapeUserBodyProtocolTags(text.slice(cursor)));
	}
	return parts.join("");
}

/**
 * 把一条引用投成信封里的一组原子行（例如 `quote` + `quote-comment`、`browser-comment` + `element-html`）。
 *
 * 返回 `undefined` 表示这一条投不出去（不认识的种类），由调用方计入 `omitted`。
 * 以整条引用为单位分组，避免预算裁剪时留下引文原文却把用户评论单独丢掉。
 */
function renderRef(
	entry: ResolvedContextEntry,
	referencedTargets: ReadonlySet<string>,
	imageIds: ReadonlySet<string>,
	budget: TurnContextBudget,
	fileStats: ReadonlyMap<string, FileLineMeta> | undefined,
): readonly string[] | undefined {
	const { ref, anchorId } = entry;
	// 正文没有用 <facet-ref id="..." /> 引用到的条目，不在信封标签上输出多余 id
	const visibleId = anchorId !== undefined && referencedTargets.has(anchorId) ? anchorId : undefined;
	switch (ref.kind) {
		case "file":
			return [
				selfClosing("file", {
					id: visibleId,
					path: ref.path,
					start: ref.start,
					end: ref.end,
					symbol: ref.symbol,
					...fileStatAttributes(ref.path, fileStats),
				}),
			];
		case "file-comment": {
			const line = withContent(
				"file-comment",
				{
					id: visibleId,
					path: ref.path,
					start: ref.start,
					end: ref.end,
					...fileStatAttributes(ref.path, fileStats),
				},
				truncate(ref.body, budget.commentChars),
			);
			return [line];
		}
		case "element": {
			const attributes: Attributes = {
				id: visibleId,
				"page-url": ref.pageUrl,
				"page-title": ref.pageTitle,
				selector: ref.selector,
				role: ref.role,
				name: ref.name,
				source: ref.source,
			};
			return [
				ref.html === undefined
					? selfClosing("element", attributes)
					: withHtmlContent("element", attributes, truncate(ref.html, budget.elementHtmlChars)),
			];
		}
		case "browser-comment": {
			const imageId = ref.imageId !== undefined && ref.imageId.length > 0 ? ref.imageId : undefined;
			const hasImage = imageId !== undefined && imageIds.has(imageId);
			const attributes: Attributes = {
				id: visibleId,
				"page-url": ref.pageUrl,
				"page-title": ref.pageTitle,
				selector: ref.selector,
				role: ref.role,
				name: ref.name,
				source: ref.source,
				// 截图随本轮图片块发出时不再重复输出无意义的 image-id；仅在预期截图缺失时给出状态提示
				"image-status": imageId !== undefined && !hasImage ? "missing" : undefined,
				region: ref.region === undefined ? undefined : formatRegion(ref.region),
			};
			const lines = [withContent("browser-comment", attributes, truncate(ref.body, budget.commentChars))];
			if (ref.html !== undefined) {
				lines.push(withHtmlContent("element-html", {}, truncate(ref.html, budget.elementHtmlChars)));
			}
			return lines;
		}
		case "quote": {
			const hasComment = ref.body !== undefined && ref.body.trim().length > 0;
			const quoteId = visibleId ?? (hasComment ? (anchorId ?? ref.id) : undefined);
			const lines = [
				withContent(
					"quote",
					{ id: quoteId, source: ref.source, ref: ref.ref, label: ref.label },
					truncate(ref.text, budget.quoteChars),
				),
			];
			if (hasComment && ref.body !== undefined) {
				lines.push(withContent("quote-comment", { quote: quoteId }, truncate(ref.body, budget.commentChars)));
			}
			return lines;
		}
		case "note":
			return [
				ref.body === undefined
					? selfClosing("note", {
							id: visibleId,
							origin: ref.origin,
							label: ref.label,
							subject: ref.subject,
							href: ref.href,
						})
					: withContent(
							"note",
							{ id: visibleId, origin: ref.origin, label: ref.label, subject: ref.subject, href: ref.href },
							truncate(ref.body, budget.commentChars),
						),
			];
	}
	return undefined;
}

/** 计算给定行组与省略条数拼成 `<facet_context>` 信封后的精确总字符数。 */
function measureEnvelopeLength(groups: readonly (readonly string[])[], omitted: number): number {
	const inner = groups.flat();
	if (omitted > 0) {
		inner.push(selfClosing("omitted", { entries: omitted }));
	}
	if (inner.length === 0) {
		return ENVELOPE_WRAPPER_CHARS;
	}
	return ENVELOPE_WRAPPER_CHARS + 1 + inner.join("\n").length;
}

/**
 * 编译一次发送的上下文。
 *
 * 不变量：
 * - 引用顺序即入参顺序；
 * - 每条引用只依赖自己的 `id`/`image-id` 指向别的条目，不靠位置，所以运行期丢一张图不会让
 *   其余引用全部错位；
 * - 预算从尾部开始按整条引用原子丢弃，不在条目中间或派生子行之间切断；
 *   丢的只有信封里的条目，用户正文不在这个预算内，也不会因为预算被截。
 */
export function compileTurnContext(input: CompileTurnInput): CompiledTurn {
	const budget = input.budget ?? DEFAULT_TURN_CONTEXT_BUDGET;
	const trimmed = trimTextWithMentions(input.text, input.mentions);
	const rawRefs = input.refs ?? [];
	const activeRefs = pruneOrphanInlineRefs(rawRefs, trimmed.mentions);
	const { entries, byId, aliasIdMap, referencedTargets } = resolveContextEntries(
		activeRefs,
		trimmed.mentions,
	);
	const images = (input.images ?? []).filter(
		(image): image is ImageIdentity & { id: string } => image.id !== undefined && image.id.length > 0,
	);
	const imageIds = new Set(images.map((image) => image.id));

	const groups: string[][] = [];
	let omitted = 0;
	for (const entry of entries) {
		const rendered = renderRef(entry, referencedTargets, imageIds, budget, input.fileStats);
		if (rendered === undefined) {
			omitted += 1;
			continue;
		}
		groups.push([...rendered]);
	}

	const body = compileUserBody(trimmed.text, trimmed.mentions, byId, aliasIdMap);
	if (groups.length === 0 && omitted === 0) {
		return { text: body, omitted: 0 };
	}

	// 预算不够就从尾部按整组丢弃：派生行（如 quote-comment / element-html）与主条目共进退
	while (groups.length > 0 && measureEnvelopeLength(groups, omitted) > budget.maxChars) {
		groups.pop();
		omitted += 1;
	}

	const lines = groups.flat();
	if (omitted > 0) {
		lines.push(selfClosing("omitted", { entries: omitted }));
	}

	const envelope = ["<facet_context>", ...lines, "</facet_context>"].join("\n");
	return { text: body.length > 0 ? `${envelope}\n\n${body}` : envelope, omitted };
}

/** 剥离用户输入侧的图片标识与文件名，只保留模型和会话文件认得的 `data` 与 `mimeType`。 */
export function stripImageIdentity(images: readonly ImageBlock[]): ImageBlock[];
export function stripImageIdentity(images: undefined): undefined;
export function stripImageIdentity(images: readonly ImageBlock[] | undefined): ImageBlock[] | undefined;
export function stripImageIdentity(images: readonly ImageBlock[] | undefined): ImageBlock[] | undefined {
	if (images === undefined) {
		return undefined;
	}
	return images.map((image) => ({
		type: "image",
		data: image.data,
		mimeType: image.mimeType,
	}));
}

/**
 * 从图片数组中提取位置对齐的标识对照表；全部图片都没有 `id`/`name` 时返回 `undefined`。
 */
export function extractImageIdentities(
	images: readonly ImageIdentity[] | undefined,
): ImageIdentity[] | undefined {
	if (images === undefined || images.length === 0) {
		return undefined;
	}
	const identities: ImageIdentity[] = images.map((image) => ({
		...(image.id !== undefined && image.id.length > 0 ? { id: image.id } : {}),
		...(image.name !== undefined && image.name.length > 0 ? { name: image.name } : {}),
	}));
	const hasAny = identities.some((item) => item.id !== undefined || item.name !== undefined);
	return hasAny ? identities : undefined;
}

/**
 * 若文本以编译生成的 `<facet_context>` 信封开头，则剥掉信封只返回用户正文。
 *
 * 用于外部 ACP 代理 `session/load` 重放时恢复干净的用户文本：信封内部的外部文本都经过 XML
 * 实体转义，第一个 `</facet_context>` 即为信封严格终点。
 */
export function stripTurnContextEnvelope(text: string): string {
	const prefix = "<facet_context>\n";
	if (!text.startsWith(prefix)) {
		return text;
	}
	const closeTag = "\n</facet_context>";
	const closeIndex = text.indexOf(closeTag, prefix.length);
	if (closeIndex < 0) {
		return text;
	}
	const rest = text.slice(closeIndex + closeTag.length);
	if (rest.length === 0) {
		return "";
	}
	if (rest.startsWith("\n\n")) {
		return rest.slice(2);
	}
	return rest.startsWith("\n") ? rest.slice(1) : rest;
}
