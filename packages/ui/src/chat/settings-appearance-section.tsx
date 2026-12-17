/**
 * 设置页的外观分节。
 *
 * 从 `SettingsPage.tsx` 拆出来的：页面外壳只管分类、读取与保存，每一节的控件与文案键留在
 * 自己这一份里。改动的入口仍是父级给的 `patch`，外观另外多一条 `onPreview`——外观改动要
 * 立刻作用到界面上，关掉设置页而不保存时由宿主恢复。
 */

import type { Translate } from "@facet/i18n";
import type { AppThemeId, FacetSettings, ThemeBase } from "@facet/protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FontAutocomplete } from "../common/FontAutocomplete.tsx";
import { buildFontSuggestions } from "../common/font-suggestions.ts";
import { Input } from "../common/Input.tsx";
import { ThemeSelect, type ThemeSelectGroup, type ThemeSelectOption } from "../common/ThemeSelect.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { APP_THEME_OPTIONS, appThemeLabel, appThemesForBase } from "../theme.ts";
import { SettingsGroup, SettingsRow, SettingsSegmentedControl } from "./settings-layout.tsx";

function themeOption(option: (typeof APP_THEME_OPTIONS)[number], t: Translate): ThemeSelectOption {
	return {
		value: option.id,
		label: appThemeLabel(option.id, t),
		background: option.canvas,
		accent: option.previewAccent,
	};
}

function groupHeading(group: "builtin" | "github" | "vscode", t: Translate): string {
	switch (group) {
		case "builtin":
			return t("theme.groupBuiltIn");
		case "github":
			return t("theme.groupGithub");
		case "vscode":
			return t("theme.groupVscode");
	}
}

function appThemeGroups(base: ThemeBase, t: Translate): readonly ThemeSelectGroup[] {
	const options = appThemesForBase(base);
	return (["builtin", "github", "vscode"] as const).flatMap((group) => {
		const items = options.filter((option) => option.group === group).map((option) => themeOption(option, t));
		return items.length === 0 ? [] : [{ key: group, heading: groupHeading(group, t), options: items }];
	});
}

function editorThemeGroups(t: Translate): readonly ThemeSelectGroup[] {
	const same: ThemeSelectGroup = {
		key: "same",
		options: [{ value: "same", label: t("theme.sameAsApp") }],
	};
	const groups: ThemeSelectGroup[] = [same];
	for (const group of ["builtin", "github", "vscode"] as const) {
		const items = APP_THEME_OPTIONS.filter((option) => option.group === group).map((option) =>
			themeOption(option, t),
		);
		if (items.length > 0) {
			groups.push({ key: group, heading: groupHeading(group, t), options: items });
		}
	}
	return groups;
}

