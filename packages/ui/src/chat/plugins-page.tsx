/**
 * 宿主插件中心页面（列表 + 详情编排 + 安装弹窗）。
 *
 * 列表卡片与安装弹窗已拆至 `plugin-list-card.tsx` / `plugin-install-modal.tsx`，
 * 本文件只负责数据编排与视图切换。
 */
import type { PluginDetail, PluginSummary } from "@facet/protocol";
import { ArrowLeft, Plug, Plus, RefreshCw } from "@facet/ui-primitives/icons";
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../common/Button.tsx";
import { ConfirmDialog } from "../common/ConfirmDialog.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { LoadingBar } from "../common/LoadingBar.tsx";
import { ScrollArea } from "../common/scroll-area.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { useModalPresence } from "../modal.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { useHoverTip } from "../tip.tsx";
import { PluginDetailView } from "./plugin-detail-view.tsx";
import { PluginInstallModal } from "./plugin-install-modal.tsx";
import { PluginListCard } from "./plugin-list-card.tsx";
import type { PluginsDataSource } from "./plugins-data-source.ts";
import { StatusNote } from "./settings-layout.tsx";

/** 插件中心页参数。 */
export interface PluginsPageProps {
	/** 本机插件数据源 */
	data: PluginsDataSource;
	/** 外层已预取的插件清单，提供时首帧直出并后台静默刷新 */
	initialPlugins?: readonly PluginSummary[];
	/** 当前连接是否具备管理权限 */
	canManage?: boolean;
	/** 打开某个插件页面 */
	onOpenPluginPage?: (pluginId: string, pageId: string) => void;
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export function PluginsPage({
	data,
	initialPlugins,
	canManage = true,
	onOpenPluginPage,
}: PluginsPageProps): ReactNode {
	const { t } = useI18n();
	const tip = useHoverTip();
	const [plugins, setPlugins] = useState<readonly PluginSummary[]>(() => initialPlugins ?? []);
	const [loading, setLoading] = useState(initialPlugins === undefined);
	const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
	const [detail, setDetail] = useState<PluginDetail | undefined>(undefined);
	const [loadError, setLoadError] = useState<string | undefined>(undefined);
	const [actionError, setActionError] = useState<string | undefined>(undefined);
	const [busyId, setBusyId] = useState<string | undefined>(undefined);
	const [installOpen, setInstallOpen] = useState(false);
	const installMounted = useModalPresence(installOpen);
	const [installSource, setInstallSource] = useState("");
	const [pendingRemove, setPendingRemove] = useState<PluginSummary | undefined>(undefined);
	const listSeq = useRef(0);
	const detailSeq = useRef(0);

	const reloadList = useCallback(
		async (checkRemote = false): Promise<void> => {
			const seq = ++listSeq.current;
			try {
				const loaded =
					checkRemote && data.checkUpdates !== undefined
						? await data.checkUpdates()
						: await data.loadPlugins();
				if (seq !== listSeq.current) return;
				setPlugins(loaded);
				setLoadError(undefined);
				setSelectedId((current) =>
					current !== undefined && loaded.some((item) => item.id === current) ? current : undefined,
				);
			} catch (error) {
				if (seq === listSeq.current) setLoadError(errorText(error));
			} finally {
				if (seq === listSeq.current) setLoading(false);
			}
		},
		[data],
	);

	const reloadDetail = useCallback(
		async (pluginId: string | undefined): Promise<void> => {
			const seq = ++detailSeq.current;
			if (pluginId === undefined) {
				setDetail(undefined);
				return;
			}
			try {
				const loaded = await data.loadDetail(pluginId);
				if (seq === detailSeq.current) setDetail(loaded);
			} catch (error) {
				if (seq === detailSeq.current) setActionError(errorText(error));
			}
		},
		[data],
	);

	useEffect(() => {
		void reloadList();
		return data.subscribe(() => {
			void reloadList();
		});
	}, [data, reloadList]);

	useEffect(() => {
		void reloadDetail(selectedId);
	}, [reloadDetail, selectedId]);

	const runAction = async (key: string, work: () => Promise<void>): Promise<void> => {
		setBusyId(key);
		setActionError(undefined);
		try {
			await work();
		} catch (error) {
			setActionError(errorText(error));
		} finally {
			setBusyId(undefined);
		}
	};

	const handleInstall = async (event: FormEvent): Promise<void> => {
		event.preventDefault();
		const source = installSource.trim();
		if (source.length === 0) return;
		await runAction("install", async () => {
			const result = await data.installPlugin(source);
			setPlugins(result.plugins);
			setInstallSource("");
			setInstallOpen(false);
			setSelectedId(result.plugin.id);
		});
	};

	const handlePickFolder = async (): Promise<void> => {
		const folder = await data.pickFolder?.();
		if (folder !== undefined && folder.trim().length > 0) {
			setInstallSource(folder);
		}
	};

	const handleToggleEnabled = (plugin: PluginSummary, enabled: boolean): void => {
		void runAction(`toggle:${plugin.id}`, async () => {
			const result = await data.setEnabled(plugin.id, enabled);
			setPlugins(result.plugins);
			if (selectedId === plugin.id) await reloadDetail(plugin.id);
		});
	};

	const handleTogglePinned = (plugin: PluginSummary): void => {
		void runAction(`pin:${plugin.id}`, async () => {
			const result = await data.setPinned(plugin.id, !plugin.pinned);
			setPlugins(result.plugins);
			if (selectedId === plugin.id) await reloadDetail(plugin.id);
		});
	};

	const handleConfirmRemove = (): void => {
		if (pendingRemove === undefined) return;
		const target = pendingRemove.id;
		void runAction(`remove:${target}`, async () => {
			const next = await data.removePlugin(target);
			setPlugins(next);
			setPendingRemove(undefined);
			if (selectedId === target) {
				setSelectedId(undefined);
				setDetail(undefined);
			}
		});
	};

	const handleUpdate = (pluginId?: string): void => {
		if (data.updatePlugin === undefined) return;
		const updater = data.updatePlugin;
		void runAction(pluginId === undefined ? "update-all" : `update:${pluginId}`, async () => {
			const result = await updater(pluginId);
			setPlugins(result.plugins);
			if (selectedId !== undefined && (pluginId === undefined || selectedId === pluginId)) {
				await reloadDetail(selectedId);
			}
		});
	};

	const selectedSummary =
		selectedId === undefined ? undefined : plugins.find((item) => item.id === selectedId);
	const isBusy = busyId !== undefined;
	const hasUpdates = plugins.some((item) => item.updateAvailable === true);

	return (
		<div className="plugin-page">
			<LoadingBar active={loading} />
			<header className="plugin-head">
				<div className="plugin-head-lead">
					{selectedSummary === undefined ? (
						<h1 className="plugin-title">{t("plugins.title")}</h1>
					) : (
						<Button variant="ghost" size="sm" onClick={() => setSelectedId(undefined)}>
							<ArrowLeft size={ICON_SIZE.md} />
							<span>{t("plugins.back")}</span>
						</Button>
					)}
				</div>
				<div className="plugin-head-actions">
					{hasUpdates && canManage && data.updatePlugin !== undefined ? (
						<Button variant="secondary" size="sm" disabled={isBusy} onClick={() => handleUpdate(undefined)}>
							<RefreshCw size={ICON_SIZE.sm} aria-hidden="true" />
							<span>{t("plugins.updateAll")}</span>
						</Button>
					) : null}
					<IconButton
						size="sm"
						disabled={isBusy}
						aria-label={t("plugins.refresh")}
						onClick={() => void reloadList(true)}
						{...tip.handlers(t("plugins.refresh"))}
					>
						<RefreshCw size={ICON_SIZE.md} aria-hidden="true" />
					</IconButton>
					<Button
						variant="primary"
						size="sm"
						disabled={!canManage || isBusy}
						onClick={() => {
							setActionError(undefined);
							setInstallOpen(true);
						}}
					>
						<Plus size={ICON_SIZE.sm} aria-hidden="true" />
						<span>{t("plugins.add")}</span>
					</Button>
				</div>
			</header>

			{loadError !== undefined || actionError !== undefined ? (
				<div className="plugin-errors">
					{loadError !== undefined ? (
						<StatusNote message={loadError} onRetry={() => void reloadList()} />
					) : null}
					{actionError !== undefined ? <StatusNote message={actionError} /> : null}
				</div>
			) : null}

			<ScrollArea className="plugin-body">
				{selectedSummary === undefined && !loading && plugins.length === 0 ? (
					<div className="plugin-empty">
						<div className="plugin-empty-icon">
							<Plug size={ICON_SIZE.lg} aria-hidden="true" />
						</div>
						<p className="plugin-hint">{t("plugins.empty")}</p>
					</div>
				) : (
					<div className="plugin-inner">
						{selectedSummary !== undefined ? (
							<PluginDetailView
								plugin={selectedSummary}
								detail={detail}
								canManage={canManage}
								busy={isBusy}
								onOpenPage={onOpenPluginPage}
								onUpdate={data.updatePlugin === undefined ? undefined : handleUpdate}
								onTogglePinned={handleTogglePinned}
								onToggleEnabled={handleToggleEnabled}
								onRequestRemove={setPendingRemove}
							/>
						) : loading ? null : (
							<div className="plugin-list">
								{plugins.map((plugin) => (
									<PluginListCard
										key={plugin.id}
										plugin={plugin}
										canManage={canManage}
										busy={isBusy}
										onSelect={setSelectedId}
										onOpenPage={onOpenPluginPage}
										onToggleEnabled={handleToggleEnabled}
									/>
								))}
							</div>
						)}
					</div>
				)}
			</ScrollArea>

			{installMounted ? (
				<PluginInstallModal
					open={installOpen}
					source={installSource}
					busy={isBusy}
					canPickFolder={data.pickFolder !== undefined}
					onSourceChange={setInstallSource}
					onPickFolder={() => void handlePickFolder()}
					onSubmit={(event) => void handleInstall(event)}
					onClose={() => setInstallOpen(false)}
				/>
			) : null}

			<ConfirmDialog
				open={pendingRemove !== undefined}
				title={t("plugins.removeTitle", { name: pendingRemove?.name ?? "" })}
				description={t("plugins.removeDescription")}
				confirmLabel={t("plugins.remove")}
				tone="danger"
				busy={busyId?.startsWith("remove:") === true}
				onCancel={() => setPendingRemove(undefined)}
				onConfirm={handleConfirmRemove}
			/>
			{tip.render()}
		</div>
	);
}
