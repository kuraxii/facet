/**
 * 用户消息气泡正文：严格按 `mentions` 偏移表与 `refs` 将内联引用片段渲染成胶囊。
 *
 * 与输入区 `ComposerEditor` 共用 `mention-refs.ts` 同一套投影规则；可打开的
 * 工作区文件胶囊以按钮控件呈现并支持点击打开，其余只读展示，拷贝正文时走原始纯文本。
 */
import type { ContextRef, TextMention } from "@facet/protocol";
import { Fragment, type ReactNode } from "react";
import { splitUserBubbleSegments } from "../chat/mention-refs.ts";
import { PressButton } from "../common/PressButton.tsx";
import { useHoverTip } from "../tip.tsx";

export interface UserBubbleTextProps {
	readonly text: string;
	readonly mentions?: readonly TextMention[];
	readonly refs: readonly ContextRef[];
	readonly workspaceFiles?: ReadonlySet<string>;
	readonly cwd?: string | undefined;
	readonly onOpenMentionFile?: ((filePath: string) => void) | undefined;
}

export function UserBubbleText({
	text,
	mentions = [],
	refs,
	workspaceFiles,
	cwd,
	onOpenMentionFile,
}: UserBubbleTextProps): ReactNode {
	const tip = useHoverTip();
	const segments = splitUserBubbleSegments(text, mentions, refs, workspaceFiles, cwd);
	if (segments.length === 0) {
		return text;
	}

	return (
		<>
			{segments.map((segment, index) => {
				const key = `${index}:${segment.kind === "text" ? segment.text.length : segment.refId}`;
				if (segment.kind === "text") {
					return <Fragment key={key}>{segment.text}</Fragment>;
				}
				const tipContent = segment.title.length > 0 ? <pre>{segment.title}</pre> : undefined;
				if (segment.openablePath !== undefined && onOpenMentionFile !== undefined) {
					const targetPath = segment.openablePath;
					return (
						<PressButton
							key={key}
							className="composer-mention is-clickable"
							data-ref-id={segment.refId}
							data-file-path={targetPath}
							{...tip.handlers(tipContent)}
							onClick={() => onOpenMentionFile(targetPath)}
						>
							@{segment.label}
						</PressButton>
					);
				}
				return (
					<span
						key={key}
						className="composer-mention"
						data-ref-id={segment.refId}
						{...tip.handlers(tipContent)}
					>
						@{segment.label}
					</span>
				);
			})}
			{tip.render()}
		</>
	);
}
