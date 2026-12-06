/**
 * 输入区契约类型与本地内置 Slash 命令分派。
 *
 * 将命令分发规则与接口定义放在独立模块，便于 `useComposer` 聚焦草稿编排、发送闸门
 * 与状态回收。
 */
import type { ChatSessionHandle, HostHandshake, MessageImage, SessionView } from "@facet/client-core";
import type { ContextRef, ImageBlock, SlashCommand, TextMention, ThinkingLevel } from "@facet/protocol";
import type { useI18n } from "@facet/ui";
import type { ScopedStorage } from "../local-storage.ts";
import type { DraftImage } from "./useComposerImages.ts";
import type { SessionErrorNotice } from "./useSessionLifecycle.ts";

export interface ComposerOptions {
	/** 会话客户端 */
	client: ChatSessionHandle;
	/** 当前会话视图 */
	session: SessionView | undefined;
	/** 当前会话标识，取命令清单用 */
	openedSessionId: string | undefined;
	/** 当前会话文件，草稿按它分开存 */
	activeFile: string | undefined;
	/** 对话此刻的状态，决定发送是插话还是普通发送 */
	activity: "idle" | "running" | "compacting" | "stopping";
	/** 握手结果，扩展编辑器的草稿按主机分开存 */
	host: HostHandshake | undefined;
	/** 按主机隔离的持久化存储，避免各主机草稿混在一起 */
	storage?: ScopedStorage;
	/** 会话操作的结果摆在这里 */
	setSessionError: (notice: SessionErrorNotice | undefined) => void;
	/** 跑一次会话切换类操作，来自会话域 */
	runSessionAction: (
		action: () => Promise<string | undefined>,
		onDone?: (file: string | undefined) => void,
	) => void;
	/** 会话改名后重取清单 */
	refreshSessions: () => Promise<unknown>;
}

export interface Composer {
	draftKey: string;
	draft: string;
	draftMentions: readonly TextMention[];
	pendingImages: readonly DraftImage[];
	pendingRefs: readonly ContextRef[];
	isSending: boolean;
	imageNotice: string | undefined;
	dismissImageNotice: () => void;
	commands: readonly SlashCommand[];
	updateDraft: (change: string | ((current: string) => string)) => void;
	updateDraftContent: (text: string, mentions: readonly TextMention[]) => void;
	send: () => void;
	demoteSteering: () => void;
	promoteFollowUp: (index: number) => void;
	editFollowUp: (index: number) => void;
	removeFollowUp: (index: number) => void;
	setAcpMode: (modeId: string) => void;
	setAcpConfigOption: (configId: string, value: string) => void;
	addImages: (files: readonly File[]) => void;
	addCapturedImage: (input: { id: string; name: string; mimeType: string; data: string }) => void;
	pickImages: () => void;
	removeImage: (id: string) => void;
	addRef: (ref: ContextRef) => void;
	ensureInlineFileRef: (filePath: string) => ContextRef;
	removeRef: (index: number) => void;
	runFacetCommand: (name: string, args: string) => boolean;
	revertTo: (
		entryId: string,
		text: string,
		images: readonly MessageImage[],
		refs?: readonly ContextRef[],
		mentions?: readonly TextMention[],
	) => void;
	retryTurn: (
		entryId: string,
		text: string,
		images: readonly MessageImage[],
		refs?: readonly ContextRef[],
		mentions?: readonly TextMention[],
	) => void;
	forgetDraft: (file: string) => void;
	peekPendingRefs: (activeMentions?: readonly TextMention[]) => ContextRef[];
	encodePendingImages: (items: readonly DraftImage[]) => Promise<ImageBlock[]>;
	takePendingImages: () => Promise<ImageBlock[]>;
	takePendingRefs: (activeMentions?: readonly TextMention[]) => ContextRef[];
}

export interface ExecuteFacetCommandInput {
	readonly name: string;
	readonly args: string;
	readonly client: ChatSessionHandle;
	readonly activeFile: string | undefined;
	readonly availableThinkingLevels: readonly ThinkingLevel[];
	readonly setSessionError: (notice: SessionErrorNotice | undefined) => void;
	readonly refreshSessions: () => Promise<unknown>;
	readonly t: ReturnType<typeof useI18n>["t"];
}

/** 分派仅在桌面客户端处理的内置 Slash 命令（`/compact`、`/model`、`/thinking`、`/name`）。 */
export function executeFacetCommand(input: ExecuteFacetCommandInput): boolean {
	const { name, args, client, activeFile, availableThinkingLevels, setSessionError, refreshSessions, t } =
		input;
	if (name === "compact") {
		client.compact();
		return true;
	}
	if (name === "model") {
		const [provider, id] = args.split("/");
		if (provider === undefined || id === undefined || provider.length === 0 || id.length === 0) {
			setSessionError({ message: t("app.usageModel"), retry: () => {} });
			return true;
		}
		client.setModel({ provider, id });
		return true;
	}
	if (name === "thinking") {
		const level = args as ThinkingLevel;
		if (!availableThinkingLevels.includes(level)) {
			setSessionError({
				message:
					availableThinkingLevels.length === 0
						? t("app.noThinkingLevels")
						: t("app.availableLevels", { levels: availableThinkingLevels.join(" / ") }),
				retry: () => {},
			});
			return true;
		}
		client.setThinkingLevel(level);
		return true;
	}
	if (name === "name") {
		if (client.renameSession === undefined) {
			return false;
		}
		if (args.length === 0) {
			setSessionError({ message: t("app.usageName"), retry: () => {} });
			return true;
		}
		void client.renameSession(activeFile ?? "", args).then(
			() => void refreshSessions(),
			(error: unknown) => setSessionError({ message: String(error), retry: () => {} }),
		);
		return true;
	}
	return false;
}

/** 计算输入区是否因连接、权限、初始化、阻塞弹窗或凭证缺失而被禁止发送的输入参数。 */
export interface ComposerBlockedInput {
	readonly isOnline: boolean;
	readonly isViewer: boolean;
	readonly activity: "idle" | "running" | "compacting" | "stopping";
	readonly isDirectoryMissing: boolean;
	readonly sessionView: SessionView | undefined;
	readonly providerAuth: Readonly<Record<string, boolean>>;
	readonly configStyle: "pi" | "acp";
	readonly isExtensionCommand: boolean;
}

/**
 * 判断输入区此刻是否应当阻断新发送（主聊天区与旁路问答共用同一套闸门规则）。
 */
export function isComposerBlocked(input: ComposerBlockedInput): boolean {
	const {
		isOnline,
		isViewer,
		activity,
		isDirectoryMissing,
		sessionView,
		providerAuth,
		configStyle,
		isExtensionCommand,
	} = input;
	return (
		!isOnline ||
		isViewer ||
		activity === "compacting" ||
		activity === "stopping" ||
		isDirectoryMissing ||
		(sessionView !== undefined && sessionView.state.initialization.kind !== "ready") ||
		(sessionView?.state.extensionUi.prompts.length ?? 0) > 0 ||
		(configStyle === "pi" &&
			!isExtensionCommand &&
			(sessionView?.state.model === undefined || providerAuth[sessionView.state.model.provider] === false))
	);
}
