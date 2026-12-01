/**
 * 设置页左侧的分类导航。
 *
 * 一张表加一段渲染：分类顺序、图标、文案键与分隔线都只在表里写一次。表按 `SettingsSection`
 * 的联合类型约束，新增分类时这里不补就编译不过——比在 JSX 里手抄一串按钮安全。
 */
import { Archive, Bot, Cpu, Info, Keyboard, Palette, SlidersHorizontal, Terminal } from "lucide-react";
import type { ComponentType } from "react";
import { Fragment } from "react";
import { ListRow } from "../common/ListRow.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";

/** 设置分类。 */
export type SettingsSection =
	| "general"
	| "models"
	| "agents"
	| "appearance"
	| "input"
	| "terminal"
	| "archived"
	| "about";

/** 分类图标的属性：只接收统一规格的尺寸与无障碍隐藏标记。 */
type SectionIcon = ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>;

/** 分类的一项。 */
interface SectionEntry {
	/** 分类标识 */
	key: SettingsSection;
	/** 侧栏与主区标题共用的文案键 */
	labelKey:
		| "settings.general"
		| "settings.models"
		| "settings.agents"
		| "settings.appearance"
		| "settings.input"
		| "settings.terminal"
		| "settings.archived"
		| "settings.about";
	/** 分类图标 */
	icon: SectionIcon;
	/** 这一项前是否插一条导航分隔线，把信息类入口与设置分组拉开 */
	dividerBefore?: boolean;
}

/** 分类顺序、图标与标题文案键。 */
const SECTIONS: readonly SectionEntry[] = [
	{ key: "general", labelKey: "settings.general", icon: SlidersHorizontal },
	{ key: "models", labelKey: "settings.models", icon: Cpu },
	{ key: "agents", labelKey: "settings.agents", icon: Bot },
	{ key: "appearance", labelKey: "settings.appearance", icon: Palette },
	{ key: "input", labelKey: "settings.input", icon: Keyboard },
	{ key: "terminal", labelKey: "settings.terminal", icon: Terminal },
	{ key: "archived", labelKey: "settings.archived", icon: Archive },
	{ key: "about", labelKey: "settings.about", icon: Info, dividerBefore: true },
];

/** 某个分类的主区标题文案键。 */
export function sectionLabelKey(section: SettingsSection): SectionEntry["labelKey"] {
	return SECTIONS.find((entry) => entry.key === section)?.labelKey ?? "settings.general";
}

export interface SettingsNavProps {
	/** 当前分类 */
	section: SettingsSection;
	/** 切换分类 */
	onSectionChange: (section: SettingsSection) => void;
}

export function SettingsNav({ section, onSectionChange }: SettingsNavProps): React.JSX.Element {
	const { t } = useI18n();
	return (
		<nav className="set-nav" aria-label={t("settings.categories")}>
			{SECTIONS.map((item) => {
				const Icon = item.icon;
				return (
					<Fragment key={item.key}>
						{item.dividerBefore ? <div className="set-nav-divider" aria-hidden="true" /> : null}
						<ListRow
							as="button"
							size="md"
							selected={item.key === section}
							className="set-nav-item"
							aria-current={item.key === section}
							onClick={() => onSectionChange(item.key)}
						>
							<Icon size={ICON_SIZE.lg} className="set-nav-icon" aria-hidden />
							<span className="set-nav-label ell">{t(item.labelKey)}</span>
						</ListRow>
					</Fragment>
				);
			})}
		</nav>
	);
}
