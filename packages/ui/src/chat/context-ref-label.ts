/**
 * 结构化上下文引用的界面展示投影。
 *
 * 纯函数，不依赖 React 与 DOM：把六种 `ContextRef` 转成胶囊上要显示的短标签、附带摘要与悬浮提示，
 * 遵守「只描述对象自身（文件名、选择器、摘要文本），不写系统状态字样」的约定。
 */
import type { ContextRef } from "@facet/protocol";

/** 单条引用胶囊的展示字段。 */
export interface ContextRefLabel {
	/** 主标签（例如文件名与行号、元素名、来源名） */
	readonly label: string;
	/** 次要摘要（例如评论内容或引文摘录），没有时为空 */
	readonly detail: string | undefined;
	/** 悬浮完整提示 */
	readonly title: string;
	/** 图标分类键，决定胶囊前放哪种图标 */
	readonly iconKind: ContextRef["kind"];
}

function fileBasename(path: string): string {
	const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
	return cut < 0 ? path : path.slice(cut + 1);
}

function lineSuffix(start?: number, end?: number): string {
	if (start === undefined) {
		return "";
	}
	if (end === undefined || end === start) {
		return `:${start}`;
	}
	return `:${start}-${end}`;
}

function compactText(value: string, maxLength = 42): string {
	const singleLine = value.replace(/\s+/g, " ").trim();
	if (singleLine.length <= maxLength) {
		return singleLine;
	}
	return `${singleLine.slice(0, maxLength - 1)}…`;
}

/** 为一条结构化上下文引用生成胶囊展示文本与完整提示。 */
export function formatContextRef(ref: ContextRef): ContextRefLabel {
	switch (ref.kind) {
		case "file": {
			const name = fileBasename(ref.path) || ref.path;
			const range = lineSuffix(ref.start, ref.end);
			const suffix = range.length > 0 ? range : ref.symbol !== undefined ? `#${ref.symbol}` : "";
			return {
				label: `${name}${suffix}`,
				detail: undefined,
				title: `${ref.path}${suffix}`,
				iconKind: "file",
			};
		}
		case "file-comment": {
			const name = fileBasename(ref.path) || ref.path;
			const range = lineSuffix(ref.start, ref.end);
			const body = compactText(ref.body);
			return {
				label: `${name}${range}`,
				detail: body.length > 0 ? body : undefined,
				title: `${ref.path}${range}\n${ref.body}`,
				iconKind: "file-comment",
			};
		}
		case "element": {
			const primary = ref.name?.trim() || ref.role?.trim() || compactText(ref.selector, 32);
			return {
				label: primary,
				detail: ref.pageTitle?.trim() || undefined,
				title: `${ref.selector}\n${ref.pageUrl}`,
				iconKind: "element",
			};
		}
		case "browser-comment": {
			const primary =
				ref.name?.trim() ||
				ref.role?.trim() ||
				(ref.selector !== undefined ? compactText(ref.selector, 28) : ref.pageTitle?.trim() || ref.pageUrl);
			const body = compactText(ref.body);
			return {
				label: primary,
				detail: body.length > 0 ? body : undefined,
				title: `${ref.selector ?? ref.pageUrl}\n${ref.body}`,
				iconKind: "browser-comment",
			};
		}
		case "quote": {
			const sourceLabel = ref.label?.trim() || ref.ref?.trim() || ref.source;
			const preview = compactText(ref.body?.trim() ? ref.body : ref.text);
			return {
				label: sourceLabel,
				detail: preview.length > 0 ? preview : undefined,
				title: ref.body?.trim() ? `${ref.text}\n\n${ref.body}` : ref.text,
				iconKind: "quote",
			};
		}
		case "note": {
			const subject = compactText(ref.subject);
			return {
				label: ref.label,
				detail: subject.length > 0 ? subject : undefined,
				title: ref.body?.trim() ? `${ref.subject}\n\n${ref.body}` : ref.subject,
				iconKind: "note",
			};
		}
	}
}
