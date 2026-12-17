/**
 * 界面主题的选择与解析。
 *
 * 主题清单与元数据由 protocol 提供，这里给出按明暗基底筛选、分组与本地化名称的辅助函数。
 */
import type { Translate } from "@facet/i18n";
import {
	APP_THEME_IDS,
	APP_THEME_META,
	type AppThemeGroup,
	type AppThemeId,
	type ThemeBase,
} from "@facet/protocol";

/** 一套界面主题的展示信息。 */
export interface AppThemeOption {
	/** 设置里保存的标识 */
	id: AppThemeId;
	/** 主题名称 */
	title: string;
	/** 明暗基底 */
	base: ThemeBase;
	/** 主题分组 */
	group: AppThemeGroup;
	/** 窗口初始底色 */
	canvas: string;
	/** 下拉色片的强调色 */
	previewAccent: string;
}

/** 全部界面主题，按 manifest 中的顺序排列。 */
export const APP_THEME_OPTIONS: readonly AppThemeOption[] = APP_THEME_IDS.map((id) => ({
	...APP_THEME_META[id],
}));

/** 某一明暗基底下的全部界面主题。 */
export function appThemesForBase(base: ThemeBase): readonly AppThemeOption[] {
	return APP_THEME_OPTIONS.filter((option) => option.base === base);
}

/** 某一明暗基底下没有选择主题时的缺省值。 */
export function defaultThemeForBase(base: ThemeBase): AppThemeId {
	return base === "light" ? "builtin-light" : "builtin-dark";
}

/** 主题在设置页上的名称；内置主题走界面文案，导入主题使用自身名称。 */
export function appThemeLabel(id: AppThemeId, t: Translate): string {
	switch (id) {
		case "builtin-light":
			return t("theme.builtinLight");
		case "builtin-dark":
			return t("theme.builtinDark");
		case "builtin-claude":
			return t("theme.claude");
		default:
			return APP_THEME_META[id].title;
	}
}
