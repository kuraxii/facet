/**
 * 右栏的旁路问答。
 *
 * 与主聊天区共享完整的会话交互栈（`useTranscript`、`useComposer`、`useNoticeBridge` 与
 * `ChatArea`）：支持流式排队/Steering、插件交互卡片（含 `ask_user_question`）、模型与凭证选择、
 * 附件与 `@` 引用、`/` 命令、快捷键与错误提示。
 *
 * 生命周期由服务端 `SessionHub` 按主会话唯一托管：
 * - 多端或刷新接入同一主会话时，通过服务端幂等返回并同步到同一个 `sideSessionId`；
 * - 切走主会话、折叠右栏或本端退出只做本地 `detach`，不销毁服务端旁路；
 * - 用户点击关闭标签、或主会话被删除/归档时由服务端销毁并经 `session/sideSessionChanged` 同步收起所有端。
 */
import { chatActivity, type SideSessionClient } from "@facet/client-core";
import type { InputSettings } from "@facet/protocol";
import {
	Button,
	type ComposerHandle,
	capabilitiesOf,
	type MentionDirEntry,
	parseCommand,
	type QuoteSelectionInput,
	useI18n,
} from "@facet/ui";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { isComposerBlocked } from "../../hooks/composer-commands.ts";
import { useComposer } from "../../hooks/useComposer.ts";
import type { HostConnection } from "../../hooks/useHostConnection.ts";
import { useNoticeBridge } from "../../hooks/useNoticeBridge.ts";
import type { SessionErrorNotice } from "../../hooks/useSessionLifecycle.ts";
import { useTranscript } from "../../hooks/useTranscript.ts";
import { useHostRuntime } from "../../host-context.tsx";
import type { ScopedStorage } from "../../local-storage.ts";
import { appendQuoteToComposer } from "../../selection-quote.ts";
import { useToast } from "../../toast-provider.tsx";
import { ChatArea } from "../chat-area.tsx";

/** 旁路会话专属的内存草稿存储，避免写入 `localStorage` 并在对象释放后自动回收。 */
const ephemeralStorages = new WeakMap<SideSessionClient, ScopedStorage>();

function memoryStorageFor(client: SideSessionClient): ScopedStorage {
	let existing = ephemeralStorages.get(client);
	if (existing !== undefined) {
		return existing;
	}
	const store = new Map<string, string>();
	existing = {
		getItem: (key) => store.get(key) ?? null,
		setItem: (key, value) => {
			store.set(key, value);
		},
		removeItem: (key) => {
			store.delete(key);
		},
	};
	ephemeralStorages.set(client, existing);
	return existing;
}

export interface SideQuestionTabProps {
	/** 连接域 */
	readonly host: HostConnection;
	/** 当前主会话服务端标识 */
	readonly openedSessionId: string | undefined;
	/** 服务端当前主会话挂着的活跃旁路会话标识 */
	readonly serverSideSessionId: string | undefined;
	/** 当前主会话工作目录 */
	readonly sessionCwd: string | undefined;
	/** 是否允许使用旁路问答（仅已打开的 Pi 会话允许） */
	readonly canUseSideQuestion: boolean;
	/** 当其它端或服务端已销毁该旁路会话时收起本地标签 */
	readonly onServerClosed: () => void;
	/** 复制文本到剪贴板 */
	readonly copyText: (text: string) => void;
	/** 可 `@` 引用的项目文件 */
	readonly mentionFiles: readonly string[];
	/** `@` 菜单打开时重新拉取工作区文件清单 */
	readonly onRefreshMentionFiles?: (() => void) | undefined;
	/** 按相对目录前缀动态列举目录项（支持 `@../` 上级目录补全） */
	readonly onListMentionDirectory?: ((dirPrefix: string) => Promise<readonly MentionDirEntry[]>) | undefined;
	/** 点 `@文件` 胶囊打开右侧文件页 */
	readonly onOpenMentionFile: (filePath: string) => void;
	/** 本机输入发送键位设置 */
	readonly localInput: InputSettings;
	/** 是否允许添加本地文件引用 */
	readonly canAddFiles: boolean;
	/** 选文件弹窗 */
	readonly onPickFiles: () => Promise<readonly string[]>;
	/** 拖入本地文件时解析路径 */
	readonly resolveDroppedFilePaths: ((files: readonly File[]) => readonly string[]) | undefined;
	/** 注册旁路问答容器内文本引用的投递处理函数 */
	readonly onRegisterSideQuote?:
		| ((handler: ((quote: QuoteSelectionInput) => void) | undefined) => void)
		| undefined;
}

