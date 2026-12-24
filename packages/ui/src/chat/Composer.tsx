/**
 * 输入区。
 *
 * 输入框、发送与停止，以及底部工具栏；模型与思考档位芯片、待发图片缩略图、结构化上下文
 * 引用胶囊分别收在相邻子组件里。
 */
import type { ChatActivity } from "@facet/client-core";
import {
	type AcpConfigOption,
	type AcpModeState,
	type AgentCapabilities,
	type ContextBreakdown,
	type ContextRef,
	type ContextUsage,
	type Message,
	type ModelInfo,
	PI_AGENT_CAPABILITIES,
	type SessionStats,
	type SlashCommand,
	type TextMention,
	type ThinkingLevel,
} from "@facet/protocol";
import { type Ref, useCallback, useLayoutEffect, useRef, useState } from "react";
import { IconButton } from "../common/IconButton.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { useHoverTip } from "../tip.tsx";
import { SendIcon, StopIcon } from "../transcript/icons.tsx";
import { AcpConfigChips } from "./AcpConfigChips.tsx";
import { ComposerAttachMenu } from "./ComposerAttachMenu.tsx";
import { ComposerAttachments } from "./ComposerAttachments.tsx";
import { ComposerModelBar } from "./ComposerModelBar.tsx";
import { ComposerOverflowMenu } from "./ComposerOverflowMenu.tsx";
import { ComposerStatusBar } from "./ComposerStatusBar.tsx";
import { ContextRefChips } from "./ContextRefChips.tsx";
import { measureComposerStatusCompact } from "./composer-status-layout.ts";
import type { MentionDirEntry } from "./mention-path.ts";
import { ComposerEditor, type ComposerHandle } from "./rich-editor/ComposerEditor.tsx";
import { useComposerDrop } from "./useComposerDrop.ts";
import { useDismiss } from "./useDismiss.ts";

/** 输入区里一张待发的图片。 */
export interface ComposerAttachment {
	/** 本次输入内的稳定标识，移除与预览都按它定位 */
	id: string;
	/** 文件名，来自选择窗口、粘贴或拖拽 */
	name: string;
	/** 预览地址，objectURL 或 data URL */
	previewUrl: string;
}

