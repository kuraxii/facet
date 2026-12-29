/**
 * 面板里的一行。
 *
 * 按行的种类画各自的形状：用户气泡、助手正文、过程组、分叉与分界、错误行。这里只认渲染单元与
 * 回调，行的聚合与收起状态在 `rows.tsx`；过程行里的部件、外壳与消息图片各自一个文件。
 *
 * 内容没变时行对象沿用的是同一个，回调身份也不变，所以整行 `memo` 住：流式期间每帧只有末尾
 * 那一两行真的重建。
 */
import type { MessageImage } from "@facet/client-core";
import { type ContextRef, type TextMention, trimTextWithMentions } from "@facet/protocol";
import { CircleAlert, ListCollapse, Split, Undo2, Wrench } from "@facet/ui-primitives/icons";
import { memo, type ReactNode } from "react";
import { ContextRefChips } from "../chat/ContextRefChips.tsx";
import { Button } from "../common/Button.tsx";
import { Disclosure } from "../common/Disclosure.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { Markdown } from "../markdown/Markdown.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { ChevronIcon, TreeChevron } from "./chevron.tsx";
import type { DisplayRow } from "./group.ts";
import { groupLabel, turnDurationText } from "./group.ts";
import { MessageAction } from "./message-action.tsx";
import { imagesOf, MessageImages } from "./message-images.tsx";
import { bodyOf, isAborted, PartView, StoppedNote } from "./row-parts.tsx";
import { CopyButton, Fold, Shell, textOf } from "./row-shell.tsx";
import { UserBubbleText } from "./UserBubbleText.tsx";

/** 一行要用到的状态与回调。 */
export interface RowViewProps {
	/** 这一行 */
	row: DisplayRow;
	/** 用户收起过这一行，缺省按行的种类决定 */
	isCollapsed: boolean;
	/** 第一条用户消息的行标识，它前面没有可回退的轮次 */
	firstUserRowId: string | undefined;
	/** 分叉行要复制的原文：这一轮最后一条答复 */
	forkText: string;
	/** 最后一条用户消息的条目 id，重试按它重发 */
	retryEntryId: string | undefined;
	/** 最后一条用户消息的原文 */
	retryText: string;
	/** 最后一条用户消息附带的图片 */
	retryImages: readonly MessageImage[];
	/** 最后一条用户消息附带的结构化上下文引用 */
	retryRefs: readonly ContextRef[];
	/** 最后一条用户消息附带的正文偏移区间 */
	retryMentions: readonly TextMention[];
	/** 计时的当前时刻，只有分叉行需要 */
	now: number | undefined;
	/** 是否允许分叉 */
	canFork: boolean;
	/** 是否允许回退 */
	canRevert: boolean;
	/** 切换这一行的收起状态 */
	onToggle: (row: DisplayRow) => void;
	onFork: (beforeEntryId: string | undefined) => void;
	onRevert: (
		entryId: string,
		text: string,
		images: readonly MessageImage[],
		refs?: readonly ContextRef[],
		mentions?: readonly TextMention[],
	) => void;
	onRetryTurn?:
		| ((
				entryId: string,
				text: string,
				images: readonly MessageImage[],
				refs?: readonly ContextRef[],
				mentions?: readonly TextMention[],
		  ) => void)
		| undefined;
	onCopyDetails?: ((text: string) => void) | undefined;
	onCopyText?: ((text: string) => void) | undefined;
	/** 工作区可引用文件集合，用于判断用户气泡内文件胶囊是否支持点击打开 */
	workspaceFiles?: ReadonlySet<string>;
	/** 当前工作区根目录，用于将绝对路径折算为项目相对路径 */
	cwd?: string | undefined;
	/** 点用户气泡内工作区文件胶囊时打开文件 */
	onOpenMentionFile?: ((filePath: string) => void) | undefined;
}

