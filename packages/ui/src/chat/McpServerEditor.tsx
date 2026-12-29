/**
 * 设置页「主机 → MCP」内的内联新增 / 编辑服务器视图。
 *
 * 替代局促的弹窗，直接在设置右侧内容区展开宽敞的纵向表单：上方提供「← 返回」，
 * 常用字段（名称与工具前缀、写入位置、传输方式、命令/参数或 URL、说明、工具加载方式与实时说明）
 * 直接平铺；环境变量、工作目录、请求头、OAuth 与超时收进可折叠的「高级设置」。
 */
import type { McpConfigScope, McpExposure, McpServerConfig, McpServerRecord } from "@facet/protocol";
import { ArrowLeft, ChevronDown, ChevronRight } from "@facet/ui-primitives/icons";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "../common/Button.tsx";
import { Disclosure } from "../common/Disclosure.tsx";
import { Input } from "../common/Input.tsx";
import { Textarea } from "../common/Textarea.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import {
	buildMcpConfigFromDraft,
	draftFromMcpRecord,
	type McpServerDraft,
	type McpTransportDraft,
} from "./mcp-form.ts";
import { SettingsSegmentedControl } from "./settings-layout.tsx";

export interface McpServerEditorProps {
	/** 正在编辑的记录；为空表示新增服务器 */
	initialRecord?: McpServerRecord;
	/** 当前选中的项目目录；为空表示全局作用域 */
	activeCwd?: string;
	/** 返回列表视图 */
	onCancel: () => void;
	/** 提交保存 */
	onSubmit: (input: {
		name: string;
		config: McpServerConfig;
		scope: McpConfigScope;
		previousName?: string;
	}) => Promise<void>;
}

function hasAdvancedValues(draft: McpServerDraft): boolean {
	return (
		draft.cwd.trim().length > 0 ||
		draft.envText.trim().length > 0 ||
		draft.headersText.trim().length > 0 ||
		draft.oauthClientId.trim().length > 0 ||
		draft.oauthScope.trim().length > 0 ||
		draft.timeoutText.trim().length > 0
	);
}

