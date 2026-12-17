/**
 * 设置页的指令分节。
 *
 * 直接读写主机 pi 数据目录下的用户级 AGENTS.md；pi 启动会话时会把它作为 context file
 * 加载进系统提示词。点「保存指令」显式提交，失败时保留输入并允许重试。
 */
import { useCallback, useEffect, useState } from "react";
import { Button } from "../common/Button.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import type { SettingsDataSource } from "./settings-data-source.ts";
import { StatusNote } from "./settings-layout.tsx";

/** 指令设置。 */
export function PromptSection({ data }: { data: SettingsDataSource }): React.JSX.Element {
	const { t } = useI18n();
	const [saved, setSaved] = useState<string | undefined>(undefined);
	const [value, setValue] = useState("");
	const [path, setPath] = useState("");
	const [isLoading, setIsLoading] = useState(true);
	const [isSaving, setIsSaving] = useState(false);
	const [readError, setReadError] = useState<string | undefined>(undefined);
	const [saveError, setSaveError] = useState<string | undefined>(undefined);

	const load = useCallback(async () => {
		if (data.loadAgentsPrompt === undefined) {
			setSaved("");
			setValue("");
			setIsLoading(false);
			return;
		}
		setIsLoading(true);
		setReadError(undefined);
		try {
			const result = await data.loadAgentsPrompt();
			setSaved(result.content);
			setValue(result.content);
			setPath(result.path);
		} catch (error) {
			setReadError(error instanceof Error ? error.message : String(error));
		} finally {
			setIsLoading(false);
		}
	}, [data]);

	useEffect(() => {
		void load();
	}, [load]);

	const save = useCallback(async (): Promise<void> => {
		if (data.saveAgentsPrompt === undefined || saved === undefined || value === saved) {
			return;
		}
		setIsSaving(true);
		setSaveError(undefined);
		try {
			const result = await data.saveAgentsPrompt(value);
			setSaved(result.content);
			setValue(result.content);
			setPath(result.path);
		} catch (error) {
			setSaveError(error instanceof Error ? error.message : String(error));
		} finally {
			setIsSaving(false);
		}
	}, [data, saved, value]);

	const isDirty = saved !== undefined && value !== saved;
	const canSave = data.saveAgentsPrompt !== undefined && isDirty && !isSaving;

	return (
		<section className="set-prompt-page">
			<h3 className="set-prompt-group-title">{t("settings.promptPage.globalTitle")}</h3>
			<div className="set-prompt-card">
				{path.length > 0 ? (
					<p className="set-prompt-path" title={path}>
						{path}
					</p>
				) : null}
				{readError === undefined ? null : (
					<StatusNote message={t("settings.readFailed", { error: readError })} onRetry={() => void load()} />
				)}
				{isLoading ? <p className="set-hint">{t("settings.loading")}</p> : null}
				{!isLoading && readError === undefined ? (
					<>
						<textarea
							className="ui-input set-prompt-textarea"
							value={value}
							disabled={data.saveAgentsPrompt === undefined}
							onChange={(event) => {
								setValue(event.target.value);
								setSaveError(undefined);
							}}
							aria-label={t("settings.promptPage.globalTitle")}
						/>
						{saveError === undefined ? null : (
							<StatusNote
								message={t("settings.saveFailed", { error: saveError })}
								onRetry={() => void save()}
							/>
						)}
						<div className="set-prompt-footer">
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
