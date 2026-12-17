/**
 * 设置页「导入 MCP JSON」弹窗。
 *
 * 支持粘贴 `mcpServers` / VS Code `servers` / 裸映射 JSON 并导入到当前作用域的 `mcp.json`。
 */
import { X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { Button } from "../common/Button.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { Modal } from "../modal.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";

export interface McpImportDialogProps {
	open: boolean;
	onClose: () => void;
	onSubmit: (jsonText: string, overwrite: boolean) => Promise<void>;
}

export function McpImportDialog({ open, onClose, onSubmit }: McpImportDialogProps): ReactNode {
	const { t } = useI18n();
	const [jsonText, setJsonText] = useState("");
	const [overwrite, setOverwrite] = useState(false);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);

	useEffect(() => {
		if (!open) {
			setError(undefined);
			setIsSubmitting(false);
			return;
		}
		setJsonText("");
		setOverwrite(false);
		setError(undefined);
	}, [open]);

	const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
		event.preventDefault();
		if (isSubmitting || jsonText.trim().length === 0) {
			return;
		}
		setIsSubmitting(true);
		setError(undefined);
		try {
			await onSubmit(jsonText, overwrite);
			onClose();
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : String(failure));
		} finally {
			setIsSubmitting(false);
		}
	};

	return (
		<Modal
			open={open}
			onClose={onClose}
			label={t("settings.mcpPage.importJson")}
			className="dialog is-mcp-edit"
		>
			<div className="prov-head">
				<h3 className="dialog-title">{t("settings.mcpPage.importJson")}</h3>
				<IconButton size="sm" aria-label={t("common.close")} onClick={onClose}>
					<X size={ICON_SIZE.lg} />
				</IconButton>
			</div>

			<form className="prov-body" onSubmit={(event) => void handleSubmit(event)}>
				<label className="set-field">
					<span className="set-label">JSON</span>
					<textarea
						rows={8}
						className="ui-input mcp-textarea mono"
						value={jsonText}
						disabled={isSubmitting}
						onChange={(e) => {
							setJsonText(e.target.value);
							setError(undefined);
						}}
						placeholder={t("settings.mcpPage.importPlaceholder")}
					/>
				</label>

				<div className="set-item">
					<div className="set-item-text">
						<span className="set-item-title">{t("settings.mcpPage.importOverwrite")}</span>
					</div>
					<div className="set-item-control">
						<input
							type="checkbox"
							role="switch"
							aria-checked={overwrite}
							aria-label={t("settings.mcpPage.importOverwrite")}
							className="set-switch"
							checked={overwrite}
							disabled={isSubmitting}
							onChange={(e) => setOverwrite(e.target.checked)}
						/>
					</div>
				</div>

				{error === undefined ? null : <p className="set-row-error">{error}</p>}

				<Button
					type="submit"
					variant="primary"
					size="md"
					className="host-add-submit"
					disabled={isSubmitting || jsonText.trim().length === 0}
				>
					{t("settings.mcpPage.importJson")}
				</Button>
			</form>
		</Modal>
	);
}
