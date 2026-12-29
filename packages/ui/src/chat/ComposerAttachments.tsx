/**
 * 输入区待发图片缩略图与异常提示条。
 *
 * 点缩略图打开全局图片预览，悬停或聚焦显示移除按钮。
 */
import { X } from "@facet/ui-primitives/icons";
import type { ReactNode } from "react";
import { IconButton } from "../common/IconButton.tsx";
import { PressButton } from "../common/PressButton.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { useImagePreview } from "../image/image-preview.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import type { ComposerAttachment } from "./Composer.tsx";

export interface ComposerAttachmentsProps {
	attachments: readonly ComposerAttachment[];
	onRemove?: ((id: string) => void) | undefined;
	notice?: string | undefined;
	onDismissNotice?: (() => void) | undefined;
}

export function ComposerAttachments({
	attachments,
	onRemove,
	notice,
	onDismissNotice,
}: ComposerAttachmentsProps): ReactNode {
	const { t } = useI18n();
	const openImagePreview = useImagePreview();

	if (attachments.length === 0 && notice === undefined) {
		return null;
	}

	return (
		<>
			{attachments.length === 0 ? null : (
				<div className="composer-files">
					{attachments.map((item, index) => (
						<figure className="att" key={item.id}>
							<PressButton
								className="att-preview"
								aria-label={t("imagePreview.open")}
								onClick={(event) =>
									openImagePreview({
										items: attachments.map((attachment) => ({
											src: attachment.previewUrl,
											alt: attachment.name,
										})),
										index,
										source: event.currentTarget,
									})
								}
							>
								<img src={item.previewUrl} alt={item.name} />
							</PressButton>
							{onRemove === undefined ? null : (
								<IconButton
									size="xs"
									radius="pill"
									className="att-x"
									aria-label={t("composer.removeImage", { name: item.name })}
									onClick={() => onRemove(item.id)}
								>
									<X size={ICON_SIZE.sm} />
								</IconButton>
							)}
						</figure>
					))}
				</div>
			)}
			{notice === undefined ? null : (
				<div className="composer-note" role="status">
					<span className="composer-note-text">{notice}</span>
					{onDismissNotice === undefined ? null : (
						<IconButton
							variant="ghost"
							size="sm"
							className="ib"
							aria-label={t("app.closeNotice")}
							onClick={onDismissNotice}
						>
							<X size={ICON_SIZE.sm} />
						</IconButton>
					)}
				</div>
			)}
		</>
	);
}
