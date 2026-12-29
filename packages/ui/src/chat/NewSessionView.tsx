/**
 * 未关联会话时的新建引导页。
 *
 * 居中展示欢迎语与输入区（复用对话区的 Composer），支持独立选择 Host（含连接触发）、
 * 打开过的目录（或现场选一个文件夹）与 Agent，发送首条消息时才真正创建并打开会话。
 */
import {
	type AcpConfigOption,
	type AcpModeState,
	type AgentAvailability,
	type AgentCapabilities,
	type ContextRef,
	type GitBranchesResult,
	type ModelInfo,
	type TextMention,
	type ThinkingLevel,
	trimTextWithMentions,
} from "@facet/protocol";
import { useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { Composer, type ComposerAttachment } from "./Composer.tsx";
import { type DraftHostOption, type DraftProjectOption, DraftSelectors } from "./DraftSelectors.tsx";
import { resolveProjectDisplayName } from "./draft-project-options.ts";
import type { DraftWorktreeIntent, DraftWorktreeOption } from "./draft-worktree-options.ts";
import { EmptyComposer } from "./EmptyComposer.tsx";
import type { MentionDirEntry } from "./mention-path.ts";

/** 引导页参数。 */
export interface NewSessionViewProps {
	/** 当前选定 Host 展示名 */
	hostName: string;
	/** 可选 Host 节点清单（本机与已配置远端） */
	hosts?: readonly DraftHostOption[];
	/** 当前引导页选定的 Host 端点 */
	selectedHostEndpoint?: string;
	/** 切换引导页目标 Host */
	onSelectHost?: (endpoint: string) => void;
	/** 当前选中的目录；缺省表示未关联目录 */
	cwd: string | undefined;
	/** 已登记的项目列表；缺省时由 `directories` 派生 */
	projects?: readonly DraftProjectOption[];
	/** 打开过的目录，最近在前 */
	directories: readonly string[];
	/** 可选 Agent 列表 */
	agents: readonly AgentAvailability[];
	/** 当前选中的 Agent 标识 */
	selectedAgentId: string;
	/** 切换项目目录 */
	onSelectCwd: (cwd: string | undefined) => void;
	/** 切换 Agent */
	onSelectAgent: (agentId: string) => void;
	/** 新建会话是否可用 */
	canCreate: boolean;
	/**
	 * 发送首条消息：由上层创建会话并投递。
	 *
	 * 若返回 `false` 或 Promise reject，保留草稿正文与引用不清空，避免延迟建 worktree 失败丢草稿。
	 */
	onSend: (
		text: string,
		mentions?: readonly TextMention[],
	) => Promise<boolean | undefined> | Promise<void> | boolean | void;
	/** 打开系统文件夹选择器，选中的目录成为落点并持久化 */
	onPickFolder: () => void;
	/** 手动输入路径新增项目（远端 SSH 主机用） */
	onAddProjectPath?: (path: string) => Promise<void> | void;
	/** 从项目清单移除 */
	onRemoveProject?: (path: string) => Promise<void> | void;
	/** 当前项目的本地分支清单（仅 Git 仓库时存在） */
	gitBranches?: GitBranchesResult;
	/** 当前项目关联的已有活跃 worktree 选项 */
	worktrees?: readonly DraftWorktreeOption[];
	/** 当前工作区/分支草稿意图 */
	worktreeIntent?: DraftWorktreeIntent;
	/** 是否正在执行分支切换或 worktree 变更 */
	worktreeBusy?: boolean;
	/** 切换主项目本地分支 */
	onCheckoutBranch?: (branch: string) => Promise<void> | void;
	/** 切换分支前刷新一次仓库工作树状态 */
	onRefreshBranches?: () => Promise<GitBranchesResult | undefined> | GitBranchesResult | undefined;
	/** 更新草稿 worktree 意图 */
	onChangeWorktreeIntent?: (next: DraftWorktreeIntent) => void;
	/** 移除已有 worktree */
	onRemoveWorktree?: (path: string, options?: { force?: boolean }) => Promise<void> | void;
	/** 发送键位：true 表示 Shift+回车发送 */
	shiftEnterToSend?: boolean;
	/** 当前模型 */
	model?: ModelInfo | undefined;
	/** 可选模型列表 */
	models?: readonly ModelInfo[];
	/** 当前思考档位 */
	thinkingLevel?: ThinkingLevel | undefined;
	/** 当前模型可选的思考档位 */
	thinkingLevels?: readonly ThinkingLevel[];
	/** 提供方是否已配置凭证 */
	providerAuth?: Readonly<Record<string, boolean>>;
	/** 切换模型 */
	onModelChange?: (model: ModelInfo) => void;
	/** 切换思考档位 */
	onThinkingLevelChange?: (level: ThinkingLevel) => void;
	/** 当前 Agent 能力集合 */
	capabilities?: AgentCapabilities;
	/** 待发图片附件 */
	attachments?: readonly ComposerAttachment[];
	/** 受控草稿正文（接入 useComposer 时与右侧拾取共用 __new__ 草稿槽） */
	value?: string | undefined;
	/** 正文中内联胶囊偏移区间 */
	mentions?: readonly TextMention[] | undefined;
	/** 更新受控草稿正文 */
	onChange?: ((value: string) => void) | undefined;
	/** 正文与 `mentions` 同步变更回调 */
	onDraftChange?: ((value: string, mentions: readonly TextMention[]) => void) | undefined;
	/** 为内联选中的工作区文件注册或复用 `placement: "inline"` 的结构化引用 */
	onEnsureInlineFileRef?: ((filePath: string) => ContextRef) | undefined;
	/** 待发结构化上下文引用 */
	refs?: readonly ContextRef[];
	/** 移除一条结构化上下文引用 */
	onRemoveRef?: ((index: number) => void) | undefined;
	/** 打开系统选图窗口 */
	onPickImages?: (() => void) | undefined;
	/** 打开系统选文件窗口并返回待引用的路径列表 */
	onPickFiles?: (() => Promise<readonly string[]> | readonly string[]) | undefined;
	/** 从拖入的本地文件对象解析出待引用的路径 */
	resolveDroppedFilePaths?: ((files: readonly File[]) => readonly string[]) | undefined;
	/** 含空白符路径退回结构化 FileRef */
	onAddFileRef?: ((path: string) => void) | undefined;
	/** 加入图片附件（粘贴/拖拽） */
	onAddImages?: ((files: readonly File[]) => void) | undefined;
	/** 是否允许添加图片 */
	canAddImages?: boolean;
	/** 是否允许添加本地文件引用（远程或网页端关闭） */
	canAddFiles?: boolean;
	/** 移除待发图片 */
	onRemoveAttachment?: ((id: string) => void) | undefined;
	/** 图片附加提示 */
	attachmentNotice?: string | undefined;
	/** 关掉图片附加提示 */
	onDismissAttachmentNotice?: (() => void) | undefined;
	/** 可 `@` 引用的项目文件列表 */
	mentionFiles?: readonly string[];
	/** `@` 菜单打开时重新拉取工作区文件清单 */
	onRefreshMentionFiles?: (() => void) | undefined;
	/** 按相对目录前缀动态列举目录项（支持 `@../` 访问上级目录） */
	onListMentionDirectory?: ((dirPrefix: string) => Promise<readonly MentionDirEntry[]>) | undefined;
	/** ACP 会话模式状态 */
	acpMode?: AcpModeState;
	/** ACP 动态配置项 */
	acpConfigOptions?: readonly AcpConfigOption[];
	/** 切换 ACP 会话模式 */
	onAcpModeChange?: (modeId: string) => void;
	/** 修改 ACP 动态配置项 */
	onAcpConfigOptionChange?: (configId: string, value: string) => void;
}

export function NewSessionView({
	hostName,
	hosts,
	selectedHostEndpoint,
	onSelectHost,
	cwd,
	projects,
	directories,
	agents,
	selectedAgentId,
	onSelectCwd,
	onSelectAgent,
	canCreate,
	onSend,
	onPickFolder,
	onAddProjectPath,
	onRemoveProject,
	gitBranches,
	worktrees,
	worktreeIntent,
	worktreeBusy,
	onCheckoutBranch,
	onRefreshBranches,
	onChangeWorktreeIntent,
	onRemoveWorktree,
	shiftEnterToSend = false,
	model,
	models,
	thinkingLevel,
	thinkingLevels,
	providerAuth,
	onModelChange,
	onThinkingLevelChange,
	capabilities,
	attachments,
	value,
	mentions,
	onChange,
	onDraftChange,
	onEnsureInlineFileRef,
	refs,
	onRemoveRef,
	onPickImages,
	onPickFiles,
	resolveDroppedFilePaths,
	onAddFileRef,
	onAddImages,
	canAddImages,
	canAddFiles,
	onRemoveAttachment,
	attachmentNotice,
	onDismissAttachmentNotice,
	mentionFiles,
	onRefreshMentionFiles,
	onListMentionDirectory,
	acpMode,
	acpConfigOptions,
	onAcpModeChange,
	onAcpConfigOptionChange,
}: NewSessionViewProps) {
	const { t } = useI18n();
	const [localDraft, setLocalDraft] = useState("");
	const [localMentions, setLocalMentions] = useState<readonly TextMention[]>([]);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const submittingRef = useRef(false);
	const draft = value ?? localDraft;
	const draftMentions = mentions ?? localMentions;
	const setDraft = onChange ?? setLocalDraft;
	const handleDraftChange = (nextText: string, nextMentions: readonly TextMention[]): void => {
		if (onDraftChange !== undefined) {
			onDraftChange(nextText, nextMentions);
		} else {
			setDraft(nextText);
			if (mentions === undefined) {
				setLocalMentions(nextMentions);
			}
		}
	};
	const directoryName = resolveProjectDisplayName(cwd, projects);

	const submit = (): void => {
		if (submittingRef.current) {
			return;
		}
		const trimmed = trimTextWithMentions(draft, draftMentions);
		const hasImages = (attachments?.length ?? 0) > 0;
		const hasVisibleRefs = (refs ?? []).some((item) => item.placement !== "inline");
		if (!canCreate || (trimmed.text.length === 0 && !hasImages && !hasVisibleRefs)) {
			return;
		}
		submittingRef.current = true;
		setIsSubmitting(true);
		void Promise.resolve()
			.then(() => onSend(trimmed.text, trimmed.mentions))
			.then(
				(accepted) => {
					if (accepted !== false) {
						handleDraftChange("", []);
					}
				},
				() => {
					// 发送/创建失败（如延迟建 worktree 报错）时保留输入框内容与引用供修改重试
				},
			)
			.finally(() => {
				submittingRef.current = false;
				setIsSubmitting(false);
			});
	};

	return (
		<div className="empty-main">
			<h1 className="empty-title">
				{directoryName === undefined
					? t("empty.title")
					: t("empty.titleInProject", { project: directoryName })}
			</h1>

			<EmptyComposer
				selectors={
					<DraftSelectors
						hostName={hostName}
						hosts={hosts}
						selectedHostEndpoint={selectedHostEndpoint}
						onSelectHost={onSelectHost}
						cwd={cwd}
						projects={projects}
						directories={directories}
						onSelectCwd={onSelectCwd}
						onPickFolder={onPickFolder}
						onAddProjectPath={onAddProjectPath}
						onRemoveProject={onRemoveProject}
						gitBranches={gitBranches}
						worktrees={worktrees}
						worktreeIntent={worktreeIntent}
						worktreeBusy={worktreeBusy}
						onCheckoutBranch={onCheckoutBranch}
						onRefreshBranches={onRefreshBranches}
						onChangeWorktreeIntent={onChangeWorktreeIntent}
						onRemoveWorktree={onRemoveWorktree}
						agents={agents}
						selectedAgentId={selectedAgentId}
						onSelectAgent={onSelectAgent}
					/>
				}
			>
				<Composer
					showStatusChips={false}
					cwd={cwd}
					value={draft}
					mentions={draftMentions}
					onChange={setDraft}
					onDraftChange={handleDraftChange}
					onEnsureInlineFileRef={onEnsureInlineFileRef}
					onSend={submit}
					onStop={() => {}}
					isSending={isSubmitting}
					activity="idle"
					model={model}
					models={models}
					thinkingLevel={thinkingLevel}
					thinkingLevels={thinkingLevels}
					providerAuth={providerAuth}
					onModelChange={onModelChange}
					onThinkingLevelChange={onThinkingLevelChange}
					capabilities={capabilities}
					attachments={attachments}
					refs={refs}
					onRemoveRef={onRemoveRef}
					onPickImages={onPickImages}
					onPickFiles={onPickFiles}
					resolveDroppedFilePaths={resolveDroppedFilePaths}
					onAddFileRef={onAddFileRef}
					onAddImages={onAddImages}
					canAddImages={canAddImages}
					canAddFiles={canAddFiles}
					onRemoveAttachment={onRemoveAttachment}
					attachmentNotice={attachmentNotice}
					onDismissAttachmentNotice={onDismissAttachmentNotice}
					mentionFiles={mentionFiles}
					onRefreshMentionFiles={onRefreshMentionFiles}
					onListMentionDirectory={onListMentionDirectory}
					acpMode={acpMode}
					acpConfigOptions={acpConfigOptions}
					onAcpModeChange={onAcpModeChange}
					onAcpConfigOptionChange={onAcpConfigOptionChange}
					shiftEnterToSend={shiftEnterToSend}
					isBlocked={!canCreate}
				/>
			</EmptyComposer>
		</div>
	);
}