/** 输入区参数。 */
export interface ComposerProps {
	/** 输入内容 */
	value: string;
	/** 正文中内联胶囊对应的 UTF-16 偏移区间 */
	mentions?: readonly TextMention[];
	/** 输入变化 */
	onChange: (value: string) => void;
	/** 输入文本与 `mentions` 同步更新的原子回调 */
	onDraftChange?: ((value: string, mentions: readonly TextMention[]) => void) | undefined;
	/** 为内联选中的工作区文件注册或复用 `placement: "inline"` 的结构化引用 */
	onEnsureInlineFileRef?: ((filePath: string) => ContextRef) | undefined;
	/** 发送当前内容 */
	onSend: () => void;
	/** 待发的图片，按添加顺序显示在输入框上方 */
	attachments?: readonly ComposerAttachment[];
	/** 待发的结构化上下文引用，显示在输入框上方 */
	refs?: readonly ContextRef[];
	/** 移除一条结构化上下文引用 */
	onRemoveRef?: ((index: number) => void) | undefined;
	/** 打开系统的选图窗口 */
	onPickImages?: (() => void) | undefined;
	/** 打开系统选文件窗口并返回待引用的路径列表 */
	onPickFiles?: (() => Promise<readonly string[]> | readonly string[]) | undefined;
	/** 从拖入的本地文件对象解析出待引用的路径（本地会话由桌面宿主提供） */
	resolveDroppedFilePaths?: ((files: readonly File[]) => readonly string[]) | undefined;
	/** 含空白符路径无法走内联 `@path` 时退回结构化 FileRef */
	onAddFileRef?: ((path: string) => void) | undefined;
	/** 加入一批图片：粘贴与拖拽都走这里 */
	onAddImages?: ((files: readonly File[]) => void) | undefined;
	/** 当前模型能否接收图片；不能时选图项置灰，拖拽与粘贴也不接 */
	canAddImages?: boolean;
	/** 当前会话能否添加本地文件引用；远程会话或无本地文件系统时禁用添加文件并忽略拖入非图片文件 */
	canAddFiles?: boolean;
	/** 移除一张待发图片 */
	onRemoveAttachment?: ((id: string) => void) | undefined;
	/** 有图片没被收下时给出的事实，例如文件名与大小上限 */
	attachmentNotice?: string | undefined;
	/** 关掉图片附加提示 */
	onDismissAttachmentNotice?: (() => void) | undefined;
	/** 停止运行 */
	onStop: () => void;
	/** 对话此刻的状态 */
	activity: ChatActivity;
	/** 当前模型 */
	model: ModelInfo | undefined;
	/** 当前思考档位 */
	thinkingLevel: ThinkingLevel | undefined;
	/** 当前模型可选的档位 */
	thinkingLevels?: readonly ThinkingLevel[];
	/** 可选模型，按提供方分组展示；缺省时模型芯片只展示 */
	models?: readonly ModelInfo[];
	/** 提供方是否已配置凭证，键为提供方 id */
	providerAuth?: Readonly<Record<string, boolean>>;
	/** 切换当前会话的模型 */
	onModelChange?: (model: ModelInfo) => void;
	/** 切换当前会话的思考档位 */
	onThinkingLevelChange?: (level: ThinkingLevel) => void;
	/** 发送键位：true 表示 Shift+回车发送 */
	shiftEnterToSend?: boolean;
	/** 现在能不能发送：断开、只读、压缩中、停止中等情况下给出 true，按钮禁用，不额外显示说明 */
	isBlocked?: boolean | undefined;
	/**
	 * 有一条发送已经发出、还没被主机确认（或在编码图片）。
	 */
	isSending?: boolean | undefined;
	/** 是否允许停止；连接断开或只读时为 false。 */
	canStop?: boolean;
	/** 上下文用量，未估算出来时为空 */
	contextUsage?: ContextUsage | undefined;
	/** 按需加载当前活动分支的上下文明细 */
	onLoadContextDetails?: (() => Promise<ContextBreakdown>) | undefined;
	/** 全会话累计统计（含已被压缩掉的历史） */
	sessionStats?: SessionStats | undefined;
	/** 已加载的消息列表，用于在 UI 层计算 tok/s 速度 */
	sessionMessages?: readonly Message[];
	/** 流式输出中的字符总量，用于实时估算生成速度 */
	streamingChars?: number;
	/** 是否正在压缩上下文 */
	isCompacting?: boolean;
	/** 能否手动压缩，这一轮在跑时不能 */
	canCompact?: boolean;
	/** 手动压缩上下文 */
	onCompact?: () => void;
	/** 输入区可以触发的命令 */
	commands?: readonly SlashCommand[];
	/** 选中一条界面自己处理的命令 */
	onRunCommand?: (command: SlashCommand, args: string) => void;
	/** 输入区的命令式句柄 */
	ref?: Ref<ComposerHandle>;
	/** 可 `@` 引用的文件：项目根下的相对路径。空列表时 `@` 不弹菜单 */
	mentionFiles?: readonly string[];
	/** `@` 菜单打开时重新拉取工作区文件清单 */
	onRefreshMentionFiles?: (() => void) | undefined;
	/** 按相对目录前缀动态列举目录项（支持 `@../` 访问上级目录） */
	onListMentionDirectory?: ((dirPrefix: string) => Promise<readonly MentionDirEntry[]>) | undefined;
	/** 当前工作区根目录，用于将文件引用展示路径折算为项目相对路径 */
	cwd?: string | undefined;
	/** 当前草稿的键（会话文件）：撤销栈按它分开 */
	draftKey?: string;
	/** 点 `@文件` 胶囊要打开的文件；给了它胶囊才带可点的样子 */
	onOpenMentionFile?: ((filePath: string) => void) | undefined;
	/** 当前会话里用户发过的文字，从旧到新：`↑`/`↓` 按它回溯 */
	sentHistory?: readonly string[];
	/** 当前会话代理后端支持的能力集合，缺省按 Pi 完整能力 */
	capabilities?: AgentCapabilities;
	/** ACP 会话模式状态 */
	acpMode?: AcpModeState;
	/** ACP 动态配置项 */
	acpConfigOptions?: readonly AcpConfigOption[];
	/** 切换 ACP 会话模式 */
	onAcpModeChange?: (modeId: string) => void;
	/** 修改 ACP 动态配置项 */
	onAcpConfigOptionChange?: (configId: string, value: string) => void;
	/** 是否显示右下角的会话速度与上下文窗口芯片，默认显示 */
	showStatusChips?: boolean;
}

