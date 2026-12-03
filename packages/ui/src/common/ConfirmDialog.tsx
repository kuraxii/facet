/**
 * 标准二次确认弹窗。
 *
 * 复用 `Modal` 与 `useModalPresence` 接入全局层级栈与退场动画；无头部关闭图标，统一由取消
 * 按钮、`Esc` 与遮罩点击收起。提供三种语义档位：
 * - `caution`（默认）：左确认（`secondary`）、右取消（`primary` 高亮并自动聚焦），避免风险操作误触；
 * - `danger`：左取消（`secondary` 并自动聚焦）、右危险确认（`danger`）；
 * - `default`：左取消（`secondary`）、右确认（`primary` 并自动聚焦）。
 */
import { type ReactNode, useRef } from "react";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { Modal, useModalPresence } from "../modal.tsx";
import { Button, type ButtonVariant } from "./Button.tsx";

/** 确认弹窗的语义档位。 */
export type ConfirmDialogTone = "default" | "caution" | "danger";

/** 标准二次确认弹窗的参数。 */
export interface ConfirmDialogProps {
	/** 是否打开 */
	open: boolean;
	/** 弹窗标题 */
	title: string;
	/** 说明正文 */
	description: ReactNode;
	/** 确认按钮文案 */
	confirmLabel: string;
	/** 取消按钮文案，缺省取通用取消文案 */
	cancelLabel?: string;
	/** 视觉强调档位，缺省 `caution` */
	tone?: ConfirmDialogTone;
	/** 是否处于执行中（禁用按钮并阻止在途关闭） */
	busy?: boolean;
	/** 操作失败时展示在弹窗内的错误信息 */
	error?: string;
	/** 取消、按 Esc 或点击遮罩时触发 */
	onCancel: () => void;
	/** 点击确认按钮时触发 */
	onConfirm: () => void;
}

interface ButtonSpec {
	cancelVariant: ButtonVariant;
	confirmVariant: ButtonVariant;
	confirmFirst: boolean;
	focusTarget: "cancel" | "confirm";
}

const TONE_LAYOUT: Record<ConfirmDialogTone, ButtonSpec> = {
	caution: {
		cancelVariant: "primary",
		confirmVariant: "secondary",
		confirmFirst: true,
		focusTarget: "cancel",
	},
	danger: {
		cancelVariant: "secondary",
		confirmVariant: "danger",
		confirmFirst: false,
		focusTarget: "cancel",
	},
	default: {
		cancelVariant: "secondary",
		confirmVariant: "primary",
		confirmFirst: false,
		focusTarget: "confirm",
	},
};

export function ConfirmDialog({
	open,
	title,
	description,
	confirmLabel,
	cancelLabel,
	tone = "caution",
	busy = false,
	error,
	onCancel,
	onConfirm,
}: ConfirmDialogProps): ReactNode {
	const { t } = useI18n();
	const isMounted = useModalPresence(open);
	const resolvedCancelLabel = cancelLabel ?? t("common.cancel");
	// 退场动画期间外层可能已清空业务状态，锁住打开时的内容以免淡出过程中突然闪空
	const snapshotRef = useRef({ title, description, confirmLabel, cancelLabel: resolvedCancelLabel, tone });
	if (open) {
		snapshotRef.current = { title, description, confirmLabel, cancelLabel: resolvedCancelLabel, tone };
	}

	if (!isMounted) {
		return null;
	}

	const display = snapshotRef.current;
	const layout = TONE_LAYOUT[display.tone];
	const handleClose = (): void => {
		if (!busy) {
			onCancel();
		}
	};

	const cancelButton = (
		<Button
			key="cancel"
			variant={layout.cancelVariant}
			size="sm"
			data-autofocus={layout.focusTarget === "cancel" ? "" : undefined}
			disabled={busy}
			onClick={handleClose}
		>
			{display.cancelLabel}
		</Button>
	);

	const confirmButton = (
		<Button
			key="confirm"
			variant={layout.confirmVariant}
			size="sm"
			data-autofocus={layout.focusTarget === "confirm" ? "" : undefined}
			disabled={busy}
			onClick={onConfirm}
		>
			{display.confirmLabel}
		</Button>
	);

	return (
		<Modal open={open} onClose={handleClose} label={display.title} className="is-narrow is-confirm">
			<h2 className="dialog-title">{display.title}</h2>
			<p className="dialog-body">{display.description}</p>
			{error === undefined ? null : <p className="dialog-error">{error}</p>}
			<div className="dialog-actions">
				{layout.confirmFirst ? [confirmButton, cancelButton] : [cancelButton, confirmButton]}
			</div>
		</Modal>
	);
}
