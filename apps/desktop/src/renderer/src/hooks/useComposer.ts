/**
 * 输入区：草稿、待发图片、结构化引用与发送协调。
 *
 * 持久化草稿与图片、引用状态各自拆在相邻模块中；本 Hook 只负责把命令处理、发送闸门、
 * 队列操作、回退/重试与中止回收编排起来。
 */
import type { MessageImage } from "@facet/client-core";
import type { ContextRef, SlashCommand } from "@facet/protocol";
import { parseCommand, useI18n } from "@facet/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Composer, type ComposerOptions, executeFacetCommand } from "./composer-commands.ts";
import {
	DRAFT_SAVE_DEBOUNCE_MS,
	defaultDraftStorage,
	NEW_DRAFT_KEY,
	readDrafts,
	writeDrafts,
} from "./composer-drafts.ts";
import { createSendGate } from "./send-gate.ts";
import { useComposerImages } from "./useComposerImages.ts";
import { useComposerRefs } from "./useComposerRefs.ts";

export type { Composer, ComposerOptions } from "./composer-commands.ts";
export type { DraftImage } from "./useComposerImages.ts";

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
	} = options;
	const { t } = useI18n();
	const [drafts, setDrafts] = useState<Record<string, string>>(() => readDrafts(storage));
	const [commands, setCommands] = useState<SlashCommand[]>([]);

	const draftKey = activeFile ?? NEW_DRAFT_KEY;
	const draft = drafts[draftKey] ?? "";
	const imagesState = useComposerImages(draftKey);
	const {
		pendingImages,
		imageNotice,
		dismissImageNotice,
		addImages,
		addEncodedImage,
		pickImages,
		removeImage,
		clearImages,
		restoreImages,
		forgetImages,
		takePendingImages,
		encodePendingImages,
	} = imagesState;
	const refsState = useComposerRefs(draftKey, storage);
	const { pendingRefs, addRef, removeRef, clearRefs, restoreRefs, forgetRefs, takePendingRefs } = refsState;
	const queued = session?.state.queued ?? { steering: [], followUp: [] };

	/** 记下刚才发送出去的图片 id 集合与引用数量，回执到达时只清掉已发出的那部分。 */
	const sentSnapshotRef = useRef<
		| {
				readonly key: string;
				readonly imageIds?: ReadonlySet<string>;
				readonly refCount?: number;
		  }
		| undefined
	>(undefined);

	const [encodingKeys, setEncodingKeys] = useState<ReadonlySet<string>>(() => new Set());
	const clientRef = useRef(client);
	useEffect(() => {
		clientRef.current = client;
	}, [client]);
	const sendGate = useMemo(
		() =>
			createSendGate({
				hasPendingSend: () => clientRef.current.hasPendingSend(),
				onChange: setEncodingKeys,
			}),
		[],
	);

	const updateDraft = useCallback(
		(change: string | ((current: string) => string)) => {
			setDrafts((current) => {
				const value = typeof change === "function" ? change(current[draftKey] ?? "") : change;
				const next = { ...current };
				if (value.length === 0) {
					delete next[draftKey];
				} else {
					next[draftKey] = value;
				}
				return next;
			});
		},
		[draftKey],
	);

	const latestDraftsRef = useRef(drafts);
	latestDraftsRef.current = drafts;
	useEffect(() => {
		const timer = window.setTimeout(() => {
			writeDrafts(storage, drafts);
		}, DRAFT_SAVE_DEBOUNCE_MS);
		return () => window.clearTimeout(timer);
	}, [drafts, storage]);

	useEffect(() => {
		return () => writeDrafts(storage, latestDraftsRef.current);
	}, [storage]);

	const forgetDraft = useCallback(
		(file: string) => {
			setDrafts((current) => {
				if (!Object.hasOwn(current, file)) {
					return current;
				}
				const next = { ...current };
				delete next[file];
				return next;
			});
			forgetImages(file);
			forgetRefs(file);
		},
		[forgetImages, forgetRefs],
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
					setCommands(list);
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

	const editorUpdate = session?.state.extensionUi.editor;
	const editorSource =
		host === undefined || session === undefined
			? undefined
			: `facet.extensionEditor.${host.hostId}.${session.channel}`;
	const editorDraftKey = session?.state.file;
	useEffect(() => {
		if (
			editorUpdate === undefined ||
			editorSource === undefined ||
			editorDraftKey === undefined ||
			host?.role === "viewer"
		) {
			return;
		}
		const extStorage = storage ?? defaultDraftStorage();
		if (extStorage?.getItem(editorSource) === editorUpdate.id) return;
		setDrafts((current) => ({ ...current, [editorDraftKey]: editorUpdate.text }));
		extStorage?.setItem(editorSource, editorUpdate.id);
	}, [editorUpdate, editorSource, editorDraftKey, host?.role, storage]);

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
		const text = draft.trim();
		const imagesSnapshot = pendingImages;
		const refsSnapshot = pendingRefs;
		if (text.length === 0 && imagesSnapshot.length === 0 && refsSnapshot.length === 0) {
			ticket.close();
			return;
		}
		// 仅纯文本输入才走客户端本地 slash 命令分派；带图或带引用时正常走回合发送
		const command = imagesSnapshot.length === 0 && refsSnapshot.length === 0 ? parseCommand(text) : undefined;
		if (
			command !== undefined &&
			commands.some((item) => item.name === command.name && item.handler === "facet")
		) {
			ticket.close();
			if (runFacetCommand(command.name, command.args)) {
				updateDraft("");
			}
			return;
		}
		const key = draftKey;
		const imageIds = imagesSnapshot.length > 0 ? new Set(imagesSnapshot.map((item) => item.id)) : undefined;
		const refCount = refsSnapshot.length > 0 ? refsSnapshot.length : undefined;
		void (async () => {
			try {
				const encodedImages = await encodePendingImages(imagesSnapshot);
				sentSnapshotRef.current = {
					key,
					...(imageIds === undefined ? {} : { imageIds }),
					...(refCount === undefined ? {} : { refCount }),
				};
				client.send(text, {
					...(activity === "running" ? { streamingBehavior: "followUp" as const } : {}),
					...(encodedImages.length === 0 ? {} : { images: encodedImages }),
					...(refsSnapshot.length === 0 ? {} : { refs: refsSnapshot }),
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
		encodePendingImages,
		pendingImages,
		pendingRefs,
		runFacetCommand,
		sendGate,
		updateDraft,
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
			updateDraft((current) => (current.trim().length === 0 ? text : `${text}\n\n${current}`));
		},
		[client, queued.followUp, updateDraft],
	);

	useEffect(() => {
		return client.onSent((text) => {
			updateDraft((current) => (current.trim() === text ? "" : current));
			const snapshot = sentSnapshotRef.current;
			if (snapshot !== undefined) {
				sentSnapshotRef.current = undefined;
				dismissImageNotice(snapshot.key);
				if (snapshot.imageIds !== undefined) {
					clearImages(snapshot.key, snapshot.imageIds);
				}
				if (snapshot.refCount !== undefined) {
					clearRefs(snapshot.key, snapshot.refCount);
				}
			} else {
				dismissImageNotice();
			}
		});
	}, [clearImages, clearRefs, client, dismissImageNotice, updateDraft]);

	const revertTo = useCallback(
		(entryId: string, text: string, images: readonly MessageImage[], refs?: readonly ContextRef[]) => {
			client.revert(entryId);
			updateDraft(() => text);
			restoreImages(images);
			if (refs !== undefined) {
				restoreRefs(refs);
			}
		},
		[client, restoreImages, restoreRefs, updateDraft],
	);

	useEffect(() => {
		return client.onQueueReclaimed?.((items, sessionId) => {
			if (openedSessionId !== undefined && sessionId !== openedSessionId) {
				return;
			}
			const texts = items.map((item) => item.text).filter((text) => text.length > 0);
			if (texts.length > 0) {
				updateDraft((current) => {
					const restored = texts.join("\n\n");
					return current.trim().length === 0 ? restored : `${restored}\n\n${current}`;
				});
			}
			restoreImages(items.flatMap((item) => item.images ?? []));
			restoreRefs(items.flatMap((item) => item.refs ?? []));
		});
	}, [client, openedSessionId, restoreImages, restoreRefs, updateDraft]);

	const retryTurn = useCallback(
		(entryId: string, text: string, images: readonly MessageImage[], refs?: readonly ContextRef[]) => {
			runSessionAction(
				async () => (await client.fork(entryId)).file,
				() => {
					updateDraft(() => text);
					client.send(text, {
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
						...(refs !== undefined && refs.length > 0 ? { refs } : {}),
					});
				},
			);
		},
		[client, runSessionAction, updateDraft],
	);

	return {
		draftKey,
		draft,
		pendingImages,
		pendingRefs,
		isSending: encodingKeys.has(draftKey) || (session?.state.hasPendingSend ?? false),
		imageNotice,
		dismissImageNotice,
		commands,
		updateDraft,
		send,
		demoteSteering,
		promoteFollowUp,
		editFollowUp,
		removeFollowUp,
		setAcpMode,
		setAcpConfigOption,
		addImages,
		addCapturedImage: addEncodedImage,
		pickImages,
		removeImage,
		addRef,
		removeRef,
		runFacetCommand,
		revertTo,
		retryTurn,
		forgetDraft,
		takePendingImages,
		takePendingRefs,
	};
}
