/**
 * 输入区与用户消息气泡共用的 `@` 引用候选、显示投影及句内分段解析。
 *
 * 将「已挂载的结构化引用（`ContextRef[]`）」与「项目文件列表（`mentionFiles`）」合成为统一的 `@`
 * 候选项，保证：
 * 1. 输入正文中输入 `@` 即可引用工作区文件或已挂载在 `ContextRefChips` 里的对象；
 * 2. 编辑器胶囊与发送后的用户消息气泡（`.bub`）遵循完全一致的匹配与短名称展示规则。
 */
import type { ContextRef } from "@facet/protocol";
import { formatContextRef } from "./context-ref-label.ts";
import { fileBasename, fileDirname, MAX_MENTION_OPTIONS } from "./rich-editor/composer-triggers.ts";

/** `@` 候选项或胶囊的展示元数据。 */
export interface MentionDisplayMeta {
	/** 写入正文文本的唯一无空白 token（不含前导 `@`） */
	readonly token: string;
	/** 胶囊内展示的短标签（不含前导 `@`） */
	readonly label: string;
	/** 悬浮提示完整内容 */
	readonly title: string;
	/** 来源类别，决定候选项图标与是否可作为项目文件点击打开 */
	readonly source: "workspace" | ContextRef["kind"];
	/** 若对应工作区文件，则给出可打开的相对路径 */
	readonly openablePath?: string;
}

/** 补全下拉里的单个候选项。 */
export interface MentionCandidate extends MentionDisplayMeta {
	/** 列表右侧辅助描述（目录路径、元素页面标题、评论或来源） */
	readonly detail: string;
	/** 关联的结构化引用对象（工作区文件时为空） */
	readonly ref?: ContextRef;
}

/** 用户消息气泡内的一段文本切片。 */
export type UserBubbleSegment =
	| { readonly kind: "text"; readonly text: string }
	| {
			readonly kind: "mention";
			readonly raw: string;
			readonly token: string;
			readonly label: string;
			readonly title: string;
			readonly source: MentionDisplayMeta["source"];
			readonly openablePath?: string;
	  };

const MENTION_MATCH_PATTERN = /(^|[\s，。；：、,.!?;:([【《「])@([^\s@，。；：、,!?;:)\]】》」]+)/g;

