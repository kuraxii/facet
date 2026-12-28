/**
 * 声明式原生插件页的数据加载、受控轮询与动作状态 Hook。
 *
 * 从 `plugin-declarative-page.tsx` 拆出，保持视图组件简洁且易于维护。
 */
import {
	type ModelInfo,
	type PluginViewAction,
	type PluginViewDocument,
	type PluginViewModalSpec,
	type PluginViewRpcCall,
	parsePluginViewDocument,
} from "@facet/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { extractRpcActionFeedback } from "./plugin-declarative-model.ts";
import type { PluginsDataSource } from "./plugins-data-source.ts";

/** 待用户确认的动作描述。 */
export interface PendingConfirmState {
	action: PluginViewAction;
	title: string;
	description: string;
	confirmLabel?: string;
	tone: "default" | "caution" | "danger";
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** 按数据源隔离的声明式文档快照缓存，切回已访问页面时首帧直出并后台静默刷新。 */
const declarativeDocCache = new WeakMap<PluginsDataSource, Map<string, PluginViewDocument>>();

function makeDeclarativeCacheKey(pluginId: string, pageId: string, navId?: string): string {
	return `${pluginId}::${pageId}::${navId ?? ""}`;
}

function readCachedDoc(data: PluginsDataSource, key: string): PluginViewDocument | undefined {
	return declarativeDocCache.get(data)?.get(key);
}

function writeCachedDoc(data: PluginsDataSource, key: string, doc: PluginViewDocument): void {
	let map = declarativeDocCache.get(data);
	if (map === undefined) {
		map = new Map();
		declarativeDocCache.set(data, map);
	}
	map.set(key, doc);
}

/** 驱动声明式原生插件页的状态与副作用。 */
export function usePluginDeclarative(options: {
	pluginId: string;
	pageId: string;
	viewRpc: string;
	data: PluginsDataSource;
	onOpenSession?: (file: string) => void;
}) {
	const { pluginId, pageId, viewRpc, data, onOpenSession } = options;
	const { t } = useI18n();
	const [doc, setDoc] = useState<PluginViewDocument | undefined>(() =>
		readCachedDoc(data, makeDeclarativeCacheKey(pluginId, pageId, undefined)),
	);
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
				const resolvedNav = parsed.activeNavId ?? targetNav;
				writeCachedDoc(data, makeDeclarativeCacheKey(pluginId, pageId, resolvedNav), parsed);
				if (targetNav === undefined) {
					writeCachedDoc(data, makeDeclarativeCacheKey(pluginId, pageId, undefined), parsed);
				}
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
		const cached = readCachedDoc(data, makeDeclarativeCacheKey(pluginId, pageId, undefined));
		setDoc(cached);
		setNavId(cached?.activeNavId);
		navIdRef.current = cached?.activeNavId;
		setLoadError(undefined);
		void loadView(undefined);
	}, [data, loadView, pageId, pluginId]);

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

	const handleAction = useCallback(
		(action: PluginViewAction): void => {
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
		},
		[data, invokeRpc, onOpenSession, t],
	);

	const selectNav = useCallback(
		(nextId: string): void => {
			setNavId(nextId);
			void loadView(nextId);
		},
		[loadView],
	);

	const closeModal = useCallback((): void => {
		setModalSpec(undefined);
		setModalError(undefined);
	}, []);

	return {
		doc,
		activeNavId: navId ?? doc?.activeNavId ?? doc?.nav?.[0]?.id,
		models,
		loadError,
		actionError,
		busy,
		modalSpec,
		modalError,
		pendingConfirm,
		setPendingConfirm,
		loadView,
		invokeRpc,
		handleAction,
		selectNav,
		closeModal,
	};
}
