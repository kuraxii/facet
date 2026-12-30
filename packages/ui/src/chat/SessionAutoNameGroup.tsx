/**
 * 会话自动命名设置分组。
 *
 * 位于「模型」设置页：管理新会话自动命名的开关、模型、思考档位、最大长度与自定义提示词。
 * 模型与思考档位默认留空，即跟随 Facet 默认模型与默认思考档位。
 */
import {
	DEFAULT_SESSION_AUTO_NAME_SETTINGS,
	type ModelInfo,
	SESSION_AUTO_NAME_LENGTH,
	type SessionAutoNameSettings,
	type ThinkingLevel,
} from "@facet/protocol";
import { useEffect, useState } from "react";
import { Input } from "../common/Input.tsx";
import { Switch } from "../common/Switch.tsx";
import { Select, type SelectOption } from "../common/select.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { SettingsGroup, SettingsRow } from "./settings-layout.tsx";

const THINKING_LEVEL_OPTIONS: readonly ThinkingLevel[] = [
	"off",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
];

/** 构建命名模型下拉选项：首项始终为「跟随默认」。 */
function autoNameModelOptions(
	current: string,
	usable: readonly ModelInfo[] | undefined,
	followLabel: string,
): SelectOption[] {
	const options: SelectOption[] = [{ value: "", label: followLabel }];
	for (const model of usable ?? []) {
		options.push({ value: `${model.provider}/${model.id}`, label: `${model.provider} / ${model.name}` });
	}
	if (current.length > 0 && !options.some((item) => item.value === current)) {
		options.push({ value: current, label: current });
	}
	return options;
}

/** 自动命名设置分组参数。 */
export interface SessionAutoNameGroupProps {
	/** 当前自动命名设置 */
	value: SessionAutoNameSettings | undefined;
	/** 修改自动命名设置 */
	onChange: (next: SessionAutoNameSettings) => void;
	/** 当前可用模型清单 */
	usableModels: readonly ModelInfo[] | undefined;
}

/** 会话自动命名设置分组。 */
export function SessionAutoNameGroup({
	value,
	onChange,
	usableModels,
}: SessionAutoNameGroupProps): React.JSX.Element {
	const { t } = useI18n();
	const current = value ?? DEFAULT_SESSION_AUTO_NAME_SETTINGS;
	const followLabel = t("settings.modelsPage.autoNameFollowDefault");
	const [lengthDraft, setLengthDraft] = useState(String(current.maxNameLength));

	useEffect(() => {
		setLengthDraft(String(current.maxNameLength));
	}, [current.maxNameLength]);

	const update = (patch: Partial<SessionAutoNameSettings>): void => {
		onChange({ ...current, ...patch });
	};

	const commitMaxLength = (): void => {
		const parsed = Number(lengthDraft);
		if (!Number.isFinite(parsed)) {
			setLengthDraft(String(current.maxNameLength));
			return;
		}
		const clamped = Math.min(
			SESSION_AUTO_NAME_LENGTH.max,
			Math.max(SESSION_AUTO_NAME_LENGTH.min, Math.round(parsed)),
		);
		setLengthDraft(String(clamped));
		if (clamped !== current.maxNameLength) {
			update({ maxNameLength: clamped });
		}
	};

	return (
		<SettingsGroup label={t("settings.modelsPage.autoNameGroup")}>
			<SettingsRow title={t("settings.modelsPage.autoNameEnabled")}>
				<Switch
					checked={current.enabled}
					onCheckedChange={(enabled) => update({ enabled })}
					aria-label={t("settings.modelsPage.autoNameEnabled")}
				/>
			</SettingsRow>
			{current.enabled ? (
				<>
					<SettingsRow title={t("settings.modelsPage.autoNameModel")}>
						<Select
							value={current.model}
							options={autoNameModelOptions(current.model, usableModels, followLabel)}
							disabled={usableModels === undefined}
							onChange={(model) => update({ model })}
							ariaLabel={t("settings.modelsPage.autoNameModel")}
						/>
					</SettingsRow>
					<SettingsRow title={t("settings.modelsPage.autoNameThinking")}>
						<Select
							value={current.thinkingLevel}
							options={[
								{ value: "", label: followLabel },
								...THINKING_LEVEL_OPTIONS.map((level) => ({ value: level, label: level })),
							]}
							onChange={(thinkingLevel) => update({ thinkingLevel: thinkingLevel as ThinkingLevel | "" })}
							ariaLabel={t("settings.modelsPage.autoNameThinking")}
						/>
					</SettingsRow>
					<SettingsRow title={t("settings.modelsPage.autoNameMaxLength")}>
						<Input
							size="md"
							type="number"
							min={SESSION_AUTO_NAME_LENGTH.min}
							max={SESSION_AUTO_NAME_LENGTH.max}
							value={lengthDraft}
							aria-label={t("settings.modelsPage.autoNameMaxLength")}
							onChange={(event) => setLengthDraft(event.target.value)}
							onBlur={commitMaxLength}
							onKeyDown={(event) => {
								if (event.key === "Enter") {
									event.preventDefault();
									commitMaxLength();
								}
							}}
						/>
					</SettingsRow>
					<SettingsRow title={t("settings.modelsPage.autoNamePrompt")}>
						<Input
							size="md"
							value={current.summaryPrompt}
							placeholder={t("settings.modelsPage.autoNamePromptPlaceholder")}
							aria-label={t("settings.modelsPage.autoNamePrompt")}
							onChange={(event) => update({ summaryPrompt: event.target.value })}
						/>
					</SettingsRow>
				</>
			) : null}
		</SettingsGroup>
	);
}