interface SideQuestionReadyProps
	extends Omit<SideQuestionTabProps, "canUseSideQuestion" | "serverSideSessionId" | "onServerClosed"> {
	readonly sideClient: SideSessionClient;
}

/**
 * 已就绪的旁路问答视图：直接复用 `ChatArea` 呈现完整聊天交互。
 */
function SideQuestionReady(props: SideQuestionReadyProps): ReactNode {
	const {
		sideClient,
		host,
		openedSessionId,
		sessionCwd,
		copyText,
		mentionFiles,
		onRefreshMentionFiles,
		onListMentionDirectory,
		onOpenMentionFile,
		localInput,
		canAddFiles,
		onPickFiles,
		resolveDroppedFilePaths,
		onRegisterSideQuote,
	} = props;
	const { t } = useI18n();
	const toast = useToast();
	useSyncExternalStore(
		(listener) => sideClient.store.subscribe(listener),
		() => sideClient.store.getVersion(),
	);

	const sessionView = sideClient.sessionView();
	const chat = sideClient.chatView();
	const sideSessionId = sideClient.current?.sessionId;
	// 按主会话 + 旁路会话生成内存草稿键，隔离不同会话也不碰撞主栏滚动持久化键
	const sideFile =
		openedSessionId !== undefined && sideSessionId !== undefined
			? `${openedSessionId}#side:${sideSessionId}`
			: sideSessionId;
	const storage = useMemo(() => memoryStorageFor(sideClient), [sideClient]);
	const [sideError, setSideError] = useState<SessionErrorNotice | undefined>(undefined);
	const composerInput = useRef<ComposerHandle | null>(null);

	useNoticeBridge({ chat, session: sessionView, sessionId: sideSessionId, show: toast.show });

	const transcript = useTranscript({
		client: sideClient,
		chat,
		activeFile: sideFile,
		openedSessionId: sideSessionId,
	});
	const activity = chatActivity(sessionView);
	const composer = useComposer({
		client: sideClient,
		session: sessionView,
		openedSessionId: sideSessionId,
		activeFile: sideFile,
		activity,
		host: host.host,
		storage,
		setSessionError: setSideError,
		runSessionAction: (action, onDone) => {
			void action().then(onDone);
		},
		refreshSessions: async () => undefined,
		onWillSend: () => transcript.scrollToBottom("smooth"),
	});

	const quoteIntoSide = useCallback(
		(quote: QuoteSelectionInput): void => {
			appendQuoteToComposer(composer, composerInput, quote);
		},
		[composer],
	);

	useEffect(() => {
		if (onRegisterSideQuote === undefined) {
			return;
		}
		onRegisterSideQuote(quoteIntoSide);
		return () => {
			onRegisterSideQuote(undefined);
		};
	}, [onRegisterSideQuote, quoteIntoSide]);

	if (sessionView === undefined) {
		return <div className="side-question" data-quote-composer="side" />;
	}

	const capabilities = capabilitiesOf(sessionView.state.capabilities);
	const draftCommand = parseCommand(composer.draft.trim());
	const isExtensionCommand =
		draftCommand !== undefined &&
		composer.commands.some((item) => item.source === "extension" && item.name === draftCommand.name);
	const isBlocked = isComposerBlocked({
		isOnline: host.isOnline,
		isViewer: host.host?.role === "viewer",
		activity,
		isDirectoryMissing: false,
		sessionView,
		providerAuth: host.catalog.auth,
		configStyle: capabilities.configStyle,
		isExtensionCommand,
	});
	const queued = sessionView.state.queued;
	const errorBar =
		sideError === undefined ? null : (
			<div className="session-error">
				<span className="session-error-text">{sideError.message}</span>
				<Button variant="secondary" size="md" onClick={() => setSideError(undefined)}>
					{t("common.close")}
				</Button>
			</div>
		);

	return (
		<div className="side-question" data-quote-composer="side">
			<ChatArea
				host={host}
				client={sideClient}
				composer={composer}
				transcript={transcript}
				sessionView={sessionView}
				chat={chat}
				openedSessionId={sideSessionId}
				activity={activity}
				sessionCwd={sessionCwd}
				canFork={false}
				showOutline={false}
				canRetry={false}
				emptyTitle={t("panel.sideQuestion")}
				isBlocked={isBlocked}
				queued={queued}
				errorBar={errorBar}
				copyText={copyText}
				composerInput={composerInput}
				mentionFiles={mentionFiles}
				onRefreshMentionFiles={onRefreshMentionFiles}
				onListMentionDirectory={onListMentionDirectory}
				onOpenMentionFile={onOpenMentionFile}
				localInput={localInput}
				canAddFiles={canAddFiles}
				onPickFiles={onPickFiles}
				resolveDroppedFilePaths={resolveDroppedFilePaths}
			/>
		</div>
	);
}

