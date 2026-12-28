/**
 * 设置页的指令分节。
 *
 * 读写主机 pi 数据目录下的 APPEND_SYSTEM.md 与 AGENTS.md：前者由 pi 追加到系统提示词，
 * 后者作为 context file 加载。每张卡片独立保存，失败时保留输入并允许重试；全局指令卡片
 * 在本机存在 `~/.pi` 目录时额外提供同步到 pi 的按钮。
 */
import { useCallback, useEffect, useState } from "react";
import { Button } from "../common/Button.tsx";
import { ConfirmDialog } from "../common/ConfirmDialog.tsx";
import { LoadingBar } from "../common/LoadingBar.tsx";
import { Textarea } from "../common/Textarea.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import type { SettingsDataSource } from "./settings-data-source.ts";
import { StatusNote } from "./settings-layout.tsx";

interface PromptFileCardProps {
	title: string;
	loadPrompt?: () => Promise<{
		content: string;
		path: string;
		defaultContent?: string;
		piInstalled?: boolean;
	}>;
	savePrompt?: (content: string) => Promise<{ content: string; path: string }>;
	syncPrompt?: (content: string) => Promise<{ path: string }>;
}

function PromptFileCard({
	title,
	loadPrompt,
	savePrompt,
	syncPrompt,
}: PromptFileCardProps): React.JSX.Element {
	const { t } = useI18n();
	const [saved, setSaved] = useState<string | undefined>(undefined);
	const [value, setValue] = useState("");
	const [path, setPath] = useState("");
	const [defaultContent, setDefaultContent] = useState<string | undefined>(undefined);
	const [isLoading, setIsLoading] = useState(true);
	const [isSaving, setIsSaving] = useState(false);
	const [isSyncing, setIsSyncing] = useState(false);
	const [isResetting, setIsResetting] = useState(false);
	const [confirmResetOpen, setConfirmResetOpen] = useState(false);
	const [syncAvailable, setSyncAvailable] = useState(false);
	const [readError, setReadError] = useState<string | undefined>(undefined);
	const [saveError, setSaveError] = useState<string | undefined>(undefined);
	const [syncError, setSyncError] = useState<string | undefined>(undefined);
	const [resetError, setResetError] = useState<string | undefined>(undefined);

	const load = useCallback(async () => {
		if (loadPrompt === undefined) {
			setSaved("");
			setValue("");
			setDefaultContent(undefined);
			setSyncAvailable(false);
			setIsLoading(false);
			return;
		}
		setIsLoading(true);
		setReadError(undefined);
		try {
			const result = await loadPrompt();
			setSaved(result.content);
			setValue(result.content);
			setPath(result.path);
			setDefaultContent(result.defaultContent);
			setSyncAvailable(result.piInstalled === true);
		} catch (error) {
			setReadError(error instanceof Error ? error.message : String(error));
			setDefaultContent(undefined);
			setSyncAvailable(false);
		} finally {
			setIsLoading(false);
		}
	}, [loadPrompt]);

	useEffect(() => {
		void load();
	}, [load]);

	const save = useCallback(async (): Promise<void> => {
		if (savePrompt === undefined || saved === undefined || value === saved) {
			return;
		}
		setIsSaving(true);
		setSaveError(undefined);
		try {
			const result = await savePrompt(value);
			setSaved(result.content);
			setValue(result.content);
			setPath(result.path);
		} catch (error) {
			setSaveError(error instanceof Error ? error.message : String(error));
		} finally {
			setIsSaving(false);
		}
	}, [savePrompt, saved, value]);

	const sync = useCallback(async (): Promise<void> => {
		if (syncPrompt === undefined || saved === undefined) {
			return;
		}
		setIsSyncing(true);
		setSyncError(undefined);
		try {
			let content = value;
			if (value !== saved) {
				if (savePrompt === undefined) {
					return;
				}
				const result = await savePrompt(value);
				setSaved(result.content);
				setValue(result.content);
				setPath(result.path);
				content = result.content;
			}
			await syncPrompt(content);
		} catch (error) {
			setSyncError(error instanceof Error ? error.message : String(error));
		} finally {
			setIsSyncing(false);
		}
	}, [savePrompt, syncPrompt, saved, value]);

	const resetToDefault = useCallback(async (): Promise<void> => {
		if (savePrompt === undefined || defaultContent === undefined) {
			return;
		}
		setIsResetting(true);
		setResetError(undefined);
		try {
			const result = await savePrompt(defaultContent);
			setSaved(result.content);
			setValue(result.content);
			setPath(result.path);
			setSaveError(undefined);
			setSyncError(undefined);
			setConfirmResetOpen(false);
		} catch (error) {
			setResetError(error instanceof Error ? error.message : String(error));
		} finally {
			setIsResetting(false);
		}
	}, [defaultContent, savePrompt]);

	const isDirty = saved !== undefined && value !== saved;
	const isBusy = isSaving || isSyncing || isResetting;
	const canSave = savePrompt !== undefined && isDirty && !isBusy;
	const showReset = defaultContent !== undefined && savePrompt !== undefined;
	const canReset =
		showReset && saved !== undefined && (value !== defaultContent || saved !== defaultContent) && !isBusy;
	const showSync = syncPrompt !== undefined && syncAvailable;

	return (
		<section className="set-prompt-group">
			<div className="set-prompt-head">
				<h3 className="set-prompt-group-title">{title}</h3>
				{path.length > 0 ? (
					<p className="set-prompt-path" title={path}>
						{path}
					</p>
				) : null}
			</div>
			<div className="set-prompt-card">
				<LoadingBar active={isLoading} />
				{readError === undefined ? null : (
					<StatusNote message={t("settings.readFailed", { error: readError })} onRetry={() => void load()} />
				)}
				{!isLoading && readError === undefined ? (
					<>
						<div className="set-prompt-editor">
							<Textarea
								variant="ghost"
								className="set-prompt-textarea"
								value={value}
								disabled={savePrompt === undefined}
								onChange={(event) => {
									setValue(event.target.value);
									setSaveError(undefined);
									setSyncError(undefined);
								}}
								aria-label={title}
							/>
						</div>
						{saveError === undefined ? null : (
							<StatusNote
								message={t("settings.saveFailed", { error: saveError })}
								onRetry={() => void save()}
							/>
						)}
						{syncError === undefined ? null : (
							<StatusNote
								message={t("settings.promptPage.syncFailed", { error: syncError })}
								onRetry={() => void sync()}
							/>
						)}
						<div className="set-prompt-footer">
							{showReset ? (
								<Button
									variant="secondary"
									size="sm"
									disabled={!canReset}
									onClick={() => {
										setResetError(undefined);
										setConfirmResetOpen(true);
									}}
								>
									{t("settings.promptPage.resetDefault")}
								</Button>
							) : null}
							{showSync ? (
								<Button variant="secondary" size="sm" disabled={isBusy} onClick={() => void sync()}>
									{t("settings.promptPage.syncPi")}
								</Button>
							) : null}
							<Button variant="primary" size="sm" disabled={!canSave} onClick={() => void save()}>
								{t("settings.promptPage.save")}
							</Button>
						</div>
					</>
				) : null}
			</div>
			<ConfirmDialog
				open={confirmResetOpen}
				title={t("settings.promptPage.resetConfirmTitle", { title })}
				description={t("settings.promptPage.resetConfirmBody")}
				confirmLabel={t("settings.promptPage.resetDefault")}
				tone="caution"
				busy={isResetting}
				error={resetError}
				onCancel={() => {
					setResetError(undefined);
					setConfirmResetOpen(false);
				}}
				onConfirm={() => void resetToDefault()}
			/>
		</section>
	);
}

/** 指令设置。 */
export function PromptSection({ data }: { data: SettingsDataSource }): React.JSX.Element {
	const { t } = useI18n();
	return (
		<div className="set-prompt-page">
			<PromptFileCard
				title={t("settings.promptPage.appendTitle")}
				loadPrompt={data.loadAppendPrompt}
				savePrompt={data.saveAppendPrompt}
			/>
			<PromptFileCard
				title={t("settings.promptPage.globalTitle")}
				loadPrompt={data.loadAgentsPrompt}
				savePrompt={data.saveAgentsPrompt}
				syncPrompt={data.syncAgentsPromptToPi}
			/>
		</div>
	);
}
