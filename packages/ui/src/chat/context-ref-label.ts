/**
 * 结构化上下文引用的界面展示投影。
 *
 * 纯函数，不依赖 React 与 DOM：把 `ContextRef` 转成胶囊上要显示的短标签、行号后缀与悬浮提示，
 * 遵守「只描述对象自身（文件名、行段、引文文本），不写系统角色或状态字样」的约定；
 * 文件类路径落在当前工作区目录 `cwd` 内时显示相对路径，不在工作区内时保留规范化绝对路径。
 */
import type { ContextRef } from "@facet/protocol";
import { resolveComposerFilePath } from "../common/file-drag.ts";

/** 单条引用胶囊的展示字段。 */
export interface ContextRefLabel {
	/** 完整短标签（文件含后缀、引文为摘录文本、说明为来源名） */
	readonly label: string;
	/** 文件基准名（不含 `#L` 行号/符号后缀），用于文件与评论胶囊主次分色 */
	readonly name?: string;
	/** 行号或符号后缀（如 `#L20-22`、`#symbol`），没有时为空 */
	readonly suffix?: string;
	/** 次要摘要（用于说明引用或显式标注来源名的非消息引文），没有时为空 */
	readonly detail: string | undefined;
	/** 悬浮完整提示（文件为相对项目路径，项目外保留绝对路径） */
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
		return `#L${start}`;
	}
	return `#L${start}-${end}`;
}

function compactText(value: string, maxLength = 42): string {
	const singleLine = value.replace(/\s+/g, " ").trim();
	if (singleLine.length <= maxLength) {
		return singleLine;
	}
	return `${singleLine.slice(0, maxLength - 1)}…`;
}

/** 为一条结构化上下文引用生成胶囊展示文本与完整提示。 */
export function formatContextRef(ref: ContextRef, cwd?: string): ContextRefLabel {
	switch (ref.kind) {
		case "file": {
			const displayPath = resolveComposerFilePath(ref.path, cwd) || ref.path;
			const name = fileBasename(displayPath) || displayPath;
			const range = lineSuffix(ref.start, ref.end);
			const suffix = range.length > 0 ? range : ref.symbol !== undefined ? `#${ref.symbol}` : undefined;
			const label = suffix === undefined ? name : `${name}${suffix}`;
			return {
				label,
				name,
				...(suffix === undefined ? {} : { suffix }),
				detail: undefined,
				title: displayPath,
				iconKind: "file",
			};
		}
		case "file-comment": {
			const displayPath = resolveComposerFilePath(ref.path, cwd) || ref.path;
			const name = fileBasename(displayPath) || displayPath;
			const range = lineSuffix(ref.start, ref.end);
			const suffix = range.length > 0 ? range : undefined;
			const label = suffix === undefined ? name : `${name}${suffix}`;
			return {
				label,
				name,
				...(suffix === undefined ? {} : { suffix }),
				detail: undefined,
				title: `${displayPath}\n${ref.body}`,
				iconKind: "file-comment",
			};
		}
		case "quote": {
			const preview = compactText(ref.body?.trim() ? ref.body : ref.text);
			const explicitLabel = ref.source !== "message" ? ref.label?.trim() : undefined;
			const title = ref.body?.trim() ? `${ref.text}\n\n${ref.body}` : ref.text;
			if (explicitLabel !== undefined && explicitLabel.length > 0) {
				return {
					label: explicitLabel,
					detail: preview.length > 0 ? preview : undefined,
					title,
					iconKind: "quote",
				};
			}
			return {
				label: preview,
				detail: undefined,
				title,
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
