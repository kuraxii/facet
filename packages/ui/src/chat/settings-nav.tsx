/**
 * 设置页的左侧两段式分类导航。
 *
 * 按作用域拆成「应用」、「远程主机」与「主机」三组：应用侧管本机显示与软件信息，远程主机侧把
 * SSH 主机与远程 Facet 服务器拆开管理，主机侧顶部挂统一的主机下拉选择器，下面依次列出
 * 跟选中主机走的设置分节；顶部提供实时设置搜索框，匹配分节或具体设置项后直接跳转并定位。
 */
import {
	AlarmClock,
	Archive,
	Blocks,
	Bot,
	Cable,
	Cpu,
	Info,
	Keyboard,
	type LucideIcon,
	Palette,
	ScrollText,
	Search,
	Server,
	SlidersHorizontal,
	Terminal,
	X,
} from "lucide-react";
import { type KeyboardEvent, type ReactNode, useMemo, useState } from "react";
import { IconButton } from "../common/IconButton.tsx";
import { Input } from "../common/Input.tsx";
import { ListRow } from "../common/ListRow.tsx";
import { ScrollArea, ScrollRow } from "../common/scroll-area.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { isComposingKey } from "../keys.ts";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { SettingsHostSelect } from "./settings-host-select.tsx";
import type { SettingsHostOption } from "./settings-scope.ts";
import { filterSettingsSearch, type SettingsSearchMatch } from "./settings-search.ts";

/** 设置分节的键，对应左侧导航里的一行。 */
export type SettingsSection =
	| "general"
	| "automations"
	| "appearance"
	| "input"
	| "terminal"
	| "sshHosts"
	| "remoteServers"
	| "about"
	| "models"
	| "agents"
	| "mcp"
	| "prompt"
	| "hostTerminal"
	| "archived";

/** 一个导航条目在清单里的定义。 */
interface SectionEntry {
	key: SettingsSection;
	labelKey:
		| "settings.general"
		| "settings.automations"
		| "settings.appearance"
		| "settings.input"
		| "settings.terminal"
		| "settings.sshHosts"
		| "settings.remoteServers"
		| "settings.about"
		| "settings.models"
		| "settings.agents"
		| "settings.mcp"
		| "settings.prompt"
		| "settings.archived";
	icon: LucideIcon;
}

const APP_SECTIONS: readonly SectionEntry[] = [
	{ key: "general", labelKey: "settings.general", icon: SlidersHorizontal },
	{ key: "automations", labelKey: "settings.automations", icon: AlarmClock },
	{ key: "appearance", labelKey: "settings.appearance", icon: Palette },
	{ key: "input", labelKey: "settings.input", icon: Keyboard },
	{ key: "terminal", labelKey: "settings.terminal", icon: Terminal },
	{ key: "about", labelKey: "settings.about", icon: Info },
];

const REMOTE_HOST_SECTIONS: readonly SectionEntry[] = [
	{ key: "sshHosts", labelKey: "settings.sshHosts", icon: Cable },
	{ key: "remoteServers", labelKey: "settings.remoteServers", icon: Server },
];

const HOST_SECTIONS: readonly SectionEntry[] = [
	{ key: "models", labelKey: "settings.models", icon: Cpu },
	{ key: "agents", labelKey: "settings.agents", icon: Bot },
	{ key: "mcp", labelKey: "settings.mcp", icon: Blocks },
	{ key: "prompt", labelKey: "settings.prompt", icon: ScrollText },
	{ key: "hostTerminal", labelKey: "settings.terminal", icon: Terminal },
	{ key: "archived", labelKey: "settings.archived", icon: Archive },
];

const ALL_SECTIONS: readonly SectionEntry[] = [...APP_SECTIONS, ...REMOTE_HOST_SECTIONS, ...HOST_SECTIONS];

/** 按分节键查对应的标题文案键。 */
export function sectionLabelKey(section: SettingsSection): SectionEntry["labelKey"] {
	const entry = ALL_SECTIONS.find((item) => item.key === section);
	return entry === undefined ? "settings.general" : entry.labelKey;
}

