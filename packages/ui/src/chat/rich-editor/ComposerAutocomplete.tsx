/**
 * 输入区的 `@文件` 与 `/命令` 补全浮层。
 *
 * 复用 `OptionList` 并挂在 `.composer` 外框上（与输入域等宽、不被滚动裁切），只接收
 * 从编辑器提取出的当前触发匹配与选区信息，在选中后回调把原文片段替换成胶囊文本。
 */
import type { SlashCommand } from "@facet/protocol";
import { Folder, MessageSquareQuote, StickyNote } from "@facet/ui-primitives/icons";
import {
	type ReactNode,
	type RefObject,
	useCallback,
	useEffect,
	useImperativeHandle,
	useMemo,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { FileSymbolIcon } from "../../common/FileSymbolIcon.tsx";
import { useI18n } from "../../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../../styles/visual-contract.ts";
import { useHoverTip } from "../../tip.tsx";
import { filterCommands, isFacetCommand, sourceLabelKey } from "../command-palette.ts";
import {
	buildDirectoryMentionCandidates,
	type MentionDirEntry,
	parentDirectoryCandidate,
	parseRelativeMentionQuery,
} from "../mention-path.ts";
import { buildMentionCandidates, type MentionCandidate, rankMentionCandidates } from "../mention-refs.ts";
import { OptionList } from "../OptionList.tsx";
import type { TriggerMatch } from "./composer-triggers.ts";

/** 当前激活的补全类型与触发区间。 */
export type ActiveAutocomplete =
	| { readonly kind: "command"; readonly match: TriggerMatch }
	| { readonly kind: "mention"; readonly match: TriggerMatch }
	| null;

/** 供编辑器键盘拦截调用的补全控制句柄。 */
export interface AutocompleteHandle {
	/** 当前是否有候选浮层正在展示 */
	readonly isOpen: boolean;
	/** 上下移动高亮 */
	moveSelection: (delta: -1 | 1) => void;
	/** 确认选中当前高亮项 */
	confirmSelection: () => boolean;
	/** 关闭当前触发（直到光标或文档再次变化） */
	dismiss: () => void;
}

export interface ComposerAutocompleteProps {
	/** 当前检测到的触发状态 */
	trigger: ActiveAutocomplete;
	/** 可用命令列表 */
	commands: readonly SlashCommand[];
	/** 可用文件列表 */
	mentionFiles: readonly string[];
	/** 已合并 `refs` 与工作区文件的 `@` 候选项（缺省时由 `mentionFiles` 派生） */
	candidates?: readonly MentionCandidate[];
	/** 按相对目录前缀（如 `../`、`../foo/`）动态列举目录项，用于上级目录补全 */
	onListMentionDirectory?: ((dirPrefix: string) => Promise<readonly MentionDirEntry[]>) | undefined;
	/** 当前会话工作目录：用于将 `../` 选中的工作区外文件解析为绝对路径 */
	cwd?: string | undefined;
	/** 挂载浮层的容器（`.composer` 外框） */
	menuContainerRef?: RefObject<HTMLElement | null> | undefined;
	/** 执行内置命令 */
	onRunCommand?: ((command: SlashCommand, args: string) => void) | undefined;
	/** 将文档区间的触发文本替换为选中的文本（用于命令与兜底文本） */
	onApplyText: (from: number, to: number, insert: string) => void;
	/** 选中 `@` 引用候选项：写入可读文本并在 CM6 状态里精确绑定 `refId` */
	onApplyMention?: ((from: number, to: number, candidate: MentionCandidate) => void) | undefined;
	/** 控制句柄 */
	handleRef: RefObject<AutocompleteHandle | null>;
}

/** `@文件` 与 `/命令` 补全浮层。 */
export function ComposerAutocomplete({
	trigger,
	commands,
	mentionFiles,
	candidates,
	onListMentionDirectory,
	cwd,
	menuContainerRef,
	onRunCommand,
	onApplyText,
	onApplyMention,
	handleRef,
}: ComposerAutocompleteProps): ReactNode {
	const { t } = useI18n();
	const tip = useHoverTip();
	const [selectedIndex, setSelectedIndex] = useState(0);
	const [dismissedKey, setDismissedKey] = useState<string | null>(null);
	const [dirListing, setDirListing] = useState<{
		readonly dirPrefix: string;
		readonly entries: readonly MentionDirEntry[];
	} | null>(null);
	const dirRequestIdRef = useRef(0);

	const triggerKey = trigger === null ? null : `${trigger.kind}:${trigger.match.from}:${trigger.match.query}`;

	const relativeQuery = useMemo(
		() => (trigger?.kind === "mention" ? parseRelativeMentionQuery(trigger.match.query) : null),
		[trigger],
	);

	// 命中相对目录前缀（如 `../`、`../foo/`）时按需拉取该层目录项，旧请求丢弃防竞态
	useEffect(() => {
		if (relativeQuery === null || relativeQuery.isParentPrefixOnly || onListMentionDirectory === undefined) {
			return;
		}
		const dirPrefix = relativeQuery.dirPrefix;
		const requestId = dirRequestIdRef.current + 1;
		dirRequestIdRef.current = requestId;
		void onListMentionDirectory(dirPrefix)
			.then((entries) => {
				if (dirRequestIdRef.current !== requestId) {
					return;
				}
				setDirListing({ dirPrefix, entries });
			})
			.catch(() => {
				if (dirRequestIdRef.current !== requestId) {
					return;
				}
				setDirListing({ dirPrefix, entries: [] });
			});
	}, [onListMentionDirectory, relativeQuery]);

	const resolvedCandidates = useMemo(
		() => candidates ?? buildMentionCandidates([], mentionFiles),
		[candidates, mentionFiles],
	);

	const commandOptions = useMemo(() => {
		if (trigger?.kind !== "command") {
			return [];
		}
		return filterCommands(commands, trigger.match.query);
	}, [commands, trigger]);

	const mentionOptions = useMemo(() => {
		if (trigger?.kind !== "mention") {
			return [];
		}
		if (relativeQuery !== null && onListMentionDirectory !== undefined) {
			if (relativeQuery.isParentPrefixOnly) {
				return [parentDirectoryCandidate("")];
			}
			const entries = dirListing?.dirPrefix === relativeQuery.dirPrefix ? dirListing.entries : [];
			return buildDirectoryMentionCandidates(relativeQuery.dirPrefix, entries, relativeQuery.filter, cwd);
		}
		return rankMentionCandidates(resolvedCandidates, trigger.match.query);
	}, [cwd, dirListing, onListMentionDirectory, relativeQuery, resolvedCandidates, trigger]);

	const count = trigger?.kind === "command" ? commandOptions.length : mentionOptions.length;
	const isOpen = trigger !== null && count > 0 && dismissedKey !== triggerKey;

	// 每次触发内容变化时把高亮复位到第一条，并在非同类触发时清掉关闭记忆
	useEffect(() => {
		setSelectedIndex(0);
		if (triggerKey === null) {
			setDismissedKey(null);
		} else if (dismissedKey !== null && dismissedKey !== triggerKey) {
			setDismissedKey(null);
		}
	}, [dismissedKey, triggerKey]);

	const activeIndex = count === 0 ? 0 : Math.min(selectedIndex, count - 1);

	const pickCommand = useCallback(
		(command: SlashCommand): void => {
			if (trigger?.kind !== "command") {
				return;
			}
			if (isFacetCommand(command)) {
				onApplyText(trigger.match.from, trigger.match.to, "");
				onRunCommand?.(command, "");
				return;
			}
			onApplyText(trigger.match.from, trigger.match.to, `/${command.name} `);
		},
		[onApplyText, onRunCommand, trigger],
	);

	const pickMention = useCallback(
		(candidate: MentionCandidate): void => {
			if (trigger?.kind !== "mention") {
				return;
			}
			// 目录导航项：替换为 `@<dirPrefix>/` 且不补空格，光标停在斜杠后立刻展开下一层
			if (candidate.isDirectory) {
				onApplyText(trigger.match.from, trigger.match.to, `@${candidate.insertText}`);
				return;
			}
			if (onApplyMention !== undefined) {
				onApplyMention(trigger.match.from, trigger.match.to, candidate);
				return;
			}
			onApplyText(trigger.match.from, trigger.match.to, `${candidate.insertText} `);
		},
		[onApplyMention, onApplyText, trigger],
	);

	useImperativeHandle(
		handleRef,
		() => ({
			isOpen,
			moveSelection: (delta) => {
				if (count === 0) {
					return;
				}
				setSelectedIndex((current) => (current + delta + count) % count);
			},
			confirmSelection: () => {
				if (!isOpen || trigger === null) {
					return false;
				}
				if (trigger.kind === "command") {
					const chosen = commandOptions[activeIndex];
					if (chosen === undefined) {
						return false;
					}
					pickCommand(chosen);
					return true;
				}
				const chosen = mentionOptions[activeIndex];
				if (chosen === undefined) {
					return false;
				}
				pickMention(chosen);
				return true;
			},
			dismiss: () => {
				setDismissedKey(triggerKey);
			},
		}),
		[
			isOpen,
			count,
			activeIndex,
			commandOptions,
			mentionOptions,
			trigger,
			triggerKey,
			pickCommand,
			pickMention,
		],
	);

	const container = menuContainerRef?.current;
	if (!isOpen || trigger === null || container === null || container === undefined) {
		return null;
	}

	if (trigger.kind === "command") {
		return createPortal(
			<>
				<OptionList
					label={t("composer.commandList")}
					items={commandOptions}
					keyOf={(command) => `${command.source}:${command.name}`}
					activeIndex={activeIndex}
					onHighlight={setSelectedIndex}
					onPick={(command) => pickCommand(command)}
					rowProps={(command, { index }) => ({
						id: `typeahead-item-${index}`,
						onMouseDown: (event) => event.preventDefault(),
						...tip.handlers(command.origin),
					})}
					renderRow={(command) => (
						<>
							<span className="cmd-name">/{command.name}</span>
							{command.argumentHint === undefined ? null : (
								<span className="cmd-hint">{command.argumentHint}</span>
							)}
							<span className="cmd-desc">{command.description ?? ""}</span>
							<span className="cmd-source">{t(sourceLabelKey(command))}</span>
						</>
					)}
				/>
				{tip.render()}
			</>,
			container,
		);
	}

	return createPortal(
		<OptionList
			className="composer-mention-pop"
			label={t("composer.fileMentionList")}
			items={mentionOptions}
			keyOf={(item) => item.key}
			activeIndex={activeIndex}
			onHighlight={setSelectedIndex}
			onPick={(item) => pickMention(item)}
			rowProps={(_item, { index }) => ({
				id: `typeahead-item-${index}`,
				onMouseDown: (event) => event.preventDefault(),
			})}
			renderRow={(item) => (
				<>
					{mentionIcon(item)}
					<span className="cmd-name">{item.label}</span>
					{item.detail.length === 0 ? null : <span className="cmd-desc">{item.detail}</span>}
				</>
			)}
		/>,
		container,
	);
}

function mentionIcon(item: MentionCandidate): ReactNode {
	switch (item.source) {
		case "directory":
			return <Folder size={ICON_SIZE.sm} className="cmd-file-icon" />;
		case "workspace":
		case "file":
		case "file-comment":
			return (
				<FileSymbolIcon
					name={
						item.ref?.kind === "file" || item.ref?.kind === "file-comment" ? item.ref.path : item.insertText
					}
					className="cmd-file-icon"
				/>
			);
		case "quote":
			return <MessageSquareQuote size={ICON_SIZE.sm} className="cmd-file-icon" />;
		case "note":
			return <StickyNote size={ICON_SIZE.sm} className="cmd-file-icon" />;
	}
}
