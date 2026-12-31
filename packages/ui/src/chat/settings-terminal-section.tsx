/**
 * 设置页的终端分节。
 *
 * 终端跑在主机的 pty 子进程里，「用哪个 shell」只有主机知道：它探测本机装了哪些（Windows 上
 * 是 pwsh 7 / Windows PowerShell / Git Bash / WSL / cmd，POSIX 上是 `$SHELL`），这里只把清单
 * 摆成一个下拉。选中项存进设置，新建终端时由主机按它解析路径与启动参数。
 *
 * 清单是主机此刻的状态，不是设置的一部分：切走再回来要重取，读不到就在原地说事实并给重试。
 */
import type {
	FacetSettings,
	TerminalCursorStyle,
	TerminalLocalSettings,
	TerminalPlacement,
	TerminalProfileInfo,
} from "@facet/protocol";
import { useCallback, useEffect, useState } from "react";
import { Input } from "../common/Input.tsx";
import { Switch } from "../common/Switch.tsx";
import { Select } from "../common/select.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import type { SettingsDataSource } from "./settings-data-source.ts";
import { SettingsGroup, SettingsRow, StatusNote } from "./settings-layout.tsx";

/** 终端交互偏好（本机生效，不依赖主机权限与连接）。 */
export function TerminalLocalSection({
	terminal,
	onChange,
}: {
	/** 当前本机终端交互偏好 */
	terminal: TerminalLocalSettings;
	/** 更新本机终端交互偏好 */
	onChange: (next: TerminalLocalSettings) => void;
}): React.JSX.Element {
	const { t } = useI18n();
	return (
		<SettingsGroup label={t("settings.terminalPage.display")}>
			<SettingsRow title={t("settings.terminalPage.placement")}>
				<Select
					value={terminal.placement}
					options={[
						{ value: "panel", label: t("settings.terminalPage.placementPanel") },
						{ value: "bottom", label: t("settings.terminalPage.placementBottom") },
					]}
					onChange={(next) => onChange({ ...terminal, placement: next as TerminalPlacement })}
					ariaLabel={t("settings.terminalPage.placement")}
				/>
			</SettingsRow>
			<SettingsRow title={t("settings.terminalPage.cursorStyle")}>
				<Select
					value={terminal.cursorStyle}
					options={[
						{ value: "block", label: t("settings.terminalPage.cursorStyleBlock") },
						{ value: "underline", label: t("settings.terminalPage.cursorStyleUnderline") },
						{ value: "bar", label: t("settings.terminalPage.cursorStyleBar") },
					]}
					onChange={(next) => onChange({ ...terminal, cursorStyle: next as TerminalCursorStyle })}
					ariaLabel={t("settings.terminalPage.cursorStyle")}
				/>
			</SettingsRow>
			<SettingsRow title={t("settings.terminalPage.cursorBlink")}>
				<Switch
					checked={terminal.cursorBlink}
					onCheckedChange={(cursorBlink) => onChange({ ...terminal, cursorBlink })}
					aria-label={t("settings.terminalPage.cursorBlink")}
				/>
			</SettingsRow>
			<SettingsRow title={t("settings.terminalPage.scrollback")}>
				<Input
					size="md"
					className="set-number mono"
					type="number"
					min={500}
					max={50000}
					step={500}
					value={terminal.scrollback}
					onChange={(event) => {
						const next = Number(event.target.value);
						if (Number.isFinite(next)) {
							const clamped = Math.min(50000, Math.max(500, Math.round(next / 500) * 500));
							onChange({ ...terminal, scrollback: clamped });
						}
					}}
					aria-label={t("settings.terminalPage.scrollback")}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
}

/** 终端设置分节。 */
export function TerminalSection({
	draft,
	patch,
	data,
}: {
	/** 正在编辑的那份设置 */
	draft: FacetSettings;
	/** 改一处草稿 */
	patch: (change: (current: FacetSettings) => FacetSettings) => void;
	/** 数据来源 */
	data: SettingsDataSource;
}): React.JSX.Element {
	const { t } = useI18n();
	/** 主机上报的可用终端；为空表示还没读到 */
	const [profiles, setProfiles] = useState<readonly TerminalProfileInfo[] | undefined>(undefined);
	const [error, setError] = useState<string | undefined>(undefined);

	const loadProfiles = useCallback(async (): Promise<void> => {
		setError(undefined);
		try {
			setProfiles(await data.loadTerminalProfiles());
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		}
	}, [data]);

	useEffect(() => {
		if (profiles !== undefined) {
			return;
		}
		void loadProfiles();
	}, [loadProfiles, profiles]);

	// 设置里留着的标识可能已经不在本机（换了主机、卸载了 Git Bash）：那种情况界面仍然显示
	// 「自动」，与主机的回落行为一致
	const profileId = draft.terminal?.profile ?? "";
	const known = profiles?.some((profile) => profile.id === profileId) === true;
	const value = known ? profileId : "";

	return (
		<>
			<SettingsGroup label={t("settings.terminalPage.startup")}>
				<SettingsRow title={t("settings.terminalPage.defaultShell")}>
					{profiles === undefined ? (
						error !== undefined ? (
							<span className="set-hint">{error}</span>
						) : null
					) : (
						<Select
							value={value}
							options={[
								{ value: "", label: t("settings.terminalPage.auto") },
								...profiles.map((profile) => ({ value: profile.id, label: profile.label })),
							]}
							onChange={(next) =>
								patch((current) => ({
									...current,
									terminal: { ...current.terminal, profile: next },
								}))
							}
							ariaLabel={t("settings.terminalPage.defaultShell")}
						/>
					)}
				</SettingsRow>
			</SettingsGroup>
			{error === undefined ? null : (
				<StatusNote
					message={t("settings.terminalPage.readFailed", { error })}
					onRetry={() => void loadProfiles()}
				/>
			)}
		</>
	);
}