/** 外观设置。 */
export function AppearanceSection({
	draft,
	patch,
	onPreview,
	loadSystemFonts,
}: {
	draft: FacetSettings;
	patch: (change: (current: FacetSettings) => FacetSettings) => void;
	onPreview: ((appearance: FacetSettings["appearance"]) => void) | undefined;
	/** 按需读取本机已安装的字体族名称列表；缺失时退回预置等宽候选 */
	loadSystemFonts?: (() => Promise<readonly string[]>) | undefined;
}) {
	const { t } = useI18n();
	const appearance = draft.appearance;
	const [systemFonts, setSystemFonts] = useState<readonly string[]>([]);
	const fontsLoadedRef = useRef(false);
	const fontsLoadingRef = useRef(false);
	const mountedRef = useRef(true);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	const requestSystemFonts = useCallback(() => {
		if (loadSystemFonts === undefined || fontsLoadedRef.current || fontsLoadingRef.current) {
			return;
		}
		fontsLoadingRef.current = true;
		void loadSystemFonts()
			.then((fonts) => {
				fontsLoadedRef.current = true;
				if (mountedRef.current && fonts.length > 0) {
					setSystemFonts(fonts);
				}
			})
			.catch(() => {
				// 读取失败时静默保持平台预置字体候选，不弹额外错误提示
			})
			.finally(() => {
				fontsLoadingRef.current = false;
			});
	}, [loadSystemFonts]);

	// 切入外观页时预热一次系统字库，避免首次点击下拉闪烁替换列表
	useEffect(() => {
		requestSystemFonts();
	}, [requestSystemFonts]);

	const codeSuggestions = useMemo(
		() => buildFontSuggestions(systemFonts, appearance.codeFont),
		[appearance.codeFont, systemFonts],
	);
	const editorSuggestions = useMemo(
		() => buildFontSuggestions(systemFonts, appearance.editorFont),
		[appearance.editorFont, systemFonts],
	);
	const terminalSuggestions = useMemo(
		() => buildFontSuggestions(systemFonts, appearance.terminalFont),
		[appearance.terminalFont, systemFonts],
	);
	const lightGroups = useMemo(() => appThemeGroups("light", t), [t]);
	const darkGroups = useMemo(() => appThemeGroups("dark", t), [t]);
	const editorGroups = useMemo(() => editorThemeGroups(t), [t]);

	// 外观改动立刻作用到界面上，关掉设置页而不保存时由宿主恢复
	const patchAppearance = (change: Partial<FacetSettings["appearance"]>): void => {
		const next = { ...appearance, ...change };
		patch((current) => ({ ...current, appearance: next }));
		onPreview?.(next);
	};
	const previewFont = (field: "codeFont" | "editorFont" | "terminalFont", font: string | null): void => {
		if (onPreview === undefined) {
			return;
		}
		onPreview(font === null ? appearance : { ...appearance, [field]: font });
	};
	/** 字号输入的公共写法：留空或越界时保持原值。 */
	const sizeInput = (value: number, name: keyof FacetSettings["appearance"]): React.JSX.Element => (
		<Input
			size="md"
			className="set-number mono"
			type="number"
			min={11}
			max={20}
			step={0.5}
			value={value}
			onChange={(event) => {
				const next = Number(event.target.value);
				if (Number.isFinite(next)) {
					patchAppearance({ [name]: next } as Partial<FacetSettings["appearance"]>);
				}
			}}
			aria-label={String(name)}
		/>
	);

	return (
		<>
			<SettingsGroup label={t("settings.appearancePage.general")}>
				<SettingsRow title={t("settings.appearancePage.theme")}>
					<SettingsSegmentedControl
						value={appearance.theme}
						options={[
							{ value: "system", label: t("theme.system") },
							{ value: "dark", label: t("theme.dark") },
							{ value: "light", label: t("theme.light") },
						]}
						onChange={(theme) => patchAppearance({ theme })}
						ariaLabel={t("settings.appearancePage.theme")}
					/>
				</SettingsRow>
				<SettingsRow
					title={t("settings.appearancePage.lightTheme")}
					description={t("settings.appearancePage.themeSlotDescription")}
				>
					<ThemeSelect
						value={appearance.lightTheme}
						groups={lightGroups}
						onChange={(value) => patchAppearance({ lightTheme: value as AppThemeId })}
						ariaLabel={t("settings.appearancePage.lightTheme")}
						searchPlaceholder={t("theme.searchPlaceholder")}
						emptyText={t("theme.noMatches")}
					/>
				</SettingsRow>
				<SettingsRow
					title={t("settings.appearancePage.darkTheme")}
					description={t("settings.appearancePage.themeSlotDescription")}
				>
					<ThemeSelect
						value={appearance.darkTheme}
						groups={darkGroups}
						onChange={(value) => patchAppearance({ darkTheme: value as AppThemeId })}
						ariaLabel={t("settings.appearancePage.darkTheme")}
						searchPlaceholder={t("theme.searchPlaceholder")}
						emptyText={t("theme.noMatches")}
					/>
				</SettingsRow>
				<SettingsRow
					title={t("settings.appearancePage.lightEditorTheme")}
					description={t("settings.appearancePage.lightEditorThemeDescription")}
				>
					<ThemeSelect
						value={appearance.lightEditorTheme}
						groups={editorGroups}
						onChange={(value) =>
							patchAppearance({ lightEditorTheme: value as FacetSettings["appearance"]["lightEditorTheme"] })
						}
						ariaLabel={t("settings.appearancePage.lightEditorTheme")}
						searchPlaceholder={t("theme.searchPlaceholder")}
						emptyText={t("theme.noMatches")}
					/>
				</SettingsRow>
				<SettingsRow
					title={t("settings.appearancePage.darkEditorTheme")}
					description={t("settings.appearancePage.darkEditorThemeDescription")}
				>
					<ThemeSelect
						value={appearance.darkEditorTheme}
						groups={editorGroups}
						onChange={(value) =>
							patchAppearance({ darkEditorTheme: value as FacetSettings["appearance"]["darkEditorTheme"] })
						}
						ariaLabel={t("settings.appearancePage.darkEditorTheme")}
						searchPlaceholder={t("theme.searchPlaceholder")}
						emptyText={t("theme.noMatches")}
					/>
				</SettingsRow>
				<SettingsRow title={t("settings.appearancePage.reduceMotion")}>
					<input
						type="checkbox"
						role="switch"
						aria-checked={appearance.reduceMotion}
						className="set-switch"
						checked={appearance.reduceMotion}
						onChange={(event) => patchAppearance({ reduceMotion: event.target.checked })}
						aria-label={t("settings.appearancePage.reduceMotion")}
					/>
				</SettingsRow>
			</SettingsGroup>

			<SettingsGroup label={t("settings.appearancePage.fonts")}>
				{/* 三处字体均不可自由编辑输入，列表首项为「默认」且对应空串（代码字体走内建，编辑器/终端跟随代码字体） */}
				<SettingsRow title={t("settings.appearancePage.codeFont")}>
					<FontAutocomplete
						value={appearance.codeFont}
						suggestions={codeSuggestions}
						defaultOptionLabel={t("settings.appearancePage.defaultFont")}
						onChange={(codeFont) => patchAppearance({ codeFont })}
						onRequestSuggestions={requestSystemFonts}
						onPreviewFontFamily={(font) => previewFont("codeFont", font)}
						ariaLabel={t("settings.appearancePage.codeFont")}
					/>
				</SettingsRow>
				<SettingsRow title={t("settings.appearancePage.editorFont")}>
					<FontAutocomplete
						value={appearance.editorFont}
						suggestions={editorSuggestions}
						defaultOptionLabel={t("settings.appearancePage.defaultFont")}
						onChange={(editorFont) => patchAppearance({ editorFont })}
						onRequestSuggestions={requestSystemFonts}
						onPreviewFontFamily={(font) => previewFont("editorFont", font)}
						ariaLabel={t("settings.appearancePage.editorFont")}
					/>
				</SettingsRow>
				<SettingsRow title={t("settings.appearancePage.editorFontSize")}>
					{sizeInput(appearance.editorFontSize, "editorFontSize")}
				</SettingsRow>
				<SettingsRow title={t("settings.appearancePage.terminalFont")}>
					<FontAutocomplete
						value={appearance.terminalFont}
						suggestions={terminalSuggestions}
						defaultOptionLabel={t("settings.appearancePage.defaultFont")}
						onChange={(terminalFont) => patchAppearance({ terminalFont })}
						onRequestSuggestions={requestSystemFonts}
						onPreviewFontFamily={(font) => previewFont("terminalFont", font)}
						ariaLabel={t("settings.appearancePage.terminalFont")}
					/>
				</SettingsRow>
				<SettingsRow title={t("settings.appearancePage.terminalFontSize")}>
					{sizeInput(appearance.terminalFontSize, "terminalFontSize")}
				</SettingsRow>
			</SettingsGroup>
		</>
	);
}
