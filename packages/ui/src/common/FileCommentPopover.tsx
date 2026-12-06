/**
 * 文件 / Diff 行内评论输入框浮层。
 *
 * 点击「添加评论」后贴近当前选区或点击位置打开，展示目标文件路径与起止行号，
 * 提交后产出结构化的 `FileCommentRef` 交回当前活跃输入区。
 */
import type { FileCommentRef } from "@facet/protocol";
import {
	type FormEvent,
	type KeyboardEvent,
	type ReactNode,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE, VISUAL_PX } from "../styles/visual-contract.ts";
import { useHoverTip } from "../tip.tsx";
import { Button } from "./Button.tsx";
import { FileSymbolIcon } from "./FileSymbolIcon.tsx";
import { useClampedPopupPosition, useFloatingLayer } from "./floating-position.ts";
import { Input } from "./Input.tsx";

/** 待评论的文件行范围与浮层锚点。 */
export interface FileCommentTarget {
	/** 相对或绝对文件路径 */
	readonly path: string;
	/** 起始行号（1-based，可选） */
	readonly start?: number | undefined;
	/** 结束行号（1-based，可选） */
	readonly end?: number | undefined;
	/** 浮层锚点横坐标 */
	readonly x: number;
	/** 浮层锚点纵坐标 */
	readonly y: number;
}

/** 行内评论浮层的参数。 */
export interface FileCommentPopoverProps {
	/** 当前打开的评论目标；为 `undefined` 时关闭 */
	readonly target: FileCommentTarget | undefined;
	/** 提交时生成结构化 `FileCommentRef` */
	readonly onSubmit: (ref: FileCommentRef) => void;
	/** 取消或关闭回调 */
	readonly onClose: () => void;
}

function formatLineLabel(start?: number, end?: number): string {
	if (start === undefined) {
		return "";
	}
	if (end === undefined || end === start) {
		return `#L${start}`;
	}
	return `#L${start}-${end}`;
}

/** 贴近选区或光标弹出的文件行内评论浮层。 */
export function FileCommentPopover({ target, onSubmit, onClose }: FileCommentPopoverProps): ReactNode {
	const { t } = useI18n();
	const tip = useHoverTip();
	const popoverRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const [body, setBody] = useState("");
	const isOpen = target !== undefined && typeof document !== "undefined";
	const anchor = useMemo(() => (target !== undefined ? { x: target.x, y: target.y } : undefined), [target]);

	useFloatingLayer({
		open: isOpen,
		elementRef: popoverRef,
		label: "file-comment-popover",
		closeOnScroll: false,
		onClose,
	});

	const placed = useClampedPopupPosition(isOpen, anchor, popoverRef, VISUAL_PX.popover.textMenuEdge);

	// 每次切换到新的目标行时清空上次草稿并自动聚焦输入框
	useEffect(() => {
		if (target === undefined) {
			return;
		}
		setBody("");
		const frame = requestAnimationFrame(() => {
			inputRef.current?.focus();
		});
		return () => cancelAnimationFrame(frame);
	}, [target]);

	if (!isOpen || target === undefined) {
		return null;
	}

	const trimmed = body.trim();
	const lineLabel = formatLineLabel(target.start, target.end);

	const submitComment = (): void => {
		if (trimmed.length === 0) {
			return;
		}
		onSubmit({
			kind: "file-comment",
			path: target.path,
			...(target.start !== undefined ? { start: target.start } : {}),
			...(target.end !== undefined ? { end: target.end } : {}),
			body: trimmed,
		});
		onClose();
	};

	const onFormSubmit = (event: FormEvent<HTMLFormElement>): void => {
		event.preventDefault();
		submitComment();
	};

	const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
		if (event.key === "Enter" && !event.nativeEvent.isComposing) {
			event.preventDefault();
			submitComment();
		}
	};

	return (
		<>
			{createPortal(
				<div
					ref={popoverRef}
					className="file-comment-pop"
					role="dialog"
					aria-label={t("fileComment.label")}
					style={{ left: placed?.left ?? target.x, top: placed?.top ?? target.y }}
				>
					<div className="file-comment-head">
						<div className="file-comment-target" {...tip.handlers(target.path)}>
							<FileSymbolIcon name={target.path} size={ICON_SIZE.sm} />
							<span className="file-comment-path">{target.path}</span>
							{lineLabel.length > 0 ? <span className="file-comment-lines">{lineLabel}</span> : null}
						</div>
					</div>
					<form onSubmit={onFormSubmit} className="file-comment-form">
						<Input
							ref={inputRef}
							size="md"
							className="file-comment-input"
							value={body}
							placeholder={t("fileComment.placeholder")}
							aria-label={t("fileComment.label")}
							onChange={(event) => setBody(event.target.value)}
							onKeyDown={onInputKeyDown}
						/>
					</form>
					<div className="file-comment-actions">
						<Button variant="ghost" size="sm" onClick={onClose}>
							{t("fileComment.cancel")}
						</Button>
						<Button variant="primary" size="sm" disabled={trimmed.length === 0} onClick={submitComment}>
							{t("fileComment.submit")}
						</Button>
					</div>
				</div>,
				document.body,
			)}
			{tip.render()}
		</>
	);
}
