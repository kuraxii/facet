/**
 * 设置页「添加 / 编辑 MCP 服务器」弹窗。
 *
 * 支持 stdio（命令、参数、工作目录、环境变量）与 Streamable HTTP（URL、请求头、OAuth 参数），
 * 以及通用说明、默认暴露策略（`exposure`）、超时与单工具覆写规则（`toolExposure`）。
 */

import type { McpExposure, McpServerConfig, McpServerRecord } from "@facet/protocol";
import { X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "../common/Button.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { Input } from "../common/Input.tsx";
import { Select } from "../common/select.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { Modal } from "../modal.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import {
	buildMcpConfigFromDraft,
	draftFromMcpRecord,
	type McpServerDraft,
	type McpTransportDraft,
} from "./mcp-form.ts";
import { SettingsSegmentedControl } from "./settings-layout.tsx";

export interface McpServerDialogProps {
	open: boolean;
	initialRecord?: McpServerRecord;
	onClose: () => void;
	onSubmit: (input: { name: string; config: McpServerConfig; previousName?: string }) => Promise<void>;
}

export function McpServerDialog({ open, initialRecord, onClose, onSubmit }: McpServerDialogProps): ReactNode {
	const { t } = useI18n();
	const isEditing = initialRecord !== undefined;
	const [draft, setDraft] = useState<McpServerDraft>(() => draftFromMcpRecord(initialRecord));
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);
	const nameInputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		if (!open) {
			setError(undefined);
			setIsSubmitting(false);
			return;
		}
		setDraft(draftFromMcpRecord(initialRecord));
		setError(undefined);
		setIsSubmitting(false);
		nameInputRef.current?.focus();
	}, [initialRecord, open]);

	const patch = (next: Partial<McpServerDraft>): void => {
		setDraft((cur) => ({ ...cur, ...next }));
		setError(undefined);
	};

	const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
		event.preventDefault();
		if (isSubmitting) {
			return;
		}
		const built = buildMcpConfigFromDraft(draft, initialRecord);
		if (!built.ok) {
			setError(t(built.errorKey));
			return;
		}
		setIsSubmitting(true);
		setError(undefined);
		try {
			await onSubmit({
				name: built.name,
				config: built.config,
				...(initialRecord !== undefined && initialRecord.name !== built.name
					? { previousName: initialRecord.name }
					: {}),
			});
			onClose();
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : String(failure));
		} finally {
			setIsSubmitting(false);
		}
	};

	const title = isEditing ? t("settings.mcpPage.editServer") : t("settings.mcpPage.addServer");
	const exposureOptions: { value: McpExposure; label: string }[] = [
		{ value: "codemode", label: t("settings.mcpPage.exposureCodemode") },
		{ value: "deferred", label: t("settings.mcpPage.exposureDeferred") },
		{ value: "direct", label: t("settings.mcpPage.exposureDirect") },
		{ value: "hidden", label: t("settings.mcpPage.exposureHidden") },
	];

	return (
		<Modal open={open} onClose={onClose} label={title} className="dialog is-mcp-edit">
			<div className="prov-head">
				<h3 className="dialog-title">{title}</h3>
				<IconButton size="sm" aria-label={t("common.close")} onClick={onClose}>
					<X size={ICON_SIZE.lg} />
				</IconButton>
			</div>

			<form className="prov-body" onSubmit={(event) => void handleSubmit(event)}>
				<div className="prov-pair">
					<label className="set-field">
						<span className="set-label">{t("settings.mcpPage.fieldName")}</span>
						<Input
							ref={nameInputRef}
							size="md"
							className="mono"
							value={draft.name}
							disabled={isSubmitting}
							onChange={(e) => patch({ name: e.target.value })}
							placeholder={t("settings.mcpPage.fieldNamePlaceholder")}
						/>
					</label>
					<div className="set-field">
						<span className="set-label">{t("settings.mcpPage.fieldTransport")}</span>
						<SettingsSegmentedControl<McpTransportDraft>
							value={draft.transport}
							options={[
								{ value: "stdio", label: "stdio" },
								{ value: "http", label: "HTTP" },
							]}
							ariaLabel={t("settings.mcpPage.fieldTransport")}
							disabled={isSubmitting}
							onChange={(transport) => patch({ transport })}
						/>
					</div>
				</div>

				{draft.transport === "stdio" ? (
					<>
						<label className="set-field">
							<span className="set-label">{t("settings.mcpPage.fieldCommand")}</span>
							<Input
								size="md"
								className="mono"
								value={draft.command}
								disabled={isSubmitting}
								onChange={(e) => patch({ command: e.target.value })}
								placeholder={t("settings.mcpPage.fieldCommandPlaceholder")}
							/>
						</label>
						<label className="set-field">
							<span className="set-label">{t("settings.mcpPage.fieldArgs")}</span>
							<Input
								size="md"
								className="mono"
								value={draft.argsText}
								disabled={isSubmitting}
								onChange={(e) => patch({ argsText: e.target.value })}
								placeholder={t("settings.mcpPage.fieldArgsPlaceholder")}
							/>
						</label>
						<label className="set-field">
							<span className="set-label">{t("settings.mcpPage.fieldCwd")}</span>
							<Input
								size="md"
								className="mono"
								value={draft.cwd}
								disabled={isSubmitting}
								onChange={(e) => patch({ cwd: e.target.value })}
							/>
						</label>
						<label className="set-field">
							<span className="set-label">{t("settings.mcpPage.fieldEnv")}</span>
							<textarea
								rows={3}
								className="ui-input mcp-textarea mono"
								value={draft.envText}
								disabled={isSubmitting}
								onChange={(e) => patch({ envText: e.target.value })}
							/>
						</label>
					</>
				) : (
					<>
						<label className="set-field">
							<span className="set-label">{t("settings.mcpPage.fieldUrl")}</span>
							<Input
								size="md"
								className="mono"
								value={draft.url}
								disabled={isSubmitting}
								onChange={(e) => patch({ url: e.target.value })}
								placeholder={t("settings.mcpPage.fieldUrlPlaceholder")}
							/>
						</label>
						<label className="set-field">
							<span className="set-label">{t("settings.mcpPage.fieldHeaders")}</span>
							<textarea
								rows={3}
								className="ui-input mcp-textarea mono"
								value={draft.headersText}
								disabled={isSubmitting}
								onChange={(e) => patch({ headersText: e.target.value })}
							/>
						</label>
						<div className="prov-pair">
							<label className="set-field">
								<span className="set-label">{t("settings.mcpPage.fieldOAuthClientId")}</span>
								<Input
									size="md"
									className="mono"
									value={draft.oauthClientId}
									disabled={isSubmitting}
									onChange={(e) => patch({ oauthClientId: e.target.value })}
								/>
							</label>
							<label className="set-field">
								<span className="set-label">{t("settings.mcpPage.fieldOAuthScope")}</span>
								<Input
									size="md"
									className="mono"
									value={draft.oauthScope}
									disabled={isSubmitting}
									onChange={(e) => patch({ oauthScope: e.target.value })}
								/>
							</label>
						</div>
					</>
				)}

				<div className="prov-pair">
					<div className="set-field">
						<span className="set-label">{t("settings.mcpPage.fieldExposure")}</span>
						<Select
							value={draft.exposure}
							options={exposureOptions}
							ariaLabel={t("settings.mcpPage.fieldExposure")}
							disabled={isSubmitting}
							onChange={(val) => patch({ exposure: val as McpExposure })}
						/>
					</div>
					<label className="set-field">
						<span className="set-label">{t("settings.mcpPage.fieldTimeout")}</span>
						<Input
							size="md"
							className="mono"
							value={draft.timeoutText}
							disabled={isSubmitting}
							onChange={(e) => patch({ timeoutText: e.target.value })}
							placeholder="60"
						/>
					</label>
				</div>

				<label className="set-field">
					<span className="set-label">{t("settings.mcpPage.fieldDescription")}</span>
					<Input
						size="md"
						value={draft.description}
						disabled={isSubmitting}
						onChange={(e) => patch({ description: e.target.value })}
					/>
				</label>

				<label className="set-field">
					<span className="set-label">{t("settings.mcpPage.fieldToolExposure")}</span>
					<textarea
						rows={2}
						className="ui-input mcp-textarea mono"
						value={draft.toolExposureText}
						disabled={isSubmitting}
						onChange={(e) => patch({ toolExposureText: e.target.value })}
					/>
				</label>

				{error === undefined ? null : <p className="set-row-error">{error}</p>}

				<Button type="submit" variant="primary" size="md" className="host-add-submit" disabled={isSubmitting}>
					{t("common.save")}
				</Button>
			</form>
		</Modal>
	);
}
