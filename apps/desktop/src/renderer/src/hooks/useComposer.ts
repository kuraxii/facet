/**
 * 输入区：草稿、待发图片、结构化引用与发送协调。
 *
 * 持久化草稿与图片、引用状态各自拆在相邻模块中；本 Hook 只负责把命令处理、发送闸门、
 * 队列操作、回退/重试与中止回收编排起来。
 */
import type { MessageImage } from "@facet/client-core";
import {
	type ContextRef,
	pruneOrphanInlineRefs,
	type SlashCommand,
	type TextMention,
	trimTextWithMentions,
} from "@facet/protocol";
import { parseCommand, useI18n } from "@facet/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Composer, type ComposerOptions, executeFacetCommand } from "./composer-commands.ts";
import { NEW_DRAFT_KEY, prependDraftWithMentions } from "./composer-drafts.ts";
import { createSendGate } from "./send-gate.ts";
import { useComposerDraftState } from "./useComposerDraftState.ts";
import { useComposerImages } from "./useComposerImages.ts";
import { useComposerRefs } from "./useComposerRefs.ts";

export type { Composer, ComposerOptions } from "./composer-commands.ts";
export type { DraftImage } from "./useComposerImages.ts";

const EMPTY_MENTIONS: readonly TextMention[] = [];