export function Composer({
	value,
	mentions,
	onChange,
	onDraftChange,
	onEnsureInlineFileRef,
	onSend,
	onStop,
	attachments = [],
	refs = [],
	onRemoveRef,
	onPickImages,
	onPickFiles,
	resolveDroppedFilePaths,
	onAddFileRef,
	onAddImages,
	canAddImages = true,
	canAddFiles = onPickFiles !== undefined || resolveDroppedFilePaths !== undefined,
	onRemoveAttachment,
	attachmentNotice,
	onDismissAttachmentNotice,
	activity,
	model,
	thinkingLevel,
	thinkingLevels,
	models,
	providerAuth,
	onModelChange,
	onThinkingLevelChange,
	shiftEnterToSend = false,
	isBlocked,
	isSending = false,
	canStop = activity === "running",
	contextUsage,
	onLoadContextDetails,
	sessionStats,
	sessionMessages = [],
	streamingChars = 0,
	isCompacting = false,
	canCompact = true,
	onCompact,
	commands,
	onRunCommand,
	ref,
	mentionFiles,
	onRefreshMentionFiles,
	onListMentionDirectory,
	cwd,
	draftKey,
	onOpenMentionFile,
	sentHistory,
	capabilities,
	acpMode,
	acpConfigOptions,
	onAcpModeChange,
	onAcpConfigOptionChange,
	showStatusChips = true,
}: ComposerProps) {
	const { t } = useI18n();
	const tip = useHoverTip();
	const caps = capabilities ?? PI_AGENT_CAPABILITIES;
	const canQueueWhileRunning = caps.supportsSteering || caps.supportsFollowUp;
	const isQueuing = activity === "running" && canQueueWhileRunning;

	// 正文、图片或可见顶部引用有其一即可发送；正在确认上一次发送时锁住
	const hasVisibleRefs = refs.some((item) => item.placement !== "inline");
	const canSend =
		isBlocked !== true &&
		!isSending &&
		(value.trim().length > 0 || attachments.length > 0 || hasVisibleRefs) &&
		(activity === "idle" || isQueuing);
	const showsStop = activity !== "idle" && !canSend && !isSending;

	const [openMenu, setOpenMenu] = useState<string | undefined>(undefined);
	const [compactStatus, setCompactStatus] = useState(false);
	const compactStatusRef = useRef(false);
	compactStatusRef.current = compactStatus;
	const boxRef = useRef<HTMLDivElement>(null);
	const rowRef = useRef<HTMLDivElement>(null);
	const editorHandle = useRef<ComposerHandle | null>(null);
	const handleRef = useCallback(
		(handle: ComposerHandle | null) => {
			editorHandle.current = handle;
			if (typeof ref === "function") {
				ref(handle);
			} else if (ref !== null && ref !== undefined) {
				ref.current = handle;
			}
		},
		[ref],
	);
	const modelRef = useDismiss(openMenu === "model", () => setOpenMenu(undefined));
	const levelRef = useDismiss(openMenu === "level", () => setOpenMenu(undefined));

	const sendsOnEnter = !shiftEnterToSend;
	const effectiveCanAddImages = canAddImages && caps.supportsImages;
	const acceptsImages = onAddImages !== undefined && effectiveCanAddImages;
	const acceptsDroppedFiles = canAddFiles && resolveDroppedFilePaths !== undefined;

	const insertFilePaths = useCallback(
		(paths: readonly string[]) => {
			for (const rawPath of paths) {
				const path = rawPath.trim();
				if (path.length === 0) {
					continue;
				}
				// 本地选文件与系统拖入文件接入结构化 FileRef 芯片，保证输入区、草稿恢复与发送气泡都有胶囊 UI
				if (onAddFileRef !== undefined) {
					onAddFileRef(path);
				} else {
					editorHandle.current?.insertMention(path);
				}
			}
		},
		[onAddFileRef],
	);

	const { isDropping, onDragOver, onDragLeave, onDrop, onPaste } = useComposerDrop({
		acceptsImages,
		acceptsDroppedFiles,
		resolveDroppedFilePaths: resolveDroppedFilePaths ?? (() => []),
		onAddImages,
		insertFilePaths,
		editorHandle,
	});

	// biome-ignore lint/correctness/useExhaustiveDependencies: 模型、思考档位或 ACP 模式变化会改变左侧自然宽度，需重新测量状态文字是否可安全展开
	useLayoutEffect(() => {
		const row = rowRef.current;
		if (!showStatusChips || row === null) {
			if (compactStatusRef.current) {
				compactStatusRef.current = false;
				setCompactStatus(false);
			}
			return;
		}
		const evaluate = (): void => {
			const next = measureComposerStatusCompact(row, compactStatusRef.current);
			if (next !== compactStatusRef.current) {
				compactStatusRef.current = next;
				setCompactStatus(next);
			}
		};
		evaluate();
		if (typeof ResizeObserver === "undefined") {
			return;
		}
		const observer = new ResizeObserver(evaluate);
		observer.observe(row);
		return () => observer.disconnect();
	}, [showStatusChips, model?.id, model?.name, thinkingLevel, acpMode, acpConfigOptions, activity]);

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: 拖拽与粘贴是浏览器原生行为，这块只做事件委托，不承担键盘操作
		<div
			ref={boxRef}
			className={isDropping ? "composer is-drop" : "composer"}
			onDragOver={onDragOver}
			onDragLeave={onDragLeave}
			onDrop={onDrop}
			onPaste={onPaste}
		>
			<ComposerAttachments
				attachments={attachments}
				onRemove={onRemoveAttachment}
				notice={attachmentNotice}
				onDismissNotice={onDismissAttachmentNotice}
			/>
			<ContextRefChips refs={refs} cwd={cwd} onRemove={onRemoveRef} />
			<div className="composer-input">
				<ComposerEditor
					handleRef={handleRef}
					mentionFiles={mentionFiles}
					onRefreshMentionFiles={onRefreshMentionFiles}
					onListMentionDirectory={onListMentionDirectory}
					cwd={cwd}
					refs={refs}
					mentions={mentions}
					commands={commands}
					onRunCommand={onRunCommand}
					draftKey={draftKey}
					onOpenMentionFile={onOpenMentionFile}
					sentHistory={sentHistory}
					menuContainerRef={boxRef}
					value={value}
					placeholder={
						isQueuing
							? t("composer.queuedPlaceholder")
							: sendsOnEnter
								? t("composer.sendPlaceholder")
								: t("composer.shiftEnterPlaceholder")
					}
					onChange={onChange}
					onDraftChange={onDraftChange}
					onEnsureInlineFileRef={onEnsureInlineFileRef}
					routes={{ canSend, shiftEnterToSend, onSend }}
				/>
			</div>
			<div className="composer-row" ref={rowRef} data-compact-status={compactStatus ? "true" : undefined}>
				<div className="composer-tools">
					<ComposerAttachMenu
						isOpen={openMenu === "attach"}
						onToggle={() => setOpenMenu(openMenu === "attach" ? undefined : "attach")}
						onClose={() => setOpenMenu(undefined)}
						canAddImages={effectiveCanAddImages}
						onPickImages={onPickImages}
						canAddFiles={canAddFiles}
						onPickFiles={onPickFiles}
						onInsertFilePaths={insertFilePaths}
					/>

					{caps.configStyle === "acp" ? (
						<AcpConfigChips
							openMenuId={openMenu}
							onToggleMenu={setOpenMenu}
							acpMode={acpMode}
							acpConfigOptions={acpConfigOptions}
							onAcpModeChange={onAcpModeChange}
							onAcpConfigOptionChange={onAcpConfigOptionChange}
						/>
					) : (
						<ComposerModelBar
							model={model}
							thinkingLevel={thinkingLevel}
							thinkingLevels={thinkingLevels}
							models={models}
							providerAuth={providerAuth}
							onModelChange={onModelChange}
							onThinkingLevelChange={onThinkingLevelChange}
							openMenu={openMenu}
							onToggleMenu={setOpenMenu}
							modelRef={modelRef}
							levelRef={levelRef}
						/>
					)}
				</div>

				<ComposerOverflowMenu
					isOpen={openMenu === "overflow"}
					onToggle={() => setOpenMenu(openMenu === "overflow" ? undefined : "overflow")}
					onClose={() => setOpenMenu(undefined)}
					canAddImages={effectiveCanAddImages}
					onPickImages={onPickImages}
					canAddFiles={canAddFiles}
					onPickFiles={onPickFiles}
					onInsertFilePaths={insertFilePaths}
					isAcp={caps.configStyle === "acp"}
					model={model}
					models={models}
					providerAuth={providerAuth}
					onModelChange={onModelChange}
					thinkingLevel={thinkingLevel}
					thinkingLevels={thinkingLevels}
					onThinkingLevelChange={onThinkingLevelChange}
					acpMode={acpMode}
					acpConfigOptions={acpConfigOptions}
					onAcpModeChange={onAcpModeChange}
					onAcpConfigOptionChange={onAcpConfigOptionChange}
				/>

				<span className="composer-send">
					{showStatusChips ? (
						<ComposerStatusBar
							openMenu={openMenu}
							onToggleMenu={setOpenMenu}
							draftKey={draftKey}
							activity={activity}
							sessionMessages={sessionMessages}
							streamingChars={streamingChars}
							sessionStats={sessionStats}
							showContextBreakdown={caps.hasContextBreakdown || caps.canCompact || contextUsage !== undefined}
							contextUsage={contextUsage}
							onLoadContextDetails={onLoadContextDetails}
							isCompacting={isCompacting}
							canCompact={canCompact}
							onCompact={onCompact}
						/>
					) : null}
					{showsStop ? (
						<IconButton
							variant="primary"
							size="md"
							radius="pill"
							className="is-stop"
							onClick={onStop}
							disabled={!canStop || activity === "stopping"}
							aria-label={activity === "stopping" ? t("composer.stopping") : t("composer.stop")}
							{...tip.handlers(activity === "stopping" ? t("composer.stopping") : t("composer.stopTurn"))}
						>
							<StopIcon size={ICON_SIZE.lg} />
						</IconButton>
					) : (
						<IconButton
							variant="primary"
							size="md"
							radius="pill"
							aria-label={isQueuing ? t("composer.queue") : t("composer.send")}
							{...tip.handlers(isQueuing ? t("composer.insertTurn") : undefined)}
							onClick={onSend}
							disabled={!canSend}
						>
							<SendIcon size={ICON_SIZE.lg} />
						</IconButton>
					)}
				</span>
			</div>
			{tip.render()}
		</div>
	);
}
