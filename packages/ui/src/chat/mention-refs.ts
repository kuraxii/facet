/**
 * 输入区与用户消息气泡共用的结构化引用候选、显示元数据及偏移分段投影。
 *
 * 与 `@` 正则扫描彻底解耦：
 * 1. 输入正文中所有内联胶囊都以 `TextMention`（`[start, end) + refId`）绑定到 `ContextRef`；
 * 2. 编辑器装饰与发送后的用户气泡（`.bub`）按 `mentions` 偏移与 `refs` 做 O(1) 严格切片映射；
 * 3. 正文底层字符串保存可读纯文本（文件存路径，元素/引用存短名），复制退化干净可读。
 */
import type { ContextRef, TextMention } from "@facet/protocol";
import { resolveComposerFilePath } from "../common/file-drag.ts";
import { formatContextRef } from "./context-ref-label.ts";
import { fileBasename, fileDirname, MAX_MENTION_OPTIONS } from "./rich-editor/composer-triggers.ts";

let refSequence = 0;

/** 生成在单次会话输入生命周期内唯一的短引用 id。 */
export function createRefId(existingIds?: ReadonlySet<string>): string {
	do {
		refSequence += 1;
	} while (existingIds?.has(`r_${refSequence}`));
	return `r_${refSequence}`;
}

/** 若 `ContextRef` 尚未携带 `id`，返回一个补齐唯一 `id` 的副本。 */
export function ensureContextRefId(
	ref: ContextRef,
	existingIds?: ReadonlySet<string>,
): ContextRef & { id: string } {
	if (ref.id !== undefined && ref.id.length > 0) {
		return ref as ContextRef & { id: string };
	}
	return { ...ref, id: createRefId(existingIds) };
}

/** 检查两组引用条目的轻量引用相等性，避免无意义重算与视图同步抖动。 */
export function sameTextMentions(a: readonly TextMention[], b: readonly TextMention[]): boolean {
	if (a === b) {
		return true;
	}
	if (a.length !== b.length) {
		return false;
	}
	for (let i = 0; i < a.length; i += 1) {
		const left = a[i];
		const right = b[i];
		if (
			left === undefined ||
			right === undefined ||
			left.start !== right.start ||
			left.end !== right.end ||
			left.refId !== right.refId
		) {
			return false;
		}
	}
	return true;
}

/** `@` 候选项或已绑定胶囊的展示元数据。 */
export interface MentionDisplayMeta {
	/** 对应的 `ContextRef.id`（未挂载的工作区文件选入时按需创建） */
	readonly refId?: string;
	/** 写入底文本的可读字符串（不含强制 `@` 前缀） */
	readonly insertText: string;
	/** 胶囊内展示的短标签（不含前导 `@`） */
	readonly label: string;
	/** 悬浮提示完整内容 */
	readonly title: string;
	/** 来源类别，决定候选项图标 */
	readonly source: "workspace" | "directory" | ContextRef["kind"];
	/** 若对应可点击打开的工作区文件，则给出其路径 */
	readonly openablePath?: string;
}

/** 补全下拉里的单个候选项。 */
export interface MentionCandidate extends MentionDisplayMeta {
	/** 列表稳定 React key */
	readonly key: string;
	/** 列表右侧辅助描述（目录路径、元素页面标题或评论） */
	readonly detail: string;
	/** 关联的结构化引用对象（未挂载工作区文件时为空） */
	readonly ref?: ContextRef;
	/** 为真表示目录导航项：选中后展开下一层路径而不闭合为文件胶囊 */
	readonly isDirectory?: boolean;
}

/** 用户消息气泡内的一段文本切片。 */
export type UserBubbleSegment =
	| { readonly kind: "text"; readonly text: string }
	| {
			readonly kind: "mention";
			readonly refId: string;
			readonly label: string;
			readonly title: string;
			readonly source: ContextRef["kind"];
			readonly openablePath?: string;
	  };

function contextRefDirOrDetail(ref: ContextRef, fallbackDetail: string | undefined): string {
	if (ref.kind === "file" || ref.kind === "file-comment") {
		return fileDirname(ref.path.replace(/\\/g, "/")) || fallbackDetail || "";
	}
	return fallbackDetail ?? "";
}

/** 计算一条结构化引用写入底文本时使用的可读纯文本（不含 `@` 前缀）。 */
export function readableTextForRef(ref: ContextRef): string {
	switch (ref.kind) {
		case "file":
		case "file-comment":
			return ref.path;
		case "quote":
			return ref.label ?? ref.ref ?? ref.source;
		case "note":
			return ref.label;
	}
}