export function McpServerEditor({
	initialRecord,
	activeCwd,
	onCancel,
	onSubmit,
}: McpServerEditorProps): ReactNode {
	const { t } = useI18n();
	const isEditing = initialRecord !== undefined;
	const isBuiltin = initialRecord?.builtin === true;
	const [draft, setDraft] = useState<McpServerDraft>(() => draftFromMcpRecord(initialRecord));
	const [targetScope, setTargetScope] = useState<McpConfigScope>(
		initialRecord?.scope ?? (activeCwd !== undefined ? "project" : "global"),
	);
	const [showAdvanced, setShowAdvanced] = useState<boolean>(() =>
		hasAdvancedValues(draftFromMcpRecord(initialRecord)),
	);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);
	const nameInputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		const nextDraft = draftFromMcpRecord(initialRecord);
		setDraft(nextDraft);
		setTargetScope(initialRecord?.scope ?? (activeCwd !== undefined ? "project" : "global"));
		setShowAdvanced(hasAdvancedValues(nextDraft));
		setError(undefined);
		setIsSubmitting(false);
		nameInputRef.current?.focus();
	}, [activeCwd, initialRecord]);

	const patch = (next: Partial<McpServerDraft>): void => {
		setDraft((cur) => ({ ...cur, ...next }));
		setError(undefined);
	};

	const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
		event.preventDefault();
		if (isSubmitting) {
			return;
		}
		if (isBuiltin && initialRecord !== undefined) {
			setIsSubmitting(true);
			setError(undefined);
			try {
				await onSubmit({
					name: initialRecord.name,
					config: {
						...(initialRecord.config.enabled === undefined ? {} : { enabled: initialRecord.config.enabled }),
						exposure: draft.exposure,
					},
					scope: "global",
				});
				onCancel();
			} catch (failure) {
				setError(failure instanceof Error ? failure.message : String(failure));
			} finally {
				setIsSubmitting(false);
			}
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
				scope: targetScope,
				...(initialRecord !== undefined && initialRecord.name !== built.name
					? { previousName: initialRecord.name }
					: {}),
			});
			onCancel();
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : String(failure));
		} finally {
			setIsSubmitting(false);
		}
	};

	const title = isEditing ? t("settings.mcpPage.editServer") : t("settings.mcpPage.addServer");
	const prefixName = draft.name.trim() || "<name>";
	const exposureOptions: { value: McpExposure; label: string }[] = [
		{ value: "codemode", label: t("settings.mcpPage.exposureCodemode") },
		{ value: "deferred", label: t("settings.mcpPage.exposureDeferred") },
		{ value: "direct", label: t("settings.mcpPage.exposureDirect") },
		{ value: "hidden", label: t("settings.mcpPage.exposureHidden") },
	];
	const exposureDescription =
		draft.exposure === "codemode"
			? t("settings.mcpPage.exposureDescCodemode")
			: draft.exposure === "deferred"
				? t("settings.mcpPage.exposureDescDeferred")
				: draft.exposure === "direct"
					? t("settings.mcpPage.exposureDescDirect")
					: t("settings.mcpPage.exposureDescHidden");

	return (
		<div className="mcp-editor">
			<div className="mcp-editor-head">
				<Button size="sm" variant="ghost" className="mcp-editor-back" onClick={onCancel}>
					<ArrowLeft size={ICON_SIZE.sm} />
					{t("settings.mcpPage.back")}
				</Button>
				<h3 className="mcp-editor-title">{title}</h3>
			</div>

			<form className="mcp-editor-form" onSubmit={(event) => void handleSubmit(event)}>
				{isBuiltin ? (
					<div className="set-field">
						<span className="set-label">{initialRecord?.name}</span>
						<span className="set-hint mono">
							{t("settings.mcpPage.namePrefixHint", { name: prefixName })}
						</span>
						{initialRecord?.config.description ? (
							<span className="set-hint">{initialRecord.config.description}</span>
						) : null}
					</div>
				) : (
					<>
						<label className="set-field">
							<span className="set-label">{t("settings.mcpPage.fieldName")}</span>
							<Input
								ref={nameInputRef}
								size="md"
								value={draft.name}
								disabled={isSubmitting}
								onChange={(e) => patch({ name: e.target.value })}
								placeholder={t("settings.mcpPage.fieldNamePlaceholder")}
							/>
							<span className="set-hint mono">
								{t("settings.mcpPage.namePrefixHint", { name: prefixName })}
							</span>
						</label>

						<div className={activeCwd !== undefined ? "mcp-editor-row" : "mcp-editor-row is-single"}>
							{activeCwd !== undefined ? (
								<div className="set-field">
									<span className="set-label">{t("settings.mcpPage.writeScope")}</span>
									<SettingsSegmentedControl<McpConfigScope>
										value={targetScope}
										options={[
											{ value: "global", label: t("settings.mcpPage.writeScopeGlobal") },
											{ value: "project", label: t("settings.mcpPage.writeScopeProject") },
										]}
										ariaLabel={t("settings.mcpPage.writeScope")}
										disabled={isSubmitting || isEditing}
										onChange={setTargetScope}
									/>
								</div>
							) : null}
							<div className="set-field">
								<span className="set-label">{t("settings.mcpPage.fieldTransport")}</span>
								<SettingsSegmentedControl<McpTransportDraft>
									value={draft.transport}
									options={[
										{ value: "stdio", label: t("settings.mcpPage.transportStdio") },
										{ value: "http", label: t("settings.mcpPage.transportHttp") },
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
										value={draft.argsText}
										disabled={isSubmitting}
										onChange={(e) => patch({ argsText: e.target.value })}
										placeholder={t("settings.mcpPage.fieldArgsPlaceholder")}
									/>
								</label>
							</>
						) : (
							<label className="set-field">
								<span className="set-label">{t("settings.mcpPage.fieldUrl")}</span>
								<Input
									size="md"
									value={draft.url}
									disabled={isSubmitting}
									onChange={(e) => patch({ url: e.target.value })}
									placeholder={t("settings.mcpPage.fieldUrlPlaceholder")}
								/>
							</label>
						)}

						<label className="set-field">
							<span className="set-label">{t("settings.mcpPage.fieldDescription")}</span>
							<Textarea
								rows={3}
								value={draft.description}
								disabled={isSubmitting}
								onChange={(e) => patch({ description: e.target.value })}
							/>
						</label>
					</>
				)}

				<div className="set-field">
					<span className="set-label">{t("settings.mcpPage.fieldExposure")}</span>
					<div>
						<SettingsSegmentedControl<McpExposure>
							value={draft.exposure}
							options={exposureOptions}
							ariaLabel={t("settings.mcpPage.fieldExposure")}
							disabled={isSubmitting}
							onChange={(exposure) => patch({ exposure })}
						/>
					</div>
					<span className="set-hint">{exposureDescription}</span>
				</div>

				{isBuiltin ? null : (
					<div className="mcp-editor-advanced">
						<Disclosure
							open={showAdvanced}
							indicator={false}
							className="mcp-editor-advanced-toggle"
							onClick={() => setShowAdvanced((open) => !open)}
						>
							{showAdvanced ? <ChevronDown size={ICON_SIZE.sm} /> : <ChevronRight size={ICON_SIZE.sm} />}
							<span>{t("settings.mcpPage.advancedSettings")}</span>
						</Disclosure>

						{showAdvanced ? (
							<div className="mcp-editor-advanced-body">
								{draft.transport === "stdio" ? (
									<>
										<label className="set-field">
											<span className="set-label">{t("settings.mcpPage.fieldCwd")}</span>
											<Input
												size="md"
												value={draft.cwd}
												disabled={isSubmitting}
												onChange={(e) => patch({ cwd: e.target.value })}
											/>
										</label>
										<label className="set-field">
											<span className="set-label">{t("settings.mcpPage.fieldEnv")}</span>
											<Textarea
												rows={3}
												value={draft.envText}
												disabled={isSubmitting}
												onChange={(e) => patch({ envText: e.target.value })}
											/>
										</label>
									</>
								) : (
									<>
										<label className="set-field">
											<span className="set-label">{t("settings.mcpPage.fieldHeaders")}</span>
											<Textarea
												rows={3}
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
													value={draft.oauthClientId}
													disabled={isSubmitting}
													onChange={(e) => patch({ oauthClientId: e.target.value })}
												/>
											</label>
											<label className="set-field">
												<span className="set-label">{t("settings.mcpPage.fieldOAuthScope")}</span>
												<Input
													size="md"
													value={draft.oauthScope}
													disabled={isSubmitting}
													onChange={(e) => patch({ oauthScope: e.target.value })}
												/>
											</label>
										</div>
									</>
								)}

								<label className="set-field">
									<span className="set-label">{t("settings.mcpPage.fieldTimeout")}</span>
									<Input
										size="md"
										value={draft.timeoutText}
										disabled={isSubmitting}
										onChange={(e) => patch({ timeoutText: e.target.value })}
										placeholder="60"
									/>
								</label>
							</div>
						) : null}
					</div>
				)}

				{initialRecord !== undefined && !isBuiltin ? (
					<span className="set-hint mono ell">
						{t("settings.mcpPage.configSourcePath", { path: initialRecord.source })}
					</span>
				) : null}

				{error === undefined ? null : <p className="set-row-error">{error}</p>}

				<div className="mcp-editor-footer">
					<Button variant="ghost" size="md" disabled={isSubmitting} onClick={onCancel}>
						{t("common.cancel")}
					</Button>
					<Button type="submit" variant="primary" size="md" disabled={isSubmitting}>
						{t("common.save")}
					</Button>
				</div>
			</form>
		</div>
	);
}
