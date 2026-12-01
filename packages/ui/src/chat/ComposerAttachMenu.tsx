/**
 * 输入区左下角 `+` 菜单：选择图片附件与添加本地文件引用。
 */
import { FilePlus, ImagePlus, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { IconButton } from "../common/IconButton.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import type { TipHandlers } from "../tip.tsx";
import { useDismiss } from "./useDismiss.ts";

export interface ComposerAttachMenuProps {
	readonly isOpen: boolean;
	readonly onToggle: () => void;
	readonly onClose: () => void;
	readonly canAddImages: boolean;
	readonly onPickImages: (() => void) | undefined;
	readonly canAddFiles: boolean;
	readonly onPickFiles: (() => Promise<readonly string[]> | readonly string[]) | undefined;
	readonly onInsertFilePaths: (paths: readonly string[]) => void;
	readonly tip: { handlers: (text: string | undefined) => TipHandlers };
}

export function ComposerAttachMenu({
	isOpen,
	onToggle,
	onClose,
	canAddImages,
	onPickImages,
	canAddFiles,
	onPickFiles,
	onInsertFilePaths,
	tip,
}: ComposerAttachMenuProps): ReactNode {
	const { t } = useI18n();
	const attachRef = useDismiss(isOpen, onClose);

	return (
		<div className="chip-wrap" ref={attachRef}>
			<IconButton
				variant="ghost"
				size="sm"
				className="ib"
				aria-label={t("composer.add")}
				{...tip.handlers(t("composer.addImageOrFile"))}
				aria-expanded={isOpen}
				onClick={onToggle}
			>
				<Plus size={ICON_SIZE.lg} />
			</IconButton>
			{isOpen ? (
				// biome-ignore lint/a11y/useSemanticElements: 浮层里是一组按钮，用不到 fieldset 的表单语义
				<div className="chip-pop is-attach" role="group" aria-label={t("composer.addContent")}>
					<button
						type="button"
						className="chip-pop-item is-row"
						disabled={onPickImages === undefined || !canAddImages}
						onClick={() => {
							if (onPickImages === undefined || !canAddImages) {
								return;
							}
							onClose();
							onPickImages();
						}}
					>
						<ImagePlus size={ICON_SIZE.md} />
						<span className="ell">{t("composer.addImage")}</span>
					</button>
					<button
						type="button"
						className="chip-pop-item is-row"
						role="menuitem"
						disabled={onPickFiles === undefined || !canAddFiles}
						onClick={() => {
							if (onPickFiles === undefined || !canAddFiles) {
								return;
							}
							onClose();
							void Promise.resolve(onPickFiles()).then((paths) => {
								onInsertFilePaths(paths);
							});
						}}
					>
						<FilePlus size={ICON_SIZE.md} />
						<span className="ell">{t("composer.addFile")}</span>
					</button>
				</div>
			) : null}
		</div>
	);
}
