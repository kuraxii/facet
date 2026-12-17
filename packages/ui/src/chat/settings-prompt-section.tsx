/**
 * 设置页的系统提示词分节。
 *
 * 内容追加到系统提示词末尾，与 pi 的 `APPEND_SYSTEM.md` 共用同一个追加槽位；空串表示不追加。
 */
import type { FacetSettings } from "@facet/protocol";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { SettingsGroup, SettingsRow } from "./settings-layout.tsx";

/** 系统提示词设置。 */
export function PromptSection({
	draft,
	patch,
}: {
	draft: FacetSettings;
	patch: (change: (current: FacetSettings) => FacetSettings) => void;
}): React.JSX.Element {
	const { t } = useI18n();
	return (
		<SettingsGroup label={t("settings.prompt")}>
			<SettingsRow title={t("settings.promptPage.append")} isStacked>
				<textarea
					rows={8}
					className="ui-input set-textarea"
					value={draft.prompt.append}
					onChange={(event) =>
						patch((current) => ({
							...current,
							prompt: { ...current.prompt, append: event.target.value },
						}))
					}
					aria-label={t("settings.promptPage.append")}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
}
