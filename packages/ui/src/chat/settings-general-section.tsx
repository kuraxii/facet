/**
 * 设置页的通用分节。
 *
 * 承载通用偏好（界面语言、界面缩放、桌面通知过滤）以及本机自动化的调度设置（并发上限）。
 */
import type { LanguageSetting } from "@facet/i18n";
import {
	AUTOMATION_MAX_CONCURRENT_LIMIT,
	AUTOMATION_MIN_CONCURRENT,
	type NotificationSettings,
} from "@facet/protocol";
import { useEffect, useState } from "react";
import { Input } from "../common/Input.tsx";
import { Select } from "../common/select.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import type { AutomationSettingsSource } from "./settings-data-source.ts";
import { SettingsGroup, SettingsRow } from "./settings-layout.tsx";
import { UI_SCALE_STEPS } from "./ui-scale.ts";

/** 通用设置分节参数。 */
export interface GeneralSectionProps {
	/** 本机界面缩放百分比；不传时不显示这一项 */
	uiScale?: number | undefined;
	/** 修改本机界面缩放 */
	onUiScaleChange?: ((scale: number) => void) | undefined;
	/** 本机语言设置；不传时不显示语言项 */
	languageSetting?: LanguageSetting | undefined;
	/** 修改本机语言 */
	onLanguageChange?: ((setting: LanguageSetting) => void) | undefined;
	/** 本机桌面通知设置；不传时不显示通知分组 */
	localNotifications?: NotificationSettings | undefined;
	/** 修改本机桌面通知设置 */
	onLocalNotificationsChange?: ((next: NotificationSettings) => void) | undefined;
	/** 自动化调度设置入口；不传时不显示自动化分组 */
	automationSettings?: AutomationSettingsSource | undefined;
}

/** 自动化调度设置分组：读并发上限，失焦或回车时保存。 */
function AutomationSchedulerGroup({ source }: { source: AutomationSettingsSource }): React.JSX.Element {
	const { t } = useI18n();
	const [saved, setSaved] = useState<number | undefined>(undefined);
	const [draft, setDraft] = useState("");
	const [error, setError] = useState<string | undefined>(undefined);

	useEffect(() => {
		let cancelled = false;
		void source
			.load()
			.then((loaded) => {
				if (!cancelled) {
					setSaved(loaded.maxConcurrent);
					setDraft(String(loaded.maxConcurrent));
				}
			})
			.catch((failure: unknown) => {
				if (!cancelled) {
					setError(failure instanceof Error ? failure.message : String(failure));
				}
			});
		return () => {
			cancelled = true;
		};
	}, [source]);

	const commit = async (): Promise<void> => {
		if (saved === undefined) {
			return;
		}
		const parsed = Number(draft);
		if (!Number.isFinite(parsed)) {
			setDraft(String(saved));
			return;
		}
		if (parsed === saved) {
			return;
		}
		try {
			const next = await source.save({ maxConcurrent: parsed });
			setSaved(next.maxConcurrent);
			setDraft(String(next.maxConcurrent));
			setError(undefined);
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : String(failure));
		}
	};

	return (
		<SettingsGroup label={t("settings.automations")}>
			<SettingsRow title={t("settings.automationsPage.maxConcurrent")} description={error}>
				<Input
					size="md"
					type="number"
					min={AUTOMATION_MIN_CONCURRENT}
					max={AUTOMATION_MAX_CONCURRENT_LIMIT}
					value={draft}
					aria-label={t("settings.automationsPage.maxConcurrent")}
					onChange={(event) => setDraft(event.target.value)}
					onBlur={() => void commit()}
					onKeyDown={(event) => {
						if (event.key === "Enter") {
							event.preventDefault();
							void commit();
						}
					}}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
}

/** 通用设置。 */
export function GeneralSection({
	uiScale,
	onUiScaleChange,
	languageSetting,
	onLanguageChange,
	localNotifications,
	onLocalNotificationsChange,
	automationSettings,
}: GeneralSectionProps): React.JSX.Element {
	const { t } = useI18n();
	const hasLocalGroup =
		(languageSetting !== undefined && onLanguageChange !== undefined) ||
		(uiScale !== undefined && onUiScaleChange !== undefined);
	const hasNotificationGroup = localNotifications !== undefined && onLocalNotificationsChange !== undefined;

	return (
		<section className="set-section">
			{hasLocalGroup ? (
				<SettingsGroup label={t("settings.local")}>
					{languageSetting === undefined || onLanguageChange === undefined ? null : (
						<SettingsRow title={t("settings.language")}>
							<Select
								value={languageSetting}
								options={[
									{ value: "auto", label: t("language.system") },
									{ value: "en", label: t("language.en") },
									{ value: "zh-CN", label: t("language.zh-CN") },
								]}
								onChange={(value) => onLanguageChange(value as LanguageSetting)}
								ariaLabel={t("settings.language")}
							/>
						</SettingsRow>
					)}
					{uiScale === undefined || onUiScaleChange === undefined ? null : (
						<SettingsRow title={t("settings.uiScale")}>
							<Select
								value={String(uiScale)}
								options={UI_SCALE_STEPS.map((step) => ({ value: String(step), label: `${step}%` }))}
								onChange={(value) => onUiScaleChange(Number(value))}
								ariaLabel={t("settings.uiScale")}
							/>
						</SettingsRow>
					)}
				</SettingsGroup>
			) : null}

			{hasNotificationGroup ? (
				<SettingsGroup label={t("settings.generalPage.notifications")}>
					<SettingsRow title={t("settings.generalPage.notifyEnabled")}>
						<input
							type="checkbox"
							role="switch"
							aria-checked={localNotifications.enabled}
							className="set-switch"
							checked={localNotifications.enabled}
							onChange={(event) =>
								onLocalNotificationsChange({ ...localNotifications, enabled: event.target.checked })
							}
							aria-label={t("settings.generalPage.notifyEnabled")}
						/>
					</SettingsRow>
					<SettingsRow title={t("settings.generalPage.notifySettled")}>
						<input
							type="checkbox"
							role="switch"
							aria-checked={localNotifications.onSettled}
							className="set-switch"
							disabled={!localNotifications.enabled}
							checked={localNotifications.onSettled}
							onChange={(event) =>
								onLocalNotificationsChange({ ...localNotifications, onSettled: event.target.checked })
							}
							aria-label={t("settings.generalPage.notifySettled")}
						/>
					</SettingsRow>
					<SettingsRow title={t("settings.generalPage.notifyNeedsInput")}>
						<input
							type="checkbox"
							role="switch"
							aria-checked={localNotifications.onNeedsInput}
							className="set-switch"
							disabled={!localNotifications.enabled}
							checked={localNotifications.onNeedsInput}
							onChange={(event) =>
								onLocalNotificationsChange({ ...localNotifications, onNeedsInput: event.target.checked })
							}
							aria-label={t("settings.generalPage.notifyNeedsInput")}
						/>
					</SettingsRow>
				</SettingsGroup>
			) : null}

			{automationSettings === undefined ? null : <AutomationSchedulerGroup source={automationSettings} />}
		</section>
	);
}
