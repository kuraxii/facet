/**
 * 声明式原生插件页宿主容器。
 *
 * 通过插件 RPC 获取纯 JSON 描述的 `PluginViewDocument`，由 Facet 原生组件直接渲染：
 * - 单顶栏整合标题、副标、动作按钮与刷新；
 * - 若文档声明 `nav`，自动呈现左导航 + 右内容双栏布局；
 * - 统一承载 `ConfirmDialog`、`PluginDeclarativeModal`、`plugins/changed` 自动刷新与受控轮询。
 */
import {
	type ModelInfo,
	type PluginViewAction,
	type PluginViewDocument,
	type PluginViewModalSpec,
	type PluginViewRpcCall,
	parsePluginViewDocument,
} from "@facet/protocol";
import { RotateCw } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "../common/Badge.tsx";
import { ConfirmDialog } from "../common/ConfirmDialog.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { ListRow } from "../common/ListRow.tsx";
import { StatusDot } from "../common/StatusDot.tsx";
import { ScrollArea } from "../common/scroll-area.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { PluginDeclarativeBlockView } from "./plugin-declarative-blocks.tsx";
import { PluginDeclarativeModal } from "./plugin-declarative-modal.tsx";
import { extractRpcActionFeedback } from "./plugin-declarative-model.ts";
import { PluginViewActionButton } from "./plugin-declarative-rows.tsx";
import { PluginIcon } from "./plugin-icon.tsx";
import type { PluginsDataSource } from "./plugins-data-source.ts";
import { StatusNote } from "./settings-layout.tsx";

/** 声明式原生插件页参数。 */
export interface PluginDeclarativePageProps {
	/** 插件标识 */
	pluginId: string;
	/** 页面标识 */
	pageId: string;
	/** 视图渲染 RPC 方法名，缺省 `ui.render` */
	viewRpc?: string;
	/** 宿主插件数据源 */
	data: PluginsDataSource;
	/** 打开指定会话并切回主栏对话 */
	onOpenSession?: (file: string) => void;
}