export function useComposer(options: ComposerOptions): Composer {
	const {
		client,
		session,
		openedSessionId,
		activeFile,
		activity,
		host,
		storage,
		setSessionError,
		runSessionAction,
		refreshSessions,
		onWillSend,
	} = options;
	const { t } = useI18n();
	const [commands, setCommands] = useState<SlashCommand[]>([]);
	const draftKey = activeFile ?? NEW_DRAFT_KEY;

	const imagesState = useComposerImages(draftKey);
	const {
		pendingImages,
		imageNotice,
		dismissImageNotice,
		addImages,
		pickImages,
		removeImage,
		clearImages,
		restoreImages,
		forgetImages,
		takePendingImages,
		encodePendingImages,
	} = imagesState;
	const refsState = useComposerRefs(draftKey, storage);
	const {
		pendingRefs,
		addRef,
		ensureInlineFileRef,
		removeRef,
		clearRefs,
		restoreRefs,
		forgetRefs,
		takePendingRefs,
	} = refsState;
	const {
		draft,
		draftMentions,
		getLatestDraft,
		getLatestMentions,
		updateDraft,
		updateDraftContent,
		forgetDraft,
	} = useComposerDraftState({
		draftKey,
		session,
		host,
		storage,
		forgetImages,
		forgetRefs,
	});
	const queued = session?.state.queued ?? { steering: [], followUp: [] };

	/** 记下刚才发送出去的图片 id 集合与引用 id 集合，回执到达时精确核销。 */
	const sentSnapshotRef = useRef<
		| {
				readonly key: string;
				readonly imageIds?: ReadonlySet<string>;
				readonly refIds?: ReadonlySet<string>;
		  }
		| undefined
	>(undefined);

	const [encodingKeys, setEncodingKeys] = useState<ReadonlySet<string>>(() => new Set());
	const clientRef = useRef(client);
	useEffect(() => {
		clientRef.current = client;
	}, [client]);
	const onWillSendRef = useRef(onWillSend);
	onWillSendRef.current = onWillSend;
	const sendGate = useMemo(
		() =>
			createSendGate({
				hasPendingSend: () => clientRef.current.hasPendingSend(),
				onChange: setEncodingKeys,
			}),
		[],
	);

	useEffect(() => {
		if (openedSessionId === undefined || session?.state.initialization.kind !== "ready") {
			setCommands([]);
			return;
		}
		let cancelled = false;
		void client.listCommands().then(
			(list) => {
				if (!cancelled) {
					// 不支持改名的临时会话过滤 `/name`，避免下拉候选列出却无反应
					setCommands(
						client.renameSession === undefined ? list.filter((item) => item.name !== "name") : list,
					);
				}
			},
			() => {
				if (!cancelled) {
					setCommands([]);
				}
			},
		);
		return () => {
			cancelled = true;
		};
	}, [client, openedSessionId, session?.state.initialization.kind]);

	const runFacetCommand = useCallback(
		(name: string, args: string): boolean =>
			executeFacetCommand({
				name,
				args,
				client,
				activeFile,
				availableThinkingLevels: session?.state.availableThinkingLevels ?? [],
				setSessionError,
				refreshSessions,
				t,
			}),
		[activeFile, client, refreshSessions, session?.state.availableThinkingLevels, setSessionError, t],
	);

	const send = useCallback(() => {
		const ticket = sendGate.begin(draftKey);
		if (ticket === undefined) {
			return;
		}
		const trimmed = trimTextWithMentions(draft, draftMentions);
		const text = trimmed.text;
		const mentionsSnapshot = trimmed.mentions;
		const imagesSnapshot = pendingImages;
		const refsSnapshot = pruneOrphanInlineRefs(pendingRefs, mentionsSnapshot);
		if (text.length === 0 && imagesSnapshot.length === 0 && refsSnapshot.length === 0) {
			ticket.close();
			return;
		}
		// 仅纯文本输入才走客户端本地 slash 命令分派；带图或带引用时正常走回合发送
		const command =
			imagesSnapshot.length === 0 && refsSnapshot.length === 0 && mentionsSnapshot.length === 0
				? parseCommand(text)
				: undefined;
		if (
			command !== undefined &&
			commands.some((item) => item.name === command.name && item.handler === "facet")
		) {
			ticket.close();
			if (runFacetCommand(command.name, command.args)) {
				updateDraftContent("", []);
			}
			return;
		}
		const key = draftKey;
		const imageIds = imagesSnapshot.length > 0 ? new Set(imagesSnapshot.map((item) => item.id)) : undefined;
		const refIds =
			refsSnapshot.length > 0
				? new Set(refsSnapshot.map((item) => item.id).filter((id): id is string => id !== undefined))
				: undefined;
		onWillSendRef.current?.();
		void (async () => {
			try {
				const encodedImages = await encodePendingImages(imagesSnapshot);
				sentSnapshotRef.current = {
					key,
					...(imageIds === undefined ? {} : { imageIds }),
					...(refIds === undefined || refIds.size === 0 ? {} : { refIds }),
				};
				client.send(text, {
					...(activity === "running" ? { streamingBehavior: "followUp" as const } : {}),
					...(encodedImages.length === 0 ? {} : { images: encodedImages }),
					...(refsSnapshot.length === 0 ? {} : { refs: refsSnapshot }),
					...(mentionsSnapshot.length === 0 ? {} : { mentions: mentionsSnapshot }),
				});
			} finally {
				ticket.close();
			}
		})();
	}, [
		activity,
		client,
		commands,
		draft,
		draftKey,
		draftMentions,
		encodePendingImages,
		pendingImages,
		pendingRefs,
		runFacetCommand,
		sendGate,
		updateDraftContent,
	]);

	const demoteSteering = useCallback(() => client.demoteSteering(), [client]);
	const promoteFollowUp = useCallback((index: number) => client.promoteFollowUp(index), [client]);
	const removeFollowUp = useCallback((index: number) => client.removeFollowUp(index), [client]);
	const setAcpMode = useCallback((modeId: string) => client.setAcpMode(modeId), [client]);
	const setAcpConfigOption = useCallback(
		(configId: string, value: string) => client.setAcpConfigOption(configId, value),
		[client],
	);

	const editFollowUp = useCallback(
		(index: number) => {
			const text = queued.followUp[index];
			client.removeFollowUp(index);
			if (text === undefined || text.length === 0) {
				return;
			}
			const merged = prependDraftWithMentions([{ text }], draft, draftMentions);
			updateDraftContent(merged.text, merged.mentions);
		},
		[client, draft, draftMentions, queued.followUp, updateDraftContent],
	);

	useEffect(() => {
		return client.onSent((text) => {
			const currentText = getLatestDraft(draftKey);
			const clearedWholeDraft = currentText.trim() === text;
			if (clearedWholeDraft) {
				updateDraftContent("", []);
			}
			const snapshot = sentSnapshotRef.current;
			if (snapshot !== undefined) {
				sentSnapshotRef.current = undefined;
				dismissImageNotice(snapshot.key);
				if (snapshot.imageIds !== undefined) {
					clearImages(snapshot.key, snapshot.imageIds);
				}
				const activeMentions = clearedWholeDraft ? EMPTY_MENTIONS : getLatestMentions(snapshot.key);
				if (snapshot.refIds !== undefined) {
					clearRefs(snapshot.key, snapshot.refIds, activeMentions);
				} else {
					clearRefs(snapshot.key, new Set(), activeMentions);
				}
			} else {
				dismissImageNotice();
			}
		});
	}, [
		clearImages,
		clearRefs,
		client,
		dismissImageNotice,
		draftKey,
		getLatestDraft,
		getLatestMentions,
		updateDraftContent,
	]);

	const revertTo = useCallback(
		(
			entryId: string,
			text: string,
			images: readonly MessageImage[],
			refs?: readonly ContextRef[],
			mentions?: readonly TextMention[],
		) => {
			client.revert(entryId);
			updateDraftContent(text, mentions ?? []);
			restoreImages(images);
			if (refs !== undefined) {
				restoreRefs(refs);
			}
		},
		[client, restoreImages, restoreRefs, updateDraftContent],
	);

	useEffect(() => {
		return client.onQueueReclaimed?.((items, sessionId) => {
			if (openedSessionId !== undefined && sessionId !== openedSessionId) {
				return;
			}
			const currentText = getLatestDraft(draftKey);
			const currentMentions = getLatestMentions(draftKey);
			const merged = prependDraftWithMentions(items, currentText, currentMentions);
			if (merged.text !== currentText || merged.mentions.length !== currentMentions.length) {
				updateDraftContent(merged.text, merged.mentions);
			}
			restoreImages(items.flatMap((item) => item.images ?? []));
			restoreRefs(items.flatMap((item) => item.refs ?? []));
		});
	}, [
		client,
		draftKey,
		getLatestDraft,
		getLatestMentions,
		openedSessionId,
		restoreImages,
		restoreRefs,
		updateDraftContent,
	]);

	const retryTurn = useCallback(
		(
			entryId: string,
			text: string,
			images: readonly MessageImage[],
			refs?: readonly ContextRef[],
			mentions?: readonly TextMention[],
		) => {
			const fork = client.fork;
			if (fork === undefined) {
				return;
			}
			runSessionAction(
				async () => (await fork.call(client, entryId)).file,
				() => {
					const trimmed = trimTextWithMentions(text, mentions);
					const cleanRefs = refs === undefined ? undefined : pruneOrphanInlineRefs(refs, trimmed.mentions);
					updateDraftContent(trimmed.text, trimmed.mentions);
					onWillSendRef.current?.();
					client.send(trimmed.text, {
						...(images.length === 0
							? {}
							: {
									images: images.map((image) => ({
										type: "image" as const,
										data: image.data,
										mimeType: image.mimeType,
										...(image.id !== undefined ? { id: image.id } : {}),
										...(image.name !== undefined ? { name: image.name } : {}),
									})),
								}),
						...(cleanRefs !== undefined && cleanRefs.length > 0 ? { refs: cleanRefs } : {}),
						...(trimmed.mentions.length > 0 ? { mentions: trimmed.mentions } : {}),
					});
				},
			);
		},
		[client, runSessionAction, updateDraftContent],
	);

	const removeRefForDraft = useCallback(
		(index: number) => {
			removeRef(index, getLatestMentions());
		},
		[getLatestMentions, removeRef],
	);

	const takePendingRefsForDraft = useCallback(
		(activeMentions?: readonly TextMention[]) => takePendingRefs(activeMentions ?? getLatestMentions()),
		[getLatestMentions, takePendingRefs],
	);

	const peekPendingRefsForDraft = useCallback(
		(activeMentions?: readonly TextMention[]) =>
			pruneOrphanInlineRefs(pendingRefs, activeMentions ?? getLatestMentions()),
		[getLatestMentions, pendingRefs],
	);

	return {
		draftKey,
		draft,
		draftMentions,
		pendingImages,
		pendingRefs,
		isSending: encodingKeys.has(draftKey) || (session?.state.hasPendingSend ?? false),
		imageNotice,
		dismissImageNotice,
		commands,
		updateDraft,
		updateDraftContent,
		send,
		demoteSteering,
		promoteFollowUp,
		editFollowUp,
		removeFollowUp,
		setAcpMode,
		setAcpConfigOption,
		addImages,
		pickImages,
		removeImage,
		addRef,
		ensureInlineFileRef,
		removeRef: removeRefForDraft,
		runFacetCommand,
		revertTo,
		retryTurn,
		forgetDraft,
		peekPendingRefs: peekPendingRefsForDraft,
		encodePendingImages,
		takePendingImages,
		takePendingRefs: takePendingRefsForDraft,
	};
}
