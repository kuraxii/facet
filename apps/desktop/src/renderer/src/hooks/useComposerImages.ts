/**
 * 输入区待发图片的本地状态与编码管理。
 *
 * 图片字节只驻留在当前渲染进程内存中（objectURL），不写进 localStorage；回退或中止回收
 * 恢复图片时尽可能保留原本的 `id` 与 `name`，确保结构化引用的 `imageId` 依然对得上。
 */
import type { MessageImage } from "@facet/client-core";
import type { ImageBlock } from "@facet/protocol";
import { useI18n } from "@facet/ui";
import { useCallback, useEffect, useState } from "react";
import { bridge } from "../bridge.ts";
import { blobFromBase64, encodeImage, IMAGE_MAX_BYTES, IMAGE_MIME_TYPES } from "../image-encode.ts";
import { draftImageId, restoredImageName } from "./composer-drafts.ts";

/** 一张已经放进输入框、还没发出去的图片。 */
export interface DraftImage {
	/** 本次输入内的稳定标识 */
	readonly id: string;
	/** 文件名，来自选择窗口、粘贴、拖拽或元素截图 */
	readonly name: string;
	/** 媒体类型，发送时原样写进图片块 */
	readonly mimeType: string;
	/** 图片字节，发送那一刻才读成 base64 */
	readonly blob: Blob;
	/** 预览地址，objectURL */
	readonly previewUrl: string;
}

const EMPTY_IMAGES: readonly DraftImage[] = [];

/** 校验拒收图片的提示条自动消退时间（毫秒），避免错误残留整轮会话。 */
export const IMAGE_NOTICE_DURATION_MS = 5000;

export interface UseComposerImagesResult {
	pendingImages: readonly DraftImage[];
	imageNotice: string | undefined;
	dismissImageNotice: (key?: string) => void;
	addImages: (files: readonly File[]) => void;
	addEncodedImage: (input: { id: string; name: string; mimeType: string; data: string }) => void;
	pickImages: () => void;
	removeImage: (id: string) => void;
	clearImages: (key: string, sentIds?: ReadonlySet<string>) => void;
	restoreImages: (images: readonly MessageImage[]) => void;
	forgetImages: (file: string) => void;
	takePendingImages: () => Promise<ImageBlock[]>;
	encodePendingImages: (items: readonly DraftImage[]) => Promise<ImageBlock[]>;
}