/** 聚合用户行各条目的原始文本并同步校准首尾空白裁剪后的 `mentions` 偏移。 */
export function collectUserRowTextAndMentions(items: DisplayRow["items"]): {
	readonly text: string;
	readonly mentions: readonly TextMention[];
} {
	let raw = "";
	const rawMentions: TextMention[] = [];
	for (const item of items) {
		const baseOffset = raw.length;
		for (const part of item.parts) {
			if (part.kind === "text") {
				raw += part.text;
			}
		}
		if (item.mentions !== undefined) {
			for (const mention of item.mentions) {
				rawMentions.push({
					start: mention.start + baseOffset,
					end: mention.end + baseOffset,
					refId: mention.refId,
				});
			}
		}
	}
	return trimTextWithMentions(raw, rawMentions);
}

/**
 * 面板里的一行。
 *
 * 内容没变时行对象沿用的是同一个，回调身份也不变，这里直接跳过重渲染：流式期间每帧
 * 只有末尾那一两行真的重建。
 */
export const RowView = memo(function RowView({
	row,
	isCollapsed,
	firstUserRowId,
	forkText,
	retryEntryId,
	retryText,
	retryImages,
	retryRefs,
	retryMentions,
	now,
	canFork,
	canRevert,
	onToggle,
	onFork,
	onRevert,
	onRetryTurn,
	onCopyDetails,
	onCopyText,
	workspaceFiles,
	cwd,
	onOpenMentionFile,
}: RowViewProps): ReactNode {
	const { t } = useI18n();

	if (row.kind === "fork") {
		const fork = row.fork;
		if (fork === undefined) {
			return null;
		}
		// 收在这一轮的末尾：复制、分叉，右边是这一轮工作了多久；悬停才显形。
		// 这一轮还没定稿时不出这两枚动作，此时既没有可复制的答复，分叉点也还没落定
		return (
			<Shell className="is-fork">
				<div className="turn-foot">
					{row.pending ? null : (
						<div className="turn-actions">
							{onCopyText === undefined ? null : (
								<CopyButton text={forkText} onCopy={onCopyText} disabled={forkText.length === 0} />
							)}
							<MessageAction
								action="fork"
								label={t("transcript.fork")}
								disabled={!canFork}
								onClick={() => onFork(fork.beforeEntryId)}
							>
								<Split size={ICON_SIZE.md} />
							</MessageAction>
						</div>
					)}
					{turnDurationText(row, now, t).length === 0 ? null : (
						<span className="turn-time">{turnDurationText(row, now, t)}</span>
					)}
				</div>
			</Shell>
		);
	}

	if (row.kind === "divider") {
		const text = row.items
			.flatMap((item) => item.parts)
			.map((part) => (part.kind === "text" ? part.text : ""))
			.join("");
		const label =
			row.items[0]?.kind === "compaction" ? t("transcript.compactionSummary") : t("transcript.branchSummary");
		return (
			<Shell className="is-divider">
				<details className="context-summary">
					<summary className="divider">
						<span className="line" />
						<ListCollapse size={ICON_SIZE.md} aria-hidden="true" />
						<span>{label}</span>
						<span className="context-summary-chevron" aria-hidden="true">
							<ChevronIcon isOpen={false} />
						</span>
						<span className="line" />
					</summary>
					<div className="context-summary-body">
						<Markdown text={text} isStreaming={false} indexKey={`summary:${row.id}`} />
					</div>
				</details>
			</Shell>
		);
	}

	if (row.kind === "error") {
		const text = textOf(row.items.flatMap((item) => item.parts));
		const message = text.length > 0 ? text : t("transcript.runError");
		// 重试按最后一条用户消息重发一次,失败的那条助手消息留在历史里
		const canRetry = onRetryTurn !== undefined && canRevert && retryEntryId !== undefined;
		// 一条带色底的提示：图标固定在左上，正文自己换行，动作是文字按钮
		return (
			<Shell className="is-error">
				<div className="error-line" role="alert">
					<CircleAlert className="error-mark" size={ICON_SIZE.lg} />
					<div className="error-body">
						<div className="error-text">{message}</div>
						{!canRetry && onCopyDetails === undefined ? null : (
							<div className="error-actions">
								{canRetry ? (
									<Button
										variant="secondary"
										size="xs"
										className="error-btn"
										onClick={() =>
											onRetryTurn(retryEntryId as string, retryText, retryImages, retryRefs, retryMentions)
										}
									>
										{t("transcript.retry")}
									</Button>
								) : null}
								{onCopyDetails === undefined ? null : (
									<Button
										variant="secondary"
										size="xs"
										className="error-btn"
										onClick={() => onCopyDetails(message)}
									>
										{t("transcript.copyDetails")}
									</Button>
								)}
							</div>
						)}
					</div>
				</div>
			</Shell>
		);
	}

	if (row.kind === "user") {
		const { text, mentions } = collectUserRowTextAndMentions(row.items);
		// 回退要把图片、结构化引用与正文偏移一起带回输入区
		const images = imagesOf(row.items);
		const refs = row.items.flatMap((item) => item.refs ?? []);
		// 回退要有落地过的条目:流式消息写入持久化前还没有条目 id
		const entryId = row.items[0]?.entryId;
		// 第一条用户消息之前没有可回退的轮次
		const canRevertThis = canRevert && entryId !== undefined && row.id !== firstUserRowId;
		return (
			<Shell className="is-user" outlineKey={entryId ?? row.id}>
				<MessageImages id={row.id} items={row.items} />
				<ContextRefChips refs={refs} cwd={cwd} align="end" />
				{/* 只有图片/引用没有文字时不出空气泡 */}
				{text.length === 0 ? null : (
					<div className="user-line">
						<div className="bub" data-quote-source="message" data-quote-ref={entryId ?? row.id}>
							<UserBubbleText
								text={text}
								mentions={mentions}
								refs={refs}
								workspaceFiles={workspaceFiles}
								cwd={cwd}
								onOpenMentionFile={onOpenMentionFile}
							/>
						</div>
					</div>
				)}
				{!canRevertThis && onCopyText === undefined ? null : (
					<div className="user-foot">
						{onCopyText === undefined ? null : <CopyButton text={text} onCopy={onCopyText} isReveal />}
						{canRevertThis ? (
							<MessageAction
								action="revert"
								label={t("transcript.revert")}
								isReveal
								onClick={() =>
									onRevert(
										entryId,
										text,
										images,
										refs.length === 0 ? undefined : refs,
										mentions.length === 0 ? undefined : mentions,
									)
								}
							>
								<Undo2 size={ICON_SIZE.md} />
							</MessageAction>
						) : null}
					</div>
				)}
			</Shell>
		);
	}

	if (row.kind === "meta") {
		// 收起时是一行图标加标题，展开时标题变成药丸底、左侧换成下箭头
		return (
			<Shell className="is-process" isStreaming={row.isStreaming}>
				<div className="group">
					<Disclosure
						open={!isCollapsed}
						indicator={false}
						className={isCollapsed ? "group-head" : "group-head is-open"}
						onClick={() => onToggle(row)}
						aria-label={t("transcript.process")}
					>
						<span className="group-icon">
							{isCollapsed ? <Wrench size={ICON_SIZE.md} /> : <TreeChevron isOpen />}
						</span>
						<span className={row.isStreaming ? "group-label is-live" : "group-label"}>
							{groupLabel(row, t)}
						</span>
					</Disclosure>
					<Fold isOpen={!isCollapsed} className="group-fold">
						<div className="group-body" data-quote-source="message" data-quote-ref={row.id}>
							{row.items.flatMap((item) =>
								item.parts.map((part) => (
									<PartView
										key={part.kind === "toolCall" ? part.partId : `${item.id}-${part.partId}`}
										part={part}
										isStreaming={item.isStreaming}
									/>
								)),
							)}
						</div>
					</Fold>
					{isAborted(row) ? <StoppedNote /> : null}
				</div>
			</Shell>
		);
	}

	return (
		<Shell className="is-assistant" isStreaming={row.isStreaming}>
			<MessageImages id={row.id} items={row.items} />
			<div
				className="assistant-body"
				data-quote-source="message"
				data-quote-ref={row.items[0]?.entryId ?? row.id}
			>
				{bodyOf(row)}
				{isAborted(row) ? <StoppedNote /> : null}
			</div>
		</Shell>
	);
});
