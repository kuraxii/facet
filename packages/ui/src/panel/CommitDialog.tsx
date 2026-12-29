/**
 * Commit 弹窗：填写提交说明并决定是否顺带暂存未暂存变更后创建一次提交。
 *
 * Amend 与 Push 直接从工具栏执行不弹窗；仅 Commit 需要输入提交说明。
 */
import { CornerDownLeft, GitBranch, X } from "@facet/ui-primitives/icons";
import { type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "../common/Button.tsx";
import { Checkbox } from "../common/Checkbox.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { Textarea } from "../common/Textarea.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { Modal, useModalPresence } from "../modal.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import styles from "./changes.module.css";
import { type CommitSummary, resolveCommitDialogStats } from "./changes-git-controls.ts";

export interface CommitDialogProps {
	/** 是否展开弹窗 */
	readonly open: boolean;
	/** 待提交变更汇总 */
	readonly summary: CommitSummary;
	/** 是否正在执行提交 */
	readonly busy: boolean;
	/** 上一次提交失败原因 */
	readonly error: string | undefined;
	/** 关闭弹窗 */
	readonly onClose: () => void;
	/** 确认提交 */
	readonly onSubmit: (options: { message: string; includeUnstaged: boolean }) => void;
}

export function CommitDialog({
	open,
	summary,
	busy,
	error,
	onClose,
	onSubmit,
}: CommitDialogProps): ReactNode {
	const { t } = useI18n();
	const isMounted = useModalPresence(open);
	const [message, setMessage] = useState("");
	const [includeUnstaged, setIncludeUnstaged] = useState(true);
	const textareaRef = useRef<HTMLTextAreaElement>(null);

	useEffect(() => {
		if (!open) {
			return;
		}
		setMessage("");
		setIncludeUnstaged(true);
		// Modal 在开场当帧落地焦点，下一帧再把焦点移进文本域
		const frame = requestAnimationFrame(() => {
			textareaRef.current?.focus();
		});
		return () => cancelAnimationFrame(frame);
	}, [open]);

	const stats = resolveCommitDialogStats(summary, includeUnstaged);
	const trimmed = message.trim();
	const canSubmit = !busy && trimmed.length > 0 && stats.canSubmit;

	const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
		event.preventDefault();
		if (!canSubmit) {
			return;
		}
		onSubmit({ message: trimmed, includeUnstaged });
	};

	const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
		if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && canSubmit) {
			event.preventDefault();
			onSubmit({ message: trimmed, includeUnstaged });
		}
	};

	if (!isMounted) {
		return null;
	}

	return (
		<Modal
			open={open}
			onClose={onClose}
			label={t("panel.commitDialogTitle")}
			className={`dialog ${styles.commitDialog}`}
		>
			<div className="prov-head">
				<h3 className="dialog-title">{t("panel.commitDialogTitle")}</h3>
				<IconButton size="sm" aria-label={t("common.close")} disabled={busy} onClick={onClose}>
					<X size={ICON_SIZE.lg} />
				</IconButton>
			</div>

			<form className="prov-body" onSubmit={handleSubmit}>
				<div className={styles.commitSummary}>
					<span>{t("panel.commitSummary", { count: stats.fileCount })}</span>
					{summary.branch.length > 0 ? (
						<span className={styles.commitBranch}>
							<GitBranch size={ICON_SIZE.sm} aria-hidden="true" />
							<span>{summary.branch}</span>
						</span>
					) : null}
					{includeUnstaged ? (
						<span className={styles.total}>
							<b className={styles.add}>+{summary.added}</b>
							<b className={styles.del}>−{summary.removed}</b>
						</span>
					) : null}
				</div>

				<label className={styles.commitCheckboxRow}>
					<Checkbox checked={includeUnstaged} disabled={busy} onCheckedChange={setIncludeUnstaged} />
					<span>{t("panel.includeUnstaged")}</span>
				</label>

				<Textarea
					ref={textareaRef}
					autoSize={false}
					className={styles.commitTextarea}
					rows={4}
					value={message}
					disabled={busy}
					onChange={(event) => setMessage(event.target.value)}
					onKeyDown={handleTextareaKeyDown}
					placeholder={t("panel.commitPlaceholder")}
				/>

				{error === undefined ? null : <p className="dialog-error">{error}</p>}

				<div className={styles.commitActions}>
					<Button variant="ghost" size="md" disabled={busy} onClick={onClose}>
						{t("common.cancel")}
					</Button>
					<Button type="submit" variant="primary" size="md" disabled={!canSubmit}>
						{t("panel.commitSubmit")}
						<CornerDownLeft size={ICON_SIZE.sm} aria-hidden="true" />
					</Button>
				</div>
			</form>
		</Modal>
	);
}