export function useComposerImages(draftKey: string): UseComposerImagesResult {
	const { t } = useI18n();
	const [draftImages, setDraftImages] = useState<ReadonlyMap<string, readonly DraftImage[]>>(() => new Map());
	const [noticeState, setNoticeState] = useState<
		{ readonly key: string; readonly message: string } | undefined
	>(undefined);

	const pendingImages = draftImages.get(draftKey) ?? EMPTY_IMAGES;
	const imageNotice = noticeState?.key === draftKey ? noticeState.message : undefined;

	const dismissImageNotice = useCallback(
		(key = draftKey) => {
			setNoticeState((current) => (current?.key === key ? undefined : current));
		},
		[draftKey],
	);

	useEffect(() => {
		if (noticeState === undefined) {
			return;
		}
		const timer = window.setTimeout(() => {
			setNoticeState((current) => (current === noticeState ? undefined : current));
		}, IMAGE_NOTICE_DURATION_MS);
		return () => window.clearTimeout(timer);
	}, [noticeState]);

	const appendForKey = useCallback((key: string, items: readonly DraftImage[]) => {
		if (items.length === 0) {
			return;
		}
		setDraftImages((current) => {
			const next = new Map(current);
			next.set(key, [...(next.get(key) ?? []), ...items]);
			return next;
		});
	}, []);

	const addImages = useCallback(
		(files: readonly File[]) => {
			const accepted: DraftImage[] = [];
			const rejected: string[] = [];
			for (const file of files) {
				if (!(IMAGE_MIME_TYPES as readonly string[]).includes(file.type)) {
					rejected.push(t("composer.imageUnsupported", { name: file.name }));
					continue;
				}
				if (file.size > IMAGE_MAX_BYTES) {
					rejected.push(
						t("composer.imageTooLarge", { name: file.name, limit: Math.round(IMAGE_MAX_BYTES / 1048576) }),
					);
					continue;
				}
				accepted.push({
					id: draftImageId(),
					name: file.name,
					mimeType: file.type,
					blob: file,
					previewUrl: URL.createObjectURL(file),
				});
			}
			if (rejected.length === 0) {
				dismissImageNotice(draftKey);
			} else {
				setNoticeState({ key: draftKey, message: rejected.join("、") });
			}
			appendForKey(draftKey, accepted);
		},
		[appendForKey, dismissImageNotice, draftKey, t],
	);

	const addEncodedImage = useCallback(
		(input: { id: string; name: string; mimeType: string; data: string }) => {
			const blob = blobFromBase64(input.data, input.mimeType);
			appendForKey(draftKey, [
				{
					id: input.id,
					name: input.name,
					mimeType: input.mimeType,
					blob,
					previewUrl: URL.createObjectURL(blob),
				},
			]);
			dismissImageNotice(draftKey);
		},
		[appendForKey, dismissImageNotice, draftKey],
	);

	const pickImages = useCallback(() => {
		void (async () => {
			const picked = await bridge.pickImages().catch(() => []);
			if (picked.length === 0) {
				return;
			}
			addImages(
				picked.map(
					(item) => new File([blobFromBase64(item.data, item.mimeType)], item.name, { type: item.mimeType }),
				),
			);
		})();
	}, [addImages]);

	const removeImage = useCallback(
		(id: string) => {
			setDraftImages((current) => {
				const list = current.get(draftKey);
				const target = list?.find((item) => item.id === id);
				if (list === undefined || target === undefined) {
					return current;
				}
				URL.revokeObjectURL(target.previewUrl);
				const next = new Map(current);
				const rest = list.filter((item) => item.id !== id);
				if (rest.length === 0) {
					next.delete(draftKey);
				} else {
					next.set(draftKey, rest);
				}
				return next;
			});
			dismissImageNotice(draftKey);
		},
		[dismissImageNotice, draftKey],
	);

	const clearImages = useCallback((key: string, sentIds?: ReadonlySet<string>) => {
		setNoticeState((current) => (current?.key === key ? undefined : current));
		setDraftImages((current) => {
			const list = current.get(key);
			if (list === undefined) {
				return current;
			}
			const next = new Map(current);
			const remaining: DraftImage[] = [];
			for (const item of list) {
				if (sentIds === undefined || sentIds.has(item.id)) {
					URL.revokeObjectURL(item.previewUrl);
				} else {
					remaining.push(item);
				}
			}
			if (remaining.length === 0) {
				next.delete(key);
			} else {
				next.set(key, remaining);
			}
			return next;
		});
	}, []);

	const restoreImages = useCallback(
		(images: readonly MessageImage[]) => {
			if (images.length === 0) {
				return;
			}
			const restored: DraftImage[] = images.map((image) => {
				const blob = blobFromBase64(image.data, image.mimeType);
				return {
					// 回退与中止回收尽量保留原 id 与文件名，确保已恢复的浏览器标注引用不断链
					id: image.id !== undefined && image.id.length > 0 ? image.id : draftImageId(),
					name:
						image.name !== undefined && image.name.length > 0
							? image.name
							: restoredImageName(image.mimeType),
					mimeType: image.mimeType,
					blob,
					previewUrl: URL.createObjectURL(blob),
				};
			});
			appendForKey(draftKey, restored);
			dismissImageNotice(draftKey);
		},
		[appendForKey, dismissImageNotice, draftKey],
	);

	const forgetImages = useCallback(
		(file: string) => {
			clearImages(file);
		},
		[clearImages],
	);

	const encodePendingImages = useCallback(async (items: readonly DraftImage[]): Promise<ImageBlock[]> => {
		return await Promise.all(items.map((item) => encodeImage(item)));
	}, []);

	const takePendingImages = useCallback(async (): Promise<ImageBlock[]> => {
		if (pendingImages.length === 0) {
			dismissImageNotice(draftKey);
			return [];
		}
		const encoded = await encodePendingImages(pendingImages);
		clearImages(draftKey);
		return encoded;
	}, [clearImages, dismissImageNotice, draftKey, encodePendingImages, pendingImages]);

	return {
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
	};
}
