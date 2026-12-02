/**
 * 设置页的左侧两段式分类导航。
 *
 * 按作用域拆成「应用」与「主机」两组：应用侧管本机显示、主机清单与软件信息，主机侧顶部
 * 挂统一的主机下拉选择器，下面依次列出跟选中主机走的设置分节。
 */
import {
	Archive,
	Bot,
	Cpu,
	Info,
	Keyboard,
	type LucideIcon,
	Palette,
	Server,
	SlidersHorizontal,
	Terminal,
} from "lucide-react";
import type { ReactNode } from "react";
import { ListRow } from "../common/ListRow.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { SettingsHostSelect } from "./settings-host-select.tsx";
import type { SettingsHostOption } from "./settings-scope.ts";

/** 设置分节的键，对应左侧导航里的一行。 */
export type SettingsSection =
	| "general"
	| "appearance"
	| "input"
	| "terminal"
	| "hosts"
	| "about"
	| "models"
	| "agents"
	| "hostTerminal"
	| "archived";

/** 一个导航条目在清单里的定义。 */
interface SectionEntry {
	key: SettingsSection;
	labelKey:
		| "settings.general"
		| "settings.appearance"
		| "settings.input"
		| "settings.terminal"
		| "settings.hosts"
		| "settings.about"
		| "settings.models"
		| "settings.agents"
		| "settings.archived";
	icon: LucideIcon;
}

const APP_SECTIONS: readonly SectionEntry[] = [
	{ key: "general", labelKey: "settings.general", icon: SlidersHorizontal },
	{ key: "appearance", labelKey: "settings.appearance", icon: Palette },
	{ key: "input", labelKey: "settings.input", icon: Keyboard },
	{ key: "terminal", labelKey: "settings.terminal", icon: Terminal },
	{ key: "hosts", labelKey: "settings.hosts", icon: Server },
	{ key: "about", labelKey: "settings.about", icon: Info },
];

const HOST_SECTIONS: readonly SectionEntry[] = [
	{ key: "models", labelKey: "settings.models", icon: Cpu },
	{ key: "agents", labelKey: "settings.agents", icon: Bot },
	{ key: "hostTerminal", labelKey: "settings.terminal", icon: Terminal },
	{ key: "archived", labelKey: "settings.archived", icon: Archive },
];

const ALL_SECTIONS: readonly SectionEntry[] = [...APP_SECTIONS, ...HOST_SECTIONS];

/** 按分节键查对应的标题文案键。 */
export function sectionLabelKey(section: SettingsSection): SectionEntry["labelKey"] {
	const entry = ALL_SECTIONS.find((item) => item.key === section);
	return entry === undefined ? "settings.general" : entry.labelKey;
}

/** 左侧分类导航，由表驱动，受控于当前选中的分节。 */
export function SettingsNav({
	section,
	onSectionChange,
	targetHosts,
	selectedHostEndpoint,
	onSelectTargetHost,
}: {
	/** 当前选中的分节 */
	section: SettingsSection;
	/** 点击分节时通知外层切换 */
	onSectionChange: (section: SettingsSection) => void;
	/** 可切换的主机清单 */
	targetHosts?: readonly SettingsHostOption[];
	/** 当前正在配置的目标主机端点 */
	selectedHostEndpoint?: string;
	/** 切换目标主机 */
	onSelectTargetHost?: (endpoint: string) => void;
}): ReactNode {
	const { t } = useI18n();

	const renderEntry = (entry: SectionEntry): ReactNode => {
		const Icon = entry.icon;
		return (
			<ListRow
				key={entry.key}
				size="md"
				selected={section === entry.key}
				className="set-nav-item"
				onClick={() => onSectionChange(entry.key)}
			>
				<Icon size={ICON_SIZE.md} className="set-nav-icon" />
				<span className="set-nav-label ell">{t(entry.labelKey)}</span>
			</ListRow>
		);
	};

	return (
		<nav className="set-nav" aria-label={t("settings.categories")}>
			<div className="set-nav-group">
				<div className="set-nav-group-title">{t("settings.group.app")}</div>
				{APP_SECTIONS.map(renderEntry)}
			</div>

			<hr className="set-nav-divider" />

			<div className="set-nav-group">
				<div className="set-nav-group-title">{t("settings.group.host")}</div>
				{targetHosts !== undefined && targetHosts.length > 0 && onSelectTargetHost !== undefined ? (
					<SettingsHostSelect
						hosts={targetHosts}
						selected={selectedHostEndpoint}
						onSelect={onSelectTargetHost}
					/>
				) : null}
				{HOST_SECTIONS.map(renderEntry)}
			</div>
		</nav>
	);
}