/** 按单条 `ContextRef` 生成编辑器胶囊与消息气泡共用的展示元数据。 */
export function displayMetaForRef(
	ref: ContextRef,
	workspaceFiles?: ReadonlySet<string>,
	cwd?: string,
): MentionDisplayMeta {
	const formatted = formatContextRef(ref, cwd);
	const insertText = readableTextForRef(ref);
	const resolvedPath =
		ref.kind === "file" || ref.kind === "file-comment" ? resolveComposerFilePath(ref.path, cwd) : undefined;
	const openablePath =
		resolvedPath !== undefined && workspaceFiles?.has(resolvedPath) ? resolvedPath : undefined;
	return {
		...(ref.id === undefined ? {} : { refId: ref.id }),
		insertText,
		label: formatted.label,
		title: formatted.title,
		source: ref.kind,
		...(openablePath === undefined ? {} : { openablePath }),
	};
}

/** 构建 `refId -> ContextRef` 索引表。 */
export function indexRefsById(refs: readonly ContextRef[]): ReadonlyMap<string, ContextRef> {
	const map = new Map<string, ContextRef>();
	for (const ref of refs) {
		if (ref.id !== undefined && ref.id.length > 0) {
			map.set(ref.id, ref);
		}
	}
	return map;
}

/**
 * 合并当前已挂载的 `refs` 与工作区 `mentionFiles` 为有序 `@` 候选项列表。
 *
 * 用户已在输入区挂载的引用排在前面；同一文件路径若已存在于显式引用的 `chip` 中，工作区列表
 * 不重复出现。
 */
export function buildMentionCandidates(
	refs: readonly ContextRef[],
	mentionFiles: readonly string[],
): MentionCandidate[] {
	const workspaceSet = new Set(mentionFiles);
	const seenFilePaths = new Set<string>();
	const candidates: MentionCandidate[] = [];

	for (let index = 0; index < refs.length; index += 1) {
		const ref = refs[index];
		if (ref === undefined) {
			continue;
		}
		const meta = displayMetaForRef(ref, workspaceSet);
		const formatted = formatContextRef(ref);
		if (ref.kind === "file" || ref.kind === "file-comment") {
			if (ref.placement === "chip" || ref.placement === undefined) {
				seenFilePaths.add(ref.path);
			} else if (seenFilePaths.has(ref.path)) {
				continue;
			} else {
				seenFilePaths.add(ref.path);
			}
		}
		candidates.push({
			...meta,
			key: ref.id !== undefined && ref.id.length > 0 ? `ref:${ref.id}` : `ref-idx:${index}`,
			detail: contextRefDirOrDetail(ref, formatted.detail),
			ref,
		});
	}

	for (const filePath of mentionFiles) {
		if (seenFilePaths.has(filePath)) {
			continue;
		}
		seenFilePaths.add(filePath);
		candidates.push({
			key: `workspace:${filePath}`,
			insertText: filePath,
			label: fileBasename(filePath),
			detail: fileDirname(filePath),
			title: filePath,
			source: "workspace",
			openablePath: filePath,
		});
	}

	return candidates;
}

/** 按查询串过滤与排序候选项：标签前缀命中优先，其次标签包含，最后详情/插入文本包含。 */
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
			item.insertText.toLowerCase().includes(needle) ||
			item.detail.toLowerCase().includes(needle) ||
			item.title.toLowerCase().includes(needle)
		) {
			detailHit.push(item);
		}
	}
	return [...prefix, ...labelHit, ...detailHit].slice(0, MAX_MENTION_OPTIONS);
}

/**
 * 严格按 `mentions` 偏移表与 `refs` 将已发用户消息正文切成文本段与胶囊段。
 *
 * 不做正则扫描或字符串反查；旧消息（`mentions` 为空）与失效/孤立条目一律原样保留纯文本。
 */
export function splitUserBubbleSegments(
	text: string,
	mentions: readonly TextMention[],
	refs: readonly ContextRef[],
	workspaceFiles?: ReadonlySet<string>,
	cwd?: string,
): UserBubbleSegment[] {
	if (text.length === 0) {
		return [];
	}
	if (mentions.length === 0 || refs.length === 0) {
		return [{ kind: "text", text }];
	}
	const refById = indexRefsById(refs);
	if (refById.size === 0) {
		return [{ kind: "text", text }];
	}

	const sorted = [...mentions].sort((a, b) => a.start - b.start || a.end - b.end);
	const segments: UserBubbleSegment[] = [];
	let cursor = 0;

	for (const mention of sorted) {
		if (mention.start < cursor || mention.end > text.length || mention.start >= mention.end) {
			continue;
		}
		const ref = refById.get(mention.refId);
		if (ref === undefined) {
			continue;
		}
		if (mention.start > cursor) {
			segments.push({ kind: "text", text: text.slice(cursor, mention.start) });
		}
		const meta = displayMetaForRef(ref, workspaceFiles, cwd);
		segments.push({
			kind: "mention",
			refId: mention.refId,
			label: meta.label,
			title: meta.title,
			source: ref.kind,
			...(meta.openablePath === undefined ? {} : { openablePath: meta.openablePath }),
		});
		cursor = mention.end;
	}

	if (cursor < text.length) {
		segments.push({ kind: "text", text: text.slice(cursor) });
	}
	return segments;
}
