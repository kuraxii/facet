/**
 * 设置页的指令分节。
 *
 * 读写主机 pi 数据目录下的 APPEND_SYSTEM.md 与 AGENTS.md：前者由 pi 追加到系统提示词，
 * 后者作为 context file 加载。每张卡片独立保存，失败时保留输入并允许重试；全局指令卡片
 * 在本机存在 `~/.pi` 目录时额外提供同步到 pi 的按钮。
 */
import { useCallback, useEffect, useState } from "react";
import { Button } from "../common/Button.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import type { SettingsDataSource } from "./settings-data-source.ts";
import { StatusNote } from "./settings-layout.tsx";

interface PromptFileCardProps {
	title: string;
	loadPrompt?: () => Promise<{ content: string; path: string; piInstalled?: boolean }>;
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
	const [isLoading, setIsLoading] = useState(true);
	const [isSaving, setIsSaving] = useState(false);
	const [isSyncing, setIsSyncing] = useState(false);
	const [syncAvailable, setSyncAvailable] = useState(false);
	const [readError, setReadError] = useState<string | undefined>(undefined);
	const [saveError, setSaveError] = useState<string | undefined>(undefined);
	const [syncError, setSyncError] = useState<string | undefined>(undefined);

	const load = useCallback(async () => {
		if (loadPrompt === undefined) {
			setSaved("");
			setValue("");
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
			setSyncAvailable(result.piInstalled === true);
		} catch (error) {
			setReadError(error instanceof Error ? error.message : String(error));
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

	const isDirty = saved !== undefined && value !== saved;
	const canSave = savePrompt !== undefined && isDirty && !isSaving && !isSyncing;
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
				{readError === undefined ? null : (
					<StatusNote message={t("settings.readFailed", { error: readError })} onRetry={() => void load()} />
				)}
				{isLoading ? <p className="set-hint">{t("settings.loading")}</p> : null}
				{!isLoading && readError === undefined ? (
					<>
						<div className="set-prompt-editor">
							<textarea
								className="ui-input set-prompt-textarea"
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
							{showSync ? (
								<Button
									variant="secondary"
									size="sm"
									disabled={isSaving || isSyncing}
									onClick={() => void sync()}
								>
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
