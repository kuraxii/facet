/**
 * 标准单行输入弹窗。
 *
 * 与 `ConfirmDialog` 共用同一套 `Modal` + `useModalPresence` 紧凑弹窗外壳（`is-narrow is-confirm`）：
 * 无头部关闭图标，宽裕留白，左取消（`ghost`）、右确认（`primary`）；打开时自动聚焦并全选输入框，
 * 支持回车提交（带输入法组合态护栏）与可选字数计数。
 */
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "./Button.tsx";
import { Input } from "./Input.tsx";
import { Modal, useModalPresence } from "./modal.tsx";
import { useUiLabels } from "./ui-labels.tsx";

/** 标准单行输入弹窗的参数。 */
export interface PromptDialogProps {
	/** 是否打开 */
	open: boolean;
	/** 弹窗标题 */
	title: string;
	/** 输入框初始值（每次由关闭变为打开时同步） */
	initialValue: string;
	/** 输入框占位文本 */
	placeholder?: string;
	/** 输入框可访问标签，缺省复用标题 */
	inputAriaLabel?: string;
	/** 确认按钮文案 */
	confirmLabel: string;
	/** 取消按钮文案，缺省取通用取消文案 */
	cancelLabel?: string;
	/** 最大字符数；设置后限制输入长度并在输入框右下角显示计数 */
	maxLength?: number;
	/** 是否允许提交空串，缺省 true */
	allowEmpty?: boolean;
	/** 是否处于执行中（禁用输入与按钮并阻止在途关闭） */
	busy?: boolean;
	/** 操作失败时展示在弹窗内的错误信息 */
	error?: string;
	/** 取消、按 Esc 或点击遮罩时触发 */
	onCancel: () => void;
	/** 点击确认或回车提交时触发 */
	onConfirm: (value: string) => void;
}

export function PromptDialog({
	open,
	title,
	initialValue,
	placeholder,
	inputAriaLabel,
	confirmLabel,
	cancelLabel,
	maxLength,
	allowEmpty = true,
	busy = false,
	error,
	onCancel,
	onConfirm,
}: PromptDialogProps): ReactNode {
	const labels = useUiLabels();
	const isMounted = useModalPresence(open);
	const resolvedCancelLabel = cancelLabel ?? labels.cancel;
	const [value, setValue] = useState(initialValue);
	const inputRef = useRef<HTMLInputElement>(null);
	const wasOpenRef = useRef(false);

	// 退场动画期间外层可能已清空业务状态，锁住打开时的文案以免淡出过程中闪空
	const snapshotRef = useRef({
		title,
		placeholder,
		inputAriaLabel: inputAriaLabel ?? title,
		confirmLabel,
		cancelLabel: resolvedCancelLabel,
		maxLength,
	});
	if (open) {
		snapshotRef.current = {
			title,
			placeholder,
			inputAriaLabel: inputAriaLabel ?? title,
			confirmLabel,
			cancelLabel: resolvedCancelLabel,
			maxLength,
		};
	}

	// 仅在弹窗从关闭切换为打开时重置草稿并选中全文，避免父组件流式刷新打断键入
	useEffect(() => {
		if (open && !wasOpenRef.current) {
			setValue(initialValue);
			const frame = requestAnimationFrame(() => {
				const input = inputRef.current;
				if (input !== null) {
					input.focus();
					input.select();
				}
			});
			wasOpenRef.current = true;
			return () => cancelAnimationFrame(frame);
		}
		if (!open) {
			wasOpenRef.current = false;
		}
		return undefined;
	}, [open, initialValue]);

	if (!isMounted) {
		return null;
	}

	const display = snapshotRef.current;
	const canSubmit = !busy && (allowEmpty || value.trim().length > 0);
	const handleClose = (): void => {
		if (!busy) {
			onCancel();
		}
	};
	const handleSubmit = (): void => {
		if (canSubmit) {
			onConfirm(value);
		}
	};
	const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
		if (event.key !== "Enter") {
			return;
		}
		// 处于中文/日文输入法组字阶段时不误触发提交
		if (event.nativeEvent.isComposing || event.keyCode === 229) {
			return;
		}
		event.preventDefault();
		handleSubmit();
	};

	return (
		<Modal open={open} onClose={handleClose} label={display.title} className="is-narrow is-confirm">
			<h2 className="dialog-title">{display.title}</h2>
			<div className="dialog-prompt-field">
				<Input
					ref={inputRef}
					size="md"
					className="dialog-prompt-input"
					value={value}
					maxLength={display.maxLength}
					placeholder={display.placeholder}
					aria-label={display.inputAriaLabel}
					disabled={busy}
					onChange={(event) => setValue(event.target.value)}
					onKeyDown={handleKeyDown}
				/>
				{display.maxLength === undefined ? null : (
					<span className="dialog-prompt-count" aria-hidden="true">
						{`${value.length}/${display.maxLength}`}
					</span>
				)}
			</div>
			{error === undefined ? null : <p className="dialog-error">{error}</p>}
			<div className="dialog-actions">
				<Button variant="ghost" size="md" disabled={busy} onClick={handleClose}>
					{display.cancelLabel}
				</Button>
				<Button variant="primary" size="md" disabled={!canSubmit} onClick={handleSubmit}>
					{display.confirmLabel}
				</Button>
			</div>
		</Modal>
	);
}
