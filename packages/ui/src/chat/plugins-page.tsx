/**
 * 宿主插件中心页面（列表 + 详情编排 + 安装弹窗）。
 *
 * 借鉴 DSH 插件闭环：列表页负责安装、刷新、启停与快捷打开；点击条目切入 `PluginDetailView`
 * 查看权限声明与 README 原文并执行固定/卸载等管理动作。
 */
import type { PluginDetail, PluginSummary } from "@facet/protocol";
import { ArrowLeft, FolderOpen, Plus, Puzzle, RefreshCw } from "lucide-react";
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "../common/Badge.tsx";
import { Button } from "../common/Button.tsx";
import { ConfirmDialog } from "../common/ConfirmDialog.tsx";
import { Input } from "../common/Input.tsx";
import { StatusDot } from "../common/StatusDot.tsx";
import { Switch } from "../common/Switch.tsx";
import { ScrollArea } from "../common/scroll-area.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { Modal, useModalPresence } from "../modal.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { PluginDetailView } from "./plugin-detail-view.tsx";
import { PluginIcon } from "./plugin-icon.tsx";
import type { PluginsDataSource } from "./plugins-data-source.ts";
import { StatusNote } from "./settings-layout.tsx";

/** 插件中心页参数。 */
export interface PluginsPageProps {
	/** 本机插件数据源 */
	data: PluginsDataSource;
	/** 当前连接是否具备管理权限 */
	canManage?: boolean;
	/** 打开某个插件页面 */
	onOpenPluginPage?: (pluginId: string, pageId: string) => void;
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export function PluginsPage({ data, canManage = true, onOpenPluginPage }: PluginsPageProps): ReactNode {
	const { t } = useI18n();
	const [plugins, setPlugins] = useState<readonly PluginSummary[]>([]);
	const [loading, setLoading] = useState(true);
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
						<Button variant="secondary" size="md" disabled={isBusy} onClick={() => handleUpdate(undefined)}>
							<RefreshCw size={ICON_SIZE.md} />
							<span>{t("plugins.updateAll")}</span>
						</Button>
					) : null}
					<Button variant="ghost" size="md" disabled={isBusy} onClick={() => void reloadList(true)}>
						<RefreshCw size={ICON_SIZE.md} />
						<span>{t("plugins.refresh")}</span>
					</Button>
					<Button
						variant="primary"
						size="md"
						disabled={!canManage || isBusy}
						onClick={() => {
							setActionError(undefined);
							setInstallOpen(true);
						}}
					>
						<Plus size={ICON_SIZE.md} />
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
					) : loading ? (
						<p className="plugin-hint">{t("plugins.loading")}</p>
					) : plugins.length === 0 ? (
						<div className="plugin-empty">
							<div className="plugin-empty-icon">
								<Puzzle size={ICON_SIZE.lg} />
							</div>
							<p className="plugin-hint">{t("plugins.empty")}</p>
							<Button variant="primary" size="md" disabled={!canManage} onClick={() => setInstallOpen(true)}>
								<Plus size={ICON_SIZE.md} />
								<span>{t("plugins.add")}</span>
							</Button>
						</div>
					) : (
						<div className="plugin-list">
							{plugins.map((plugin) => {
								const primaryPage = plugin.pages[0];
								return (
									<div key={plugin.id} className="plugin-card">
										<button
											type="button"
											className="plugin-card-main"
											onClick={() => setSelectedId(plugin.id)}
										>
											<div className="plugin-icon-box">
												<PluginIcon name={plugin.icon} size={ICON_SIZE.lg} />
											</div>
											<div className="plugin-card-copy">
												<div className="plugin-row-head">
													<span className="plugin-card-name">{plugin.name}</span>
													<Badge>{`v${plugin.version}`}</Badge>
													{plugin.updateAvailable ? (
														<Badge variant="accent">{t("plugins.updateAvailable")}</Badge>
													) : null}
													{plugin.status === "error" ? <StatusDot tone="err" /> : null}
												</div>
												{plugin.description.length > 0 ? (
													<span className="plugin-card-desc ell">{plugin.description}</span>
												) : null}
											</div>
										</button>
										<div className="plugin-card-actions">
											{plugin.enabled && plugin.status !== "error" && primaryPage !== undefined ? (
												<Button
													variant="secondary"
													size="sm"
													onClick={() => onOpenPluginPage?.(plugin.id, primaryPage.id)}
												>
													{t("plugins.open")}
												</Button>
											) : null}
											<Switch
												checked={plugin.enabled}
												disabled={!canManage || isBusy}
												aria-label={plugin.name}
												onCheckedChange={(checked) => handleToggleEnabled(plugin, checked)}
											/>
										</div>
									</div>
								);
							})}
						</div>
					)}
				</div>
			</ScrollArea>

			{installMounted ? (
				<Modal open={installOpen} onClose={() => setInstallOpen(false)} label={t("plugins.addTitle")}>
					<form className="plugin-install-form" onSubmit={(event) => void handleInstall(event)}>
						<h2 className="plugin-dialog-title">{t("plugins.addTitle")}</h2>
						<label className="plugin-field">
							<span className="plugin-meta-label">{t("plugins.sourceLabel")}</span>
							<div className="plugin-source-row">
								<Input
									size="md"
									value={installSource}
									placeholder={t("plugins.sourcePlaceholder")}
									onChange={(event) => setInstallSource(event.target.value)}
								/>
								{data.pickFolder === undefined ? null : (
									<Button type="button" variant="secondary" size="md" onClick={() => void handlePickFolder()}>
										<FolderOpen size={ICON_SIZE.md} />
										<span>{t("plugins.pickFolder")}</span>
									</Button>
								)}
							</div>
						</label>
						<div className="plugin-dialog-actions">
							<Button type="button" variant="ghost" size="md" onClick={() => setInstallOpen(false)}>
								{t("common.cancel")}
							</Button>
							<Button
								type="submit"
								variant="primary"
								size="md"
								disabled={isBusy || installSource.trim().length === 0}
							>
								{t("plugins.install")}
							</Button>
						</div>
					</form>
				</Modal>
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
		</div>
	);
}