/** 判断指定分节是否属于远程主机管理分组。 */
export function isRemoteHostsSection(section: SettingsSection): boolean {
	return REMOTE_HOST_SECTIONS.some((item) => item.key === section);
}

/** 判断指定分节是否属于主机作用域。 */
export function isHostSettingsSection(section: SettingsSection): boolean {
	return HOST_SECTIONS.some((item) => item.key === section);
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
	const [query, setQuery] = useState("");
	const [selectedIndex, setSelectedIndex] = useState(0);

	const matches = useMemo(() => filterSettingsSearch(query, t), [query, t]);
	const isSearching = query.trim().length > 0;
	const clampedIndex = matches.length === 0 ? 0 : Math.min(selectedIndex, matches.length - 1);

	const pickMatch = (match: SettingsSearchMatch): void => {
		onSectionChange(match.section);
		setQuery("");
		setSelectedIndex(0);
	};

	const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
		if (isComposingKey(event)) {
			return;
		}
		if (event.key === "Escape" && isSearching) {
			// 搜索非空时先清空搜索，避免直接关掉整个设置窗口
			event.preventDefault();
			event.stopPropagation();
			setQuery("");
			setSelectedIndex(0);
			return;
		}
		if (matches.length === 0) {
			return;
		}
		if (event.key === "ArrowDown") {
			event.preventDefault();
			setSelectedIndex((clampedIndex + 1) % matches.length);
		} else if (event.key === "ArrowUp") {
			event.preventDefault();
			setSelectedIndex((clampedIndex - 1 + matches.length) % matches.length);
		} else if (event.key === "Enter") {
			event.preventDefault();
			const target = matches[clampedIndex];
			if (target !== undefined) {
				pickMatch(target);
			}
		}
	};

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
		<div className="set-nav-wrap">
			<div className="set-search">
				<Search size={ICON_SIZE.md} className="set-search-icon" aria-hidden="true" />
				<Input
					size="sm"
					variant="ghost"
					className="set-search-input"
					value={query}
					placeholder={t("settings.searchPlaceholder")}
					aria-label={t("settings.searchPlaceholder")}
					onChange={(event) => {
						setQuery(event.target.value);
						setSelectedIndex(0);
					}}
					onKeyDown={handleSearchKeyDown}
				/>
				{isSearching ? (
					<IconButton
						size="xs"
						variant="ghost"
						aria-label={t("settings.searchClear")}
						onClick={() => {
							setQuery("");
							setSelectedIndex(0);
						}}
					>
						<X size={ICON_SIZE.sm} />
					</IconButton>
				) : null}
			</div>

			<ScrollArea
				className="set-nav"
				inset="var(--space-6)"
				role="navigation"
				aria-label={t("settings.categories")}
			>
				<ScrollRow className="set-nav-inner">
					{isSearching ? (
						matches.length === 0 ? (
							<p className="set-search-empty">{t("settings.searchEmpty")}</p>
						) : (
							<div className="set-nav-group">
								{matches.map((match, index) => (
									<ListRow
										key={match.id}
										size="md"
										selected={index === clampedIndex}
										className="set-nav-item set-search-hit"
										onClick={() => pickMatch(match)}
									>
										<span className="set-nav-label ell">{match.label}</span>
										<span className="set-search-section">{match.sectionTitle}</span>
									</ListRow>
								))}
							</div>
						)
					) : (
						<>
							<div className="set-nav-group">
								<div className="set-nav-group-title">{t("settings.group.app")}</div>
								{APP_SECTIONS.map(renderEntry)}
							</div>

							<hr className="set-nav-divider" />

							<div className="set-nav-group">
								<div className="set-nav-group-title">{t("settings.group.remoteHosts")}</div>
								{REMOTE_HOST_SECTIONS.map(renderEntry)}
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
						</>
					)}
				</ScrollRow>
			</ScrollArea>
		</div>
	);
}
