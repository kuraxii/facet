/**
 * 输入区外框的拖拽投放与剪贴板粘贴分拣 hook。
 *
 * 区分工作区文件树拖入（转为正文内联胶囊）、系统图片（走 `onAddImages`）与本地非图片 OS 文件
 * （仅在本地会话按路径写入 `FileRef` 引用；远程会话忽略非图片文件且不出错误条）。
 */
import type { DragEvent, ClipboardEvent as ReactClipboardEvent, RefObject } from "react";
import { useCallback, useState } from "react";
import { FACET_FILE_DRAG_MIME, partitionDroppedFiles } from "../common/file-drag.ts";
import type { ComposerHandle } from "./rich-editor/ComposerEditor.tsx";

function pickedFiles(list: FileList | null | undefined): File[] {
	return [...(list ?? [])];
}

export interface UseComposerDropOptions {
	readonly acceptsImages: boolean;
	readonly acceptsDroppedFiles: boolean;
	readonly resolveDroppedFilePaths: (files: readonly File[]) => readonly string[];
	readonly onAddImages: ((files: readonly File[]) => void) | undefined;
	readonly insertFilePaths: (paths: readonly string[]) => void;
	readonly editorHandle: RefObject<ComposerHandle | null>;
}

export interface ComposerDropBindings {
	readonly isDropping: boolean;
	readonly onDragOver: (event: DragEvent<HTMLDivElement>) => void;
	readonly onDragLeave: () => void;
	readonly onDrop: (event: DragEvent<HTMLDivElement>) => void;
	readonly onPaste: (event: ReactClipboardEvent<HTMLDivElement>) => void;
}

export function useComposerDrop({
	acceptsImages,
	acceptsDroppedFiles,
	resolveDroppedFilePaths,
	onAddImages,
	insertFilePaths,
	editorHandle,
}: UseComposerDropOptions): ComposerDropBindings {
	const [isDropping, setIsDropping] = useState(false);

	const onDragOver = useCallback(
		(event: DragEvent<HTMLDivElement>) => {
			const isReference = event.dataTransfer.types.includes(FACET_FILE_DRAG_MIME);
			const acceptsOsFiles =
				(acceptsImages || acceptsDroppedFiles) && event.dataTransfer.types.includes("Files");
			if (!isReference && !acceptsOsFiles) {
				return;
			}
			event.preventDefault();
			setIsDropping(true);
		},
		[acceptsDroppedFiles, acceptsImages],
	);

	const onDragLeave = useCallback(() => setIsDropping(false), []);

	const onDrop = useCallback(
		(event: DragEvent<HTMLDivElement>) => {
			setIsDropping(false);
			const filePath = event.dataTransfer.getData(FACET_FILE_DRAG_MIME);
			if (filePath.length > 0) {
				event.preventDefault();
				editorHandle.current?.insertMention(filePath);
				return;
			}
			const files = pickedFiles(event.dataTransfer.files);
			if (files.length === 0) {
				return;
			}
			event.preventDefault();
			const { images, otherFiles } = partitionDroppedFiles(files);
			if (acceptsImages && images.length > 0) {
				onAddImages?.(images);
			}
			// 非图片文件只在本地会话中按路径引用接入（与“添加文件”一致）；远程会话静默忽略
			if (acceptsDroppedFiles && otherFiles.length > 0) {
				insertFilePaths(resolveDroppedFilePaths(otherFiles));
			}
		},
		[acceptsDroppedFiles, acceptsImages, editorHandle, insertFilePaths, onAddImages, resolveDroppedFilePaths],
	);

	const onPaste = useCallback(
		(event: ReactClipboardEvent<HTMLDivElement>) => {
			const files = pickedFiles(event.clipboardData.files);
			if (files.length === 0) {
				return;
			}
			const { images, otherFiles } = partitionDroppedFiles(files);
			if (acceptsImages && images.length > 0) {
				event.preventDefault();
				onAddImages?.(images);
				return;
			}
			if (acceptsDroppedFiles && otherFiles.length > 0) {
				event.preventDefault();
				insertFilePaths(resolveDroppedFilePaths(otherFiles));
			}
		},
		[acceptsDroppedFiles, acceptsImages, insertFilePaths, onAddImages, resolveDroppedFilePaths],
	);

	return { isDropping, onDragOver, onDragLeave, onDrop, onPaste };
}
