/**
 * 设置页。
 *
 * 左侧分类、右侧内容；切换分类只加载该分类需要的数据，读取与保存都有明确的进行中与失败状态。
 * 保存失败时保留用户正在编辑的输入，可以直接重试。
 */
import type { LanguageSetting } from "@facet/i18n";
import {
	DEFAULT_SETTINGS,
	type FacetSettings,
	type NotificationSettings,
	type ProviderInfo,
	type TerminalLocalSettings,
} from "@facet/protocol";
import { X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../common/Button.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { ScrollArea } from "../common/scroll-area.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { Modal } from "../modal.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { AutomationsSection } from "./automations-section.tsx";
import { ModelsSection } from "./ModelsSection.tsx";
import { type McpProjectChoice, SettingsMcpSection } from "./SettingsMcpSection.tsx";
import { AboutSection } from "./settings-about-section.tsx";
import { SettingsAgentsSection } from "./settings-agents-section.tsx";
import { AppearanceSection } from "./settings-appearance-section.tsx";
import { ArchivedSection, type ArchivedSessionRow } from "./settings-archived-section.tsx";
import type { AutomationsDataSource, SettingsDataSource } from "./settings-data-source.ts";
import { GeneralSection } from "./settings-general-section.tsx";
import {
	type SettingsHostManager,
	SettingsRemoteServersSection,
	SettingsSshHostsSection,
} from "./settings-hosts-section.tsx";
import { InputSection } from "./settings-input-section.tsx";
import { StatusNote } from "./settings-layout.tsx";
import {
	isHostSettingsSection,
	isRemoteHostsSection,
	SettingsNav,
	type SettingsSection,
	sectionLabelKey,
} from "./settings-nav.tsx";
import { PromptSection } from "./settings-prompt-section.tsx";
import { normalizeLoadedSettings, type SettingsHostOption, sectionScopeOf } from "./settings-scope.ts";
import { TerminalLocalSection, TerminalSection } from "./settings-terminal-section.tsx";

/** 自动保存的延迟：改动停下后等这么久再提交，连续调整只保存最后一次。 */
const AUTO_SAVE_DELAY_MS = 1000;

/** 设置的读取与保存入口，由宿主接到主机上。 */
export type { AutomationsDataSource, SettingsDataSource } from "./settings-data-source.ts";
export type { SettingsHostManager } from "./settings-hosts-section.tsx";
export type { SettingsSection } from "./settings-nav.tsx";
export type { SettingsHostOption } from "./settings-scope.ts";

/** 设置页参数。 */
export interface SettingsPageProps {
	/** 是否处于打开态；退场动画期间可传 false 保持挂载以平滑关闭 */
	open?: boolean | undefined;
	/** 当前分类 */
	section: SettingsSection;
	/** 切换分类 */
	onSectionChange: (section: SettingsSection) => void;
	/** 关闭设置回到对话 */
	onClose: () => void;
	/** 数据来源 */
	data: SettingsDataSource;
	/** 设置保存成功后通知宿主应用 */
	onSettingsApplied?: (settings: FacetSettings) => void;
	/** 本机自动化数据源；不传时「自动化」分节显示不可用 */
	automations?: AutomationsDataSource;
	/** 打开某次自动化运行对应的会话 */
	onOpenSession?: (file: string) => void;
	/** 外观改动时先带给宿主预览，保存之前不落盘 */
	onAppearancePreview?: (appearance: FacetSettings["appearance"]) => void;
	/** 应用版本等只读信息 */
	about: { appVersion: string; runtime: string; endpoint: string };
	/** 本机界面缩放百分比；不传时不显示这一项 */
	uiScale?: number;
	/** 修改本机界面缩放 */
	onUiScaleChange?: (scale: number) => void;
	/** 本机语言设置；不传时不显示语言项 */
	languageSetting?: LanguageSetting;
	/** 修改本机语言 */
	onLanguageChange?: (setting: LanguageSetting) => void;
	/** 读取本机已安装的系统字体族名；不传时只展示预置字体与手输 */
	loadSystemFonts?: () => Promise<readonly string[]>;
	/** 本机优先的外观配置；提供后直接本地读写，不受主机权限与切换影响 */
	localAppearance?: FacetSettings["appearance"];
	/** 更新本机外观配置 */
	onLocalAppearanceChange?: (appearance: FacetSettings["appearance"]) => void;
	/** 本机优先的输入配置；提供后直接本地读写，不受主机权限与切换影响 */
	localInput?: FacetSettings["input"];
	/** 更新本机输入配置 */
	onLocalInputChange?: (input: FacetSettings["input"]) => void;
	/** 本机优先的桌面通知配置 */
	localNotifications?: NotificationSettings;
	/** 更新本机桌面通知配置 */
	onLocalNotificationsChange?: (notifications: NotificationSettings) => void;
	/** 本机优先的终端交互配置 */
	localTerminal?: TerminalLocalSettings;
	/** 更新本机终端交互配置 */
	onLocalTerminalChange?: (terminal: TerminalLocalSettings) => void;
	/**
	 * 这条连接能不能改设置。
	 *
	 * 凭证、设置与项目清单由主机限定只在本机操作，远程连接（含 Web 端）能读不能改；
	 * 关掉之后内容照常显示，控件不可用，也不会有自动保存。
	 */
	canEdit?: boolean;
	/** Host 级设置可选的目标主机清单 */
	targetHosts?: readonly SettingsHostOption[];
	/** 当前正在配置的目标主机端点 */
	selectedHostEndpoint?: string;
	/** 切换目标主机 */
	onSelectTargetHost?: (endpoint: string) => void;
	/** 触发连接指定远程主机 */
	onConnectTargetHost?: (endpoint: string) => void;
	/** 应用侧「主机管理」分页的主机列表状态与连接/增删改操作 */
	hostManager?: SettingsHostManager;
	/**
	 * 已归档的会话与它们的操作。
	 *
	 * 归档的会话不进侧栏，只在这里列出；不传时不显示这一分区的内容（归档页仍可点，只显示空态）。
	 */
	archived?: {
		/** 已经拉到的归档会话 */
		sessions: readonly ArchivedSessionRow[];
		/** 正在读 */
		isLoading: boolean;
		/** 读取失败的原话 */
		error: string | undefined;
		/** 重新读取 */
		onRefresh: () => void;
		/** 恢复回活跃区 */
		onRestore: (path: string) => Promise<void>;
		/** 物理删除会话文件 */
		onDelete: (path: string) => Promise<void>;
	};
	/** MCP 页可选的项目目录列表 */
	mcpProjects?: readonly McpProjectChoice[];
	/** 打开设置时预选的 MCP 项目目录 */
	initialMcpCwd?: string;
}

export function SettingsPage({
	open = true,
	section,
	onSectionChange,
	onClose,
	data,
	onSettingsApplied,
	automations,
	onOpenSession,
	onAppearancePreview,
	about,
	canEdit = true,
	uiScale,
	onUiScaleChange,
	languageSetting,
	onLanguageChange,
	loadSystemFonts,
	localAppearance,
	onLocalAppearanceChange,
	localInput,
	onLocalInputChange,
	localNotifications,
	onLocalNotificationsChange,
	localTerminal,
	onLocalTerminalChange,
	targetHosts,
	selectedHostEndpoint,
	onSelectTargetHost,
	onConnectTargetHost,
	hostManager,
	archived,
	mcpProjects,
	initialMcpCwd,
}: SettingsPageProps) {
	const { t } = useI18n();
	/** 已加载的设置；为空表示还没读到 */
	const [settings, setSettings] = useState<FacetSettings | undefined>(undefined);
	/** 正在编辑的那份；保存成功前不回写 settings */
	const [draft, setDraft] = useState<FacetSettings | undefined>(undefined);
	const [isLoading, setIsLoading] = useState(false);
	const [loadError, setLoadError] = useState<string | undefined>(undefined);
	const [saveError, setSaveError] = useState<string | undefined>(undefined);
	const [providers, setProviders] = useState<readonly ProviderInfo[] | undefined>(undefined);
	const [providersError, setProvidersError] = useState<string | undefined>(undefined);
	const contentRef = useRef<HTMLDivElement>(null);
	const [isScrolled, setIsScrolled] = useState(false);

	// 切换分类后回到顶部并清除顶栏分隔线，对齐 Orca 的滚动发丝线体验
	const handleSectionChange = useCallback(
		(next: SettingsSection): void => {
			if (contentRef.current !== null) {
				contentRef.current.scrollTop = 0;
			}
			setIsScrolled(false);
			onSectionChange(next);
		},
		[onSectionChange],
	);

	const loadSettings = useCallback(async () => {
		setIsLoading(true);
		setLoadError(undefined);
		try {
			const loaded = normalizeLoadedSettings(await data.loadSettings());
			setSettings(loaded);
			setDraft(loaded);
		} catch (error) {
			setLoadError(error instanceof Error ? error.message : String(error));
		} finally {
			setIsLoading(false);
		}
	}, [data]);

	const loadProviders = useCallback(async () => {
		setProvidersError(undefined);
		try {
			setProviders(await data.loadProviders());
		} catch (error) {
			setProvidersError(error instanceof Error ? error.message : String(error));
		}
	}, [data]);

	const appearanceLocal = localAppearance !== undefined && onLocalAppearanceChange !== undefined;
	const inputLocal = localInput !== undefined && onLocalInputChange !== undefined;
	const terminalLocal = localTerminal !== undefined && onLocalTerminalChange !== undefined;
	const activeTargetHost =
		targetHosts?.find((item) => item.endpoint === selectedHostEndpoint) ?? targetHosts?.[0];
	const targetHostOnline = activeTargetHost?.isOnline ?? true;
	const { hostScoped: isHostScopedSection, needsHostSettings } = sectionScopeOf(section, {
		appearanceLocal,
		inputLocal,
		terminalLocal,
		targetHostOnline,
	});

	// 切换目标主机（`data` 引用改变）时清空已缓存的主机配置，重新向对应节点读取
	useEffect(() => {
		void data;
		setSettings(undefined);
		setDraft(undefined);
		setProviders(undefined);
		setLoadError(undefined);
		setProvidersError(undefined);
	}, [data]);

	// 只有依赖主机设置的分节才需要从服务端加载
	useEffect(() => {
		if (!needsHostSettings || settings !== undefined) {
			return;
		}
		void loadSettings();
	}, [loadSettings, needsHostSettings, settings]);

	// 提供方现在挂在模型页里
	useEffect(() => {
		if (!targetHostOnline || section !== "models" || providers !== undefined) {
			return;
		}
		void loadProviders();
	}, [loadProviders, providers, section, targetHostOnline]);

	/** 改一处草稿。 */
	const patch = (change: (current: FacetSettings) => FacetSettings): void => {
		setDraft((current) => (current === undefined ? current : change(current)));
		setSaveError(undefined);
	};

	const save = useCallback(
		async (next: FacetSettings): Promise<void> => {
			setSaveError(undefined);
			try {
				const saved = normalizeLoadedSettings(await data.saveSettings(next));
				setSettings(saved);
				// 提交期间又改过就保留新的草稿，下一次自动保存会把两处改动一起提交
				setDraft((current) =>
					current !== undefined && JSON.stringify(current) !== JSON.stringify(next) ? current : saved,
				);
				onSettingsApplied?.(saved);
			} catch (error) {
				setSaveError(error instanceof Error ? error.message : String(error));
			}
		},
		[data, onSettingsApplied],
	);

	const isDirty =
		settings !== undefined && draft !== undefined && JSON.stringify(settings) !== JSON.stringify(draft);

	/** 保存函数每次渲染都是新的，定时器只按草稿与脏标记重置，避免父组件重绘把等待时间一直推后 */
	const saveRef = useRef(save);
	saveRef.current = save;

	// 草稿变化后延迟提交，一秒内继续改就重新计时
	useEffect(() => {
		if (!isDirty || draft === undefined) {
			return;
		}
		const timer = setTimeout(() => {
			void saveRef.current(draft);
		}, AUTO_SAVE_DELAY_MS);
		return () => {
			clearTimeout(timer);
		};
	}, [draft, isDirty]);

	// 关闭设置时还在等定时器的改动立刻提交，不让最后一秒的编辑丢掉
	const pendingRef = useRef<FacetSettings | undefined>(undefined);
	pendingRef.current = isDirty ? draft : undefined;
	const flushPending = useCallback(() => {
		const pending = pendingRef.current;
		if (pending !== undefined) {
			pendingRef.current = undefined;
			void saveRef.current(pending).catch(() => undefined);
		}
	}, []);
	useEffect(() => {
		if (!open) {
			flushPending();
		}
	}, [open, flushPending]);
	useEffect(() => flushPending, [flushPending]);

	// 切换目标主机前先落盘当前主机尚未触发防抖的改动，避免丢失最后一秒修改
	const handleSelectTargetHost = useCallback(
		(endpoint: string): void => {
			if (endpoint === selectedHostEndpoint) {
				return;
			}
			flushPending();
			onSelectTargetHost?.(endpoint);
		},
		[flushPending, onSelectTargetHost, selectedHostEndpoint],
	);

	const activeLabelKey = sectionLabelKey(section);
	const scopeLabel = isHostSettingsSection(section)
		? (activeTargetHost?.label ?? t("settings.group.host"))
		: isRemoteHostsSection(section)
			? t("settings.group.remoteHosts")
			: t("settings.group.app");

	return (
		<Modal open={open} onClose={onClose} label={t("settings.title")} className="set-page">
			<aside className="set-sidebar">
				<div className="set-sidebar-head">
					<h1 className="set-title">{t("settings.title")}</h1>
				</div>
				<SettingsNav
					section={section}
					onSectionChange={handleSectionChange}
					targetHosts={targetHosts}
					selectedHostEndpoint={selectedHostEndpoint ?? activeTargetHost?.endpoint}
					onSelectTargetHost={handleSelectTargetHost}
				/>
			</aside>

			<div className="set-main">
				<header className={isScrolled ? "set-main-head is-scrolled" : "set-main-head"}>
					<nav className="set-main-crumbs" aria-label={t("settings.categories")}>
						<span className="set-main-crumb">{t("settings.title")}</span>
						<span className="set-main-crumb-sep" aria-hidden="true">
							/
						</span>
						<span className={isScrolled ? "set-main-crumb ell" : "set-main-crumb is-current ell"}>
							{scopeLabel}
						</span>
						{isScrolled ? (
							<>
								<span className="set-main-crumb-sep" aria-hidden="true">
									/
								</span>
								<span className="set-main-crumb is-current ell">{t(activeLabelKey)}</span>
							</>
						) : null}
					</nav>
					<IconButton
						variant="ghost"
						size="sm"
						className="set-close"
						aria-label={t("settings.close")}
						onClick={onClose}
					>
						<X size={ICON_SIZE.lg} />
					</IconButton>
				</header>

				<ScrollArea
					ref={contentRef}
					className="set-content"
					onScroll={(event) => {
						const scrolled = event.currentTarget.scrollTop > 0;
						setIsScrolled((prev) => (prev === scrolled ? prev : scrolled));
					}}
				>
					<div className="set-content-inner">
						<div className="set-page-head">
							<h2 className="set-main-title">{t(activeLabelKey)}</h2>
						</div>
						{section === "automations" ? (
							<section className="set-section">
								{automations === undefined ? (
									<p className="set-hint">{t("settings.automationsPage.unavailable")}</p>
								) : (
									<AutomationsSection
										data={automations}
										canEdit={canEdit}
										{...(onOpenSession === undefined ? {} : { onOpenSession })}
									/>
								)}
							</section>
						) : null}

						{section === "general" ? (
							<GeneralSection
								uiScale={uiScale}
								onUiScaleChange={onUiScaleChange}
								languageSetting={languageSetting}
								onLanguageChange={onLanguageChange}
								localNotifications={localNotifications}
								onLocalNotificationsChange={onLocalNotificationsChange}
							/>
						) : null}

						{section === "appearance" && appearanceLocal ? (
							<section className="set-section">
								<AppearanceSection
									draft={{ ...DEFAULT_SETTINGS, appearance: localAppearance }}
									patch={(change) => {
										const next = change({ ...DEFAULT_SETTINGS, appearance: localAppearance });
										onLocalAppearanceChange(next.appearance);
									}}
									onPreview={onAppearancePreview}
									loadSystemFonts={loadSystemFonts}
								/>
							</section>
						) : null}

						{section === "input" && inputLocal ? (
							<section className="set-section">
								<InputSection
									draft={{ ...DEFAULT_SETTINGS, input: localInput }}
									patch={(change) => {
										const next = change({ ...DEFAULT_SETTINGS, input: localInput });
										onLocalInputChange(next.input);
									}}
								/>
							</section>
						) : null}

						{section === "terminal" && terminalLocal ? (
							<section className="set-section">
								<TerminalLocalSection terminal={localTerminal} onChange={onLocalTerminalChange} />
							</section>
						) : null}

						{section === "sshHosts" && hostManager !== undefined ? (
							<SettingsSshHostsSection hostManager={hostManager} />
						) : null}

						{section === "remoteServers" && hostManager !== undefined ? (
							<SettingsRemoteServersSection hostManager={hostManager} />
						) : null}

						{isHostScopedSection &&
						!targetHostOnline &&
						activeTargetHost !== undefined &&
						onConnectTargetHost !== undefined ? (
							<div className="set-host-offline">
								<Button variant="primary" onClick={() => onConnectTargetHost(activeTargetHost.endpoint)}>
									{`${t("host.connect")} · ${activeTargetHost.label}`}
								</Button>
							</div>
						) : null}

						{section === "agents" && targetHostOnline ? (
							<fieldset className="set-lock" disabled={!canEdit}>
								<section className="set-section">
									<SettingsAgentsSection data={data} />
								</section>
							</fieldset>
						) : null}

						{section === "mcp" && targetHostOnline ? (
							<fieldset className="set-lock" disabled={!canEdit}>
								<section className="set-section">
									<SettingsMcpSection data={data} projects={mcpProjects} initialCwd={initialMcpCwd} />
								</section>
							</fieldset>
						) : null}

						{section === "prompt" && targetHostOnline ? (
							<fieldset className="set-lock" disabled={!canEdit}>
								<section className="set-section">
									<PromptSection key={selectedHostEndpoint ?? activeTargetHost?.endpoint ?? ""} data={data} />
								</section>
							</fieldset>
						) : null}

						{section === "about" ? <AboutSection about={about} data={data} /> : null}

						{needsHostSettings ? (
							<fieldset className="set-lock" disabled={!canEdit}>
								<section className="set-section">
									{loadError === undefined ? null : (
										<StatusNote
											message={t("settings.readFailed", { error: loadError })}
											onRetry={loadSettings}
										/>
									)}
									{isLoading ? <p className="set-hint">{t("settings.loading")}</p> : null}
									{/* 归档清单不依赖设置是否读到，所以不放在 draft 判空之后 */}
									{section === "archived" ? (
										<ArchivedSection
											sessions={archived?.sessions ?? []}
											isLoading={archived?.isLoading ?? false}
											error={archived?.error}
											onRefresh={archived?.onRefresh ?? (() => {})}
											onRestore={archived?.onRestore ?? (async () => {})}
											onDelete={archived?.onDelete ?? (async () => {})}
											retentionDays={draft?.session?.retentionDays}
											onRetentionDaysChange={(days) =>
												patch((current) => ({
													...current,
													session: { ...DEFAULT_SETTINGS.session, ...current.session, retentionDays: days },
												}))
											}
										/>
									) : null}
									{draft === undefined ? null : (
										<>
											{section === "models" ? (
												<ModelsSection
													data={data}
													providers={providers}
													providersError={providersError}
													onReloadProviders={() => void loadProviders()}
												/>
											) : null}
											{section === "appearance" && !appearanceLocal ? (
												<AppearanceSection
													draft={draft}
													patch={patch}
													onPreview={onAppearancePreview}
													loadSystemFonts={loadSystemFonts}
												/>
											) : null}
											{section === "input" && !inputLocal ? (
												<InputSection draft={draft} patch={patch} />
											) : null}
											{section === "terminal" && !terminalLocal ? (
												<TerminalSection draft={draft} patch={patch} data={data} />
											) : null}
											{section === "hostTerminal" ? (
												<TerminalSection draft={draft} patch={patch} data={data} />
											) : null}
											{saveError === undefined ? null : (
												<StatusNote
													message={t("settings.saveFailed", { error: saveError })}
													onRetry={() => void save(draft)}
												/>
											)}
										</>
									)}
								</section>
							</fieldset>
						) : null}
					</div>
				</ScrollArea>
			</div>
		</Modal>
	);
}