function normalizeRefToken(raw: string, fallback: string): string {
	const cleaned = raw
		.trim()
		.replace(/[\s@]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return cleaned.length > 0 ? cleaned : fallback;
}

function uniqueToken(base: string, seen: Set<string>): string {
	if (!seen.has(base)) {
		seen.add(base);
		return base;
	}
	let index = 2;
	while (seen.has(`${base}-${index}`)) {
		index += 1;
	}
	const candidate = `${base}-${index}`;
	seen.add(candidate);
	return candidate;
}

function contextRefDirOrDetail(ref: ContextRef, fallbackDetail: string | undefined): string {
	if (ref.kind === "file" || ref.kind === "file-comment") {
		return fileDirname(ref.path.replace(/\\/g, "/")) || fallbackDetail || "";
	}
	return fallbackDetail ?? "";
}

/**
 * 合并当前已挂载的 `refs` 与工作区 `mentionFiles` 为有序 `@` 候选项列表。
 *
 * 用户刚刚挂到 `ContextRefChips` 的引用排在前面且默认跳过同路径的工作区重复项；若工作区列表
 * 里有同路径项，保留其 `openablePath` 以支持点击打开文件树。
 */
export function buildMentionCandidates(
	refs: readonly ContextRef[],
	mentionFiles: readonly string[],
): MentionCandidate[] {
	const workspaceSet = new Set(mentionFiles);
	const seenTokens = new Set<string>();
	const candidates: MentionCandidate[] = [];

	for (const ref of refs) {
		const formatted = formatContextRef(ref);
		if ((ref.kind === "file" || ref.kind === "file-comment") && !/\s/.test(ref.path)) {
			if (seenTokens.has(ref.path)) {
				continue;
			}
			seenTokens.add(ref.path);
			candidates.push({
				token: ref.path,
				label: formatted.label,
				detail: contextRefDirOrDetail(ref, formatted.detail),
				title: formatted.title,
				source: ref.kind,
				...(workspaceSet.has(ref.path) ? { openablePath: ref.path } : {}),
				ref,
			});
			continue;
		}
		const baseToken = normalizeRefToken(formatted.label, ref.kind);
		const token = uniqueToken(baseToken, seenTokens);
		candidates.push({
			token,
			label: formatted.label,
			detail: contextRefDirOrDetail(ref, formatted.detail),
			title: formatted.title,
			source: ref.kind,
			ref,
		});
	}

	for (const filePath of mentionFiles) {
		if (seenTokens.has(filePath)) {
			continue;
		}
		seenTokens.add(filePath);
		candidates.push({
			token: filePath,
			label: fileBasename(filePath),
			detail: fileDirname(filePath),
			title: filePath,
			source: "workspace",
			openablePath: filePath,
		});
	}

	return candidates;
}

/** 按查询串过滤与排序候选项：标签前缀命中优先，其次标签包含，最后详情/token 包含。 */
export function rankMentionCandidates(
	candidates: readonly MentionCandidate[],
	query: string,
): MentionCandidate[] {
	const needle = query.trim().toLowerCase();
	const prefix: MentionCandidate[] = [];
	const labelHit: MentionCandidate[] = [];
	const detailHit: MentionCandidate[] = [];
	for (const item of candidates) {
		const lowerLabel = item.label.toLowerCase();
		if (needle.length === 0 || lowerLabel.startsWith(needle)) {
			prefix.push(item);
		} else if (lowerLabel.includes(needle)) {
			labelHit.push(item);
		} else if (
			item.token.toLowerCase().includes(needle) ||
			item.detail.toLowerCase().includes(needle) ||
			item.title.toLowerCase().includes(needle)
		) {
			detailHit.push(item);
		}
	}
	return [...prefix, ...labelHit, ...detailHit].slice(0, MAX_MENTION_OPTIONS);
}

/** 把候选项列表转成 `token -> MentionDisplayMeta` 查询表，供编辑器装饰与消息气泡共用。 */
export function buildMentionMetaMap(
	candidates: readonly MentionDisplayMeta[],
): ReadonlyMap<string, MentionDisplayMeta> {
	const map = new Map<string, MentionDisplayMeta>();
	for (const item of candidates) {
		if (!map.has(item.token)) {
			map.set(item.token, item);
		}
	}
	return map;
}

/**
 * 将已发用户消息的纯文本按行内 `@token` 拆分成文本段与胶囊段。
 *
 * 命中当前 `metaByToken` 的 token（包括 `refs` 与当前工作区文件）按其展示元数据出胶囊；历史消息里
 * 若存在形如 `@dir/file`（含 `/` 且非 `//` 协议头）的裸路径引用，即使原文件已被删或位于工作区外，
 * 也按短文件名出胶囊，同时放过 `@alice` 与 `a@b.com` 等普通文本。
 */
export function splitUserBubbleMentions(
	text: string,
	metaByToken: ReadonlyMap<string, MentionDisplayMeta>,
): UserBubbleSegment[] {
	if (text.length === 0) {
		return [];
	}
	const segments: UserBubbleSegment[] = [];
	let cursor = 0;

	for (const match of text.matchAll(MENTION_MATCH_PATTERN)) {
		const rawToken = match[2] ?? "";
		const token =
			!metaByToken.has(rawToken) && rawToken.endsWith(".") ? rawToken.replace(/\.+$/, "") : rawToken;
		const known = metaByToken.get(token);
		const looksLikePath = token.includes("/") && !token.startsWith("//");
		if (known === undefined && !looksLikePath) {
			continue;
		}
		const leadSpace = match[1]?.length ?? 0;
		const mentionStart = (match.index ?? 0) + leadSpace;
		const mentionEnd = mentionStart + 1 + token.length;
		if (mentionStart > cursor) {
			segments.push({ kind: "text", text: text.slice(cursor, mentionStart) });
		}
		if (known !== undefined) {
			segments.push({
				kind: "mention",
				raw: `@${token}`,
				token,
				label: known.label,
				title: known.title,
				source: known.source,
				...(known.openablePath === undefined ? {} : { openablePath: known.openablePath }),
			});
		} else {
			segments.push({
				kind: "mention",
				raw: `@${token}`,
				token,
				label: fileBasename(token),
				title: token,
				source: "workspace",
			});
		}
		cursor = mentionEnd;
	}

	if (cursor < text.length) {
		segments.push({ kind: "text", text: text.slice(cursor) });
	}
	return segments;
}