/** 旁路问答工作区页：向服务端认领当前主会话关联的旁路实例并保持多端同步。 */
export function SideQuestionTab(props: SideQuestionTabProps): ReactNode {
	const { canUseSideQuestion, openedSessionId, serverSideSessionId, onServerClosed, ...rest } = props;
	const { t } = useI18n();
	const runtime = useHostRuntime();
	useSyncExternalStore(
		(listener) => runtime.sideSessions.subscribe(listener),
		() => runtime.sideSessions.getVersion(),
	);
	const sideEntry = runtime.sideSessions.get(openedSessionId);
	const prevRef = useRef<{ parentId: string | undefined; sideId: string | undefined }>({
		parentId: openedSessionId,
		sideId: serverSideSessionId,
	});

	useEffect(() => {
		const prev = prevRef.current;
		prevRef.current = { parentId: openedSessionId, sideId: serverSideSessionId };
		if (!canUseSideQuestion || openedSessionId === undefined) {
			return;
		}
		// 其它端主动关掉、或后台切走期间服务端已清理/归档该旁路时，只本地退订并同步收起标签，避免误重建
		const closedLive =
			prev.parentId === openedSessionId && prev.sideId !== undefined && serverSideSessionId === undefined;
		const closedWhileAway =
			prev.parentId !== openedSessionId && sideEntry?.status === "ready" && serverSideSessionId === undefined;
		if (closedLive || closedWhileAway) {
			runtime.sideSessions.syncFromParent(openedSessionId, undefined);
			onServerClosed();
			return;
		}
		if (serverSideSessionId !== undefined && sideEntry?.status === "ready") {
			runtime.sideSessions.syncFromParent(openedSessionId, serverSideSessionId);
		}
		if (sideEntry === undefined) {
			runtime.sideSessions.ensure(openedSessionId, serverSideSessionId);
		}
	}, [
		canUseSideQuestion,
		onServerClosed,
		openedSessionId,
		runtime.sideSessions,
		serverSideSessionId,
		sideEntry,
	]);

	if (!canUseSideQuestion) {
		return <div className="side-question" />;
	}
	if (sideEntry?.status === "error") {
		return (
			<div className="side-question">
				<div className="empty-wrap">
					<div className="session-error">
						<span className="session-error-text">{sideEntry.error}</span>
						{openedSessionId !== undefined ? (
							<Button
								variant="secondary"
								size="md"
								onClick={() => runtime.sideSessions.retry(openedSessionId)}
							>
								{t("common.retry")}
							</Button>
						) : null}
					</div>
				</div>
			</div>
		);
	}
	if (sideEntry?.status !== "ready" || sideEntry.client === undefined) {
		return <div className="side-question" aria-busy="true" />;
	}
	return <SideQuestionReady {...rest} openedSessionId={openedSessionId} sideClient={sideEntry.client} />;
}
