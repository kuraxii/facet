/**
 * 用户消息气泡正文：将行内 `@文件` 与 `@引用` 片段渲染成胶囊。
 *
 * 与输入区 `ComposerEditor` 共用 `mention-refs.ts` 同一套匹配与短名称投影规则；可打开的
 * 工作区文件胶囊以按钮控件呈现并支持点击打开，其余（外置路径、浏览器元素引用）只读
 * 展示，拷贝正文时依然走原始纯文本字符串。
 */
import type { ContextRef } from "@facet/protocol";
import { Fragment, type ReactNode } from "react";
import {
	buildMentionCandidates,
	buildMentionMetaMap,
	type MentionDisplayMeta,
	splitUserBubbleMentions,
} from "../chat/mention-refs.ts";

export interface UserBubbleTextProps {
	readonly text: string;
	readonly refs: readonly ContextRef[];
	readonly workspaceMentionMeta?: ReadonlyMap<string, MentionDisplayMeta>;
	readonly onOpenMentionFile?: ((filePath: string) => void) | undefined;
}

export function UserBubbleText({
	text,
	refs,
	workspaceMentionMeta,
	onOpenMentionFile,
}: UserBubbleTextProps): ReactNode {
	let mergedMeta = workspaceMentionMeta;
	if (refs.length > 0) {
		const next = new Map<string, MentionDisplayMeta>(workspaceMentionMeta ?? []);
		for (const [token, meta] of buildMentionMetaMap(buildMentionCandidates(refs, []))) {
			// 工作区可打开路径信息若已存在于 workspaceMentionMeta 中则保留其 openablePath
			const existing = next.get(token);
			next.set(
				token,
				existing?.openablePath !== undefined && meta.openablePath === undefined
					? { ...meta, openablePath: existing.openablePath }
					: meta,
			);
		}
		mergedMeta = next;
	}

	const segments = splitUserBubbleMentions(text, mergedMeta ?? new Map());
	if (segments.length === 0) {
		return text;
	}

	return segments.map((segment, index) => {
		const key = `${index}:${segment.kind === "text" ? segment.text.length : segment.token}`;
		if (segment.kind === "text") {
			return <Fragment key={key}>{segment.text}</Fragment>;
		}
		if (segment.openablePath !== undefined && onOpenMentionFile !== undefined) {
			const targetPath = segment.openablePath;
			return (
				<button
					key={key}
					type="button"
					className="composer-mention is-clickable"
					data-file-path={segment.token}
					title={segment.title}
					onClick={() => onOpenMentionFile(targetPath)}
				>
					@{segment.label}
				</button>
			);
		}
		return (
			<span key={key} className="composer-mention" data-file-path={segment.token} title={segment.title}>
				@{segment.label}
			</span>
		);
	});
}
