/**
 * 右栏的旁路问答。
 *
 * 与主聊天区共享完整的会话交互栈（`useTranscript`、`useComposer`、`useNoticeBridge` 与
 * `ChatArea`）：支持流式排队/Steering、插件交互卡片（含 `ask_user_question`）、模型与凭证选择、
 * 附件与 `@` 引用、`/` 命令、快捷键与错误提示。唯一区别是底层绑定 `HostRuntime.sideSessions`
 * 托管的隔离内存 `SideSessionClient`，历史只从继承点之后加载（起始为空视图），草稿仅存内存。
 *
 * 切到别的右栏标签、折叠右栏或在主会话 A/B 间切换都保留它；只有点击关闭该标签、主会话被回收或
 * 整台主机断开时才销毁并释放服务端会话（设计见 `docs/side-question.md`）。
 */
import { chatActivity, type SideSessionClient } from "@facet/client-core";
import type { InputSettings } from "@facet/protocol";
import { Button, type ComposerHandle, capabilitiesOf, parseCommand, useI18n } from "@facet/ui";
import { type ReactNode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { isComposerBlocked } from "../../hooks/composer-commands.ts";
import { useComposer } from "../../hooks/useComposer.ts";
import type { HostConnection } from "../../hooks/useHostConnection.ts";
import { useNoticeBridge } from "../../hooks/useNoticeBridge.ts";
import type { SessionErrorNotice } from "../../hooks/useSessionLifecycle.ts";
import { useTranscript } from "../../hooks/useTranscript.ts";
import { useHostRuntime } from "../../host-context.tsx";
import type { ScopedStorage } from "../../local-storage.ts";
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
	/** 当前激活主会话对应的池索引键（即 `session.activeFile`） */
	readonly sessionKey: string | undefined;
	/** 当前主会话服务端标识 */
	readonly openedSessionId: string | undefined;
	/** 当前主会话工作目录 */
	readonly sessionCwd: string | undefined;
	/** 是否允许使用旁路问答（仅已打开的 Pi 会话允许） */
	readonly canUseSideQuestion: boolean;
	/** 复制文本到剪贴板 */
	readonly copyText: (text: string) => void;
	/** 可 `@` 引用的项目文件 */
	readonly mentionFiles: readonly string[];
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
}

interface SideQuestionReadyProps
	extends Omit<SideQuestionTabProps, "canUseSideQuestion" | "openedSessionId"> {
	readonly sideClient: SideSessionClient;
}

/**
 * 已就绪的旁路问答视图：直接复用 `ChatArea` 呈现完整聊天交互。
 */
function SideQuestionReady(props: SideQuestionReadyProps): ReactNode {
	const {
		sideClient,
		host,
		sessionKey,
		sessionCwd,
		copyText,
		mentionFiles,
		onOpenMentionFile,
		localInput,
		canAddFiles,
		onPickFiles,
		resolveDroppedFilePaths,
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
	// 给每个旁路会话单独编一个逻辑键，既在内存中隔离各主会话草稿，也不与主栏滚动键撞车
	const sideFile =
		sessionKey !== undefined && sideSessionId !== undefined
			? `${sessionKey}#side:${sideSessionId}`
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
	});

	if (sessionView === undefined) {
		return <div className="side-question" />;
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
		<div className="side-question">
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
				onOpenMentionFile={onOpenMentionFile}
				localInput={localInput}
				canAddFiles={canAddFiles}
				onPickFiles={onPickFiles}
				resolveDroppedFilePaths={resolveDroppedFilePaths}
			/>
		</div>
	);
}

/** 旁路问答工作区页：从宿主旁路池认领并渲染对应主会话的旁路实例。 */
export function SideQuestionTab(props: SideQuestionTabProps): ReactNode {
	const { canUseSideQuestion, sessionKey, openedSessionId, ...rest } = props;
	const { t } = useI18n();
	const runtime = useHostRuntime();
	useSyncExternalStore(
		(listener) => runtime.sideSessions.subscribe(listener),
		() => runtime.sideSessions.getVersion(),
	);
	const sideEntry = runtime.sideSessions.get(sessionKey);

	useEffect(() => {
		if (
			canUseSideQuestion &&
			sessionKey !== undefined &&
			openedSessionId !== undefined &&
			sideEntry === undefined
		) {
			runtime.sideSessions.ensure(sessionKey, openedSessionId);
		}
	}, [canUseSideQuestion, openedSessionId, runtime.sideSessions, sessionKey, sideEntry]);

	if (!canUseSideQuestion) {
		return <div className="side-question" />;
	}
	if (sideEntry?.status === "error") {
		return (
			<div className="side-question">
				<div className="empty-wrap">
					<div className="session-error">
						<span className="session-error-text">{sideEntry.error}</span>
						{sessionKey !== undefined && openedSessionId !== undefined ? (
							<Button
								variant="secondary"
								size="md"
								onClick={() => runtime.sideSessions.retry(sessionKey, openedSessionId)}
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
	return <SideQuestionReady {...rest} sessionKey={sessionKey} sideClient={sideEntry.client} />;
}