interface PendingConfirmState {
	action: PluginViewAction;
	title: string;
	description: string;
	confirmLabel?: string;
	tone: "default" | "caution" | "danger";
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** 渲染由宿主原生组件驱动的声明式插件页面。 */
export function PluginDeclarativePage({
	pluginId,
	pageId,
	viewRpc = "ui.render",
	data,
	onOpenSession,
}: PluginDeclarativePageProps): ReactNode {
	const { t } = useI18n();
	const [doc, setDoc] = useState<PluginViewDocument | undefined>(undefined);
	const [navId, setNavId] = useState<string | undefined>(undefined);
	const [models, setModels] = useState<readonly ModelInfo[]>([]);
	const [loadError, setLoadError] = useState<string | undefined>(undefined);
	const [actionError, setActionError] = useState<string | undefined>(undefined);
	const [busy, setBusy] = useState(false);
	const [modalSpec, setModalSpec] = useState<PluginViewModalSpec | undefined>(undefined);
	const [modalError, setModalError] = useState<string | undefined>(undefined);
	const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmState | undefined>(undefined);
	const navIdRef = useRef<string | undefined>(undefined);
	const reqSeq = useRef(0);

	navIdRef.current = navId;

	const loadView = useCallback(
		async (nextNavId?: string): Promise<void> => {
			const seq = ++reqSeq.current;
			const targetNav = nextNavId ?? navIdRef.current;
			try {
				const raw = await data.invokeRpc(pluginId, viewRpc, {
					pageId,
					...(targetNav === undefined ? {} : { navId: targetNav }),
				});
				if (seq !== reqSeq.current) return;
				const parsed = parsePluginViewDocument(raw);
				if (parsed === undefined) {
					setLoadError(t("plugins.invalidView"));
					return;
				}
				setDoc(parsed);
				setLoadError(undefined);
				if (parsed.activeNavId !== undefined) {
					setNavId(parsed.activeNavId);
				}
			} catch (error) {
				if (seq === reqSeq.current) setLoadError(errorText(error));
			}
		},
		[data, pageId, pluginId, t, viewRpc],
	);

	useEffect(() => {
		setDoc(undefined);
		setNavId(undefined);
		navIdRef.current = undefined;
		setLoadError(undefined);
		void loadView(undefined);
	}, [loadView]);

	useEffect(() => {
		let cancelled = false;
		void data
			.loadModels?.()
			.then((loaded) => {
				if (!cancelled) setModels(loaded);
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, [data]);

	useEffect(() => {
		return data.subscribe(() => {
			void loadView();
		});
	}, [data, loadView]);

	const pollIntervalMs = doc?.pollIntervalMs;
	const pollRpc = doc?.pollRpc;
	useEffect(() => {
		if (pollIntervalMs === undefined) return;
		const delay = Math.max(1000, pollIntervalMs);
		let active = true;
		const timer = setInterval(() => {
			if (!active) return;
			const work = pollRpc
				? data.invokeRpc(pluginId, pollRpc.method, pollRpc.params).then(() => loadView())
				: loadView();
			void work.catch(() => undefined);
		}, delay);
		return () => {
			active = false;
			clearInterval(timer);
		};
	}, [data, loadView, pluginId, pollIntervalMs, pollRpc]);

	const invokeRpc = useCallback(
		async (call: PluginViewRpcCall, patch?: Record<string, unknown>, fromModal = false): Promise<boolean> => {
			setBusy(true);
			if (fromModal) setModalError(undefined);
			else setActionError(undefined);
			try {
				const params = { ...(call.params ?? {}), ...(patch ?? {}) };
				const result = await data.invokeRpc(pluginId, call.method, params);
				const feedback = extractRpcActionFeedback(result);
				if (feedback.toast !== undefined) {
					data.showToast?.(feedback.toast.message, feedback.toast.tone);
				}
				if (feedback.openSessionFile !== undefined) {
					onOpenSession?.(feedback.openSessionFile);
				}
				if (feedback.openUrl !== undefined) {
					window.open(feedback.openUrl, "_blank", "noopener");
				}
				await loadView();
				return true;
			} catch (error) {
				const msg = errorText(error);
				if (fromModal) setModalError(msg);
				else setActionError(msg);
				return false;
			} finally {
				setBusy(false);
			}
		},
		[data, loadView, onOpenSession, pluginId],
	);

	const handleAction = (action: PluginViewAction): void => {
		if (action.openSessionFile !== undefined) {
			onOpenSession?.(action.openSessionFile);
			return;
		}
		if (action.openUrl !== undefined) {
			window.open(action.openUrl, "_blank", "noopener");
			return;
		}
		if (action.copyText !== undefined) {
			void navigator.clipboard?.writeText(action.copyText);
			data.showToast?.(t("common.copy"), "ok");
			return;
		}
		if (action.openModal !== undefined) {
			setModalError(undefined);
			setModalSpec(action.openModal);
			return;
		}
		if (action.rpc === undefined) return;
		if (action.confirm !== undefined) {
			setPendingConfirm({
				action,
				title: action.confirm.title,
				description: action.confirm.description,
				confirmLabel: action.confirm.confirmLabel,
				tone: action.confirm.tone ?? "caution",
			});
			return;
		}
		void invokeRpc(action.rpc);
	};

	const activeNavId = navId ?? doc?.activeNavId ?? doc?.nav?.[0]?.id;
	const hasNav = (doc?.nav?.length ?? 0) > 0;

	if (loadError !== undefined && doc === undefined) {
		return (
			<div className="plugin-page">
				<div className="plugin-errors">
					<StatusNote message={loadError} onRetry={() => void loadView()} />
				</div>
			</div>
		);
	}

	if (doc === undefined) {
		return (
			<div className="plugin-page">
				<div className="plugin-empty">
					<p className="plugin-hint">{t("plugins.loading")}</p>
				</div>
			</div>
		);
	}

	const blocksNode = (
		<div className="plugin-decl-content">
			{loadError !== undefined ? <StatusNote message={loadError} onRetry={() => void loadView()} /> : null}
			{actionError !== undefined ? <StatusNote message={actionError} /> : null}
			{doc.notice !== undefined ? <StatusNote message={doc.notice.message} /> : null}
			{doc.blocks.map((block) => (
				<PluginDeclarativeBlockView
					key={block.id}
					block={block}
					models={models}
					busy={busy}
					pickFolder={data.pickFolder}
					onRpc={invokeRpc}
					onAction={handleAction}
				/>
			))}
		</div>
	);

	return (
		<div className="plugin-page">
			<header className="plugin-head">
				<div className="plugin-head-lead">
					<h1 className="plugin-title ell">{doc.title}</h1>
					{doc.subtitle ? <Badge>{doc.subtitle}</Badge> : null}
				</div>
				<div className="plugin-head-actions">
					{doc.headerActions?.map((action) => (
						<PluginViewActionButton key={action.id} action={action} busy={busy} onAction={handleAction} />
					))}
					<IconButton
						variant="ghost"
						size="sm"
						aria-label={t("plugins.reload")}
						disabled={busy}
						onClick={() => void loadView()}
					>
						<RotateCw size={ICON_SIZE.sm} />
					</IconButton>
				</div>
			</header>

			{hasNav ? (
				<div className="plugin-decl-shell">
					<aside className="plugin-decl-nav">
						<ScrollArea className="plugin-decl-nav-scroll">
							<div className="plugin-decl-nav-inner">
								{doc.nav?.map((item) => (
									<ListRow
										key={item.id}
										size="md"
										interactive
										selected={item.id === activeNavId}
										className="set-nav-item plugin-decl-nav-item"
										onClick={() => {
											setNavId(item.id);
											void loadView(item.id);
										}}
									>
										{item.icon === undefined ? null : (
											<PluginIcon name={item.icon} size={ICON_SIZE.md} className="set-nav-icon" />
										)}
										<span className="set-nav-label ell">{item.label}</span>
										{item.statusTone === undefined ? null : <StatusDot tone={item.statusTone} />}
										{item.count !== undefined ? <Badge>{String(item.count)}</Badge> : null}
									</ListRow>
								))}
							</div>
						</ScrollArea>
					</aside>
					<ScrollArea className="plugin-body">
						<div className="plugin-decl-main">{blocksNode}</div>
					</ScrollArea>
				</div>
			) : (
				<ScrollArea className="plugin-body">
					<div className="plugin-decl-main">{blocksNode}</div>
				</ScrollArea>
			)}

			<PluginDeclarativeModal
				spec={modalSpec}
				models={models}
				busy={busy}
				error={modalError}
				pickFolder={data.pickFolder}
				onClose={() => {
					setModalSpec(undefined);
					setModalError(undefined);
				}}
				onSubmit={async (values) => {
					if (modalSpec === undefined) return;
					const ok = await invokeRpc(modalSpec.rpc, values, true);
					if (ok) {
						setModalSpec(undefined);
						setModalError(undefined);
					}
				}}
			/>

			<ConfirmDialog
				open={pendingConfirm !== undefined}
				title={pendingConfirm?.title ?? ""}
				description={pendingConfirm?.description ?? ""}
				confirmLabel={pendingConfirm?.confirmLabel ?? t("plugins.confirm")}
				tone={pendingConfirm?.tone ?? "caution"}
				busy={busy}
				onCancel={() => setPendingConfirm(undefined)}
				onConfirm={() => {
					const target = pendingConfirm?.action.rpc;
					setPendingConfirm(undefined);
					if (target !== undefined) void invokeRpc(target);
				}}
			/>
		</div>
	);
}
