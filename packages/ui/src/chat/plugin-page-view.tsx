/**
 * 中栏插件页面容器（双轨分发：`declarative` 原生渲染 + `webview` 沙箱 iframe 逃生舱）。
 *
 * iframe 主题同步与双向消息桥接已拆至 `use-plugin-webview-bridge.ts`。
 */
import type { PluginPageDocument, PluginPageMode } from "@facet/protocol";
import { RotateCw } from "@facet/ui-primitives/icons";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../common/Button.tsx";
import { ConfirmDialog } from "../common/ConfirmDialog.tsx";
import { LoadingBar } from "../common/LoadingBar.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { PluginDeclarativePage } from "./plugin-declarative-page.tsx";
import type { PluginsDataSource } from "./plugins-data-source.ts";
import { buildPluginHostCss, injectPluginBridgeIntoHtml } from "./plugins-model.ts";
import { StatusNote } from "./settings-layout.tsx";
import { readHostThemeSnapshot, usePluginWebviewBridge } from "./use-plugin-webview-bridge.ts";

/** 插件页容器参数。 */
export interface PluginPageViewProps {
	/** 插件标识 */
	pluginId: string;
	/** 页面标识 */
	pageId: string;
	/** 显式渲染模式；未传时按插件清单自动探测，缺省回退 `webview` */
	mode?: PluginPageMode;
	/** 声明式模式下的视图 RPC 方法名 */
	viewRpc?: string;
	/** 本机插件数据源 */
	data: PluginsDataSource;
	/** 打开指定会话文件并切回主栏对话 */
	onOpenSession?: (file: string) => void;
}

interface ResolvedPageMode {
	mode: PluginPageMode;
	viewRpc?: string;
}

/** 按数据源隔离的页面模式与文档快照缓存，避免切回已访问页面时闪空白。 */
const pageModeCache = new WeakMap<PluginsDataSource, Map<string, ResolvedPageMode>>();
const pageDocCache = new WeakMap<PluginsDataSource, Map<string, PluginPageDocument>>();

function readCachedEntry<T>(
	store: WeakMap<PluginsDataSource, Map<string, T>>,
	data: PluginsDataSource,
	key: string,
): T | undefined {
	return store.get(data)?.get(key);
}

function writeCachedEntry<T>(
	store: WeakMap<PluginsDataSource, Map<string, T>>,
	data: PluginsDataSource,
	key: string,
	value: T,
): void {
	let map = store.get(data);
	if (map === undefined) {
		map = new Map();
		store.set(data, map);
	}
	map.set(key, value);
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** 渲染单个宿主插件页面（自动分发到声明式原生渲染器或沙箱 iframe）。 */
export function PluginPageView({
	pluginId,
	pageId,
	mode,
	viewRpc,
	data,
	onOpenSession,
}: PluginPageViewProps): ReactNode {
	const cacheKey = `${pluginId}::${pageId}`;
	const [resolved, setResolved] = useState<ResolvedPageMode | undefined>(() =>
		mode === undefined
			? readCachedEntry(pageModeCache, data, cacheKey)
			: { mode, ...(viewRpc === undefined ? {} : { viewRpc }) },
	);

	useEffect(() => {
		if (mode !== undefined) {
			const explicit: ResolvedPageMode = { mode, ...(viewRpc === undefined ? {} : { viewRpc }) };
			writeCachedEntry(pageModeCache, data, cacheKey, explicit);
			setResolved(explicit);
			return;
		}
		let cancelled = false;
		setResolved(readCachedEntry(pageModeCache, data, cacheKey));
		void data
			.loadPlugins()
			.then((list) => {
				if (cancelled) return;
				const page = list.find((item) => item.id === pluginId)?.pages.find((entry) => entry.id === pageId);
				const next: ResolvedPageMode = {
					mode: page?.mode ?? "webview",
					...(page?.viewRpc === undefined ? {} : { viewRpc: page.viewRpc }),
				};
				writeCachedEntry(pageModeCache, data, cacheKey, next);
				setResolved(next);
			})
			.catch(() => {
				if (!cancelled) setResolved({ mode: "webview" });
			});
		return () => {
			cancelled = true;
		};
	}, [cacheKey, data, mode, pageId, pluginId, viewRpc]);

	if (resolved === undefined) {
		return <PluginPageLoading identity={cacheKey} />;
	}
	if (resolved.mode === "declarative") {
		return (
			<PluginDeclarativePage
				pluginId={pluginId}
				pageId={pageId}
				viewRpc={resolved.viewRpc}
				data={data}
				onOpenSession={onOpenSession}
			/>
		);
	}
	return <PluginWebviewPage pluginId={pluginId} pageId={pageId} data={data} onOpenSession={onOpenSession} />;
}

function PluginPageLoading({ identity }: { identity: string }): ReactNode {
	return (
		<div className="plugin-page">
			<LoadingBar active identity={identity} />
		</div>
	);
}

function PluginWebviewPage({
	pluginId,
	pageId,
	data,
	onOpenSession,
}: Omit<PluginPageViewProps, "mode" | "viewRpc">): ReactNode {
	const { t, language } = useI18n();
	const iframeRef = useRef<HTMLIFrameElement | null>(null);
	const cacheKey = `${pluginId}::${pageId}`;
	const [doc, setDoc] = useState<PluginPageDocument | undefined>(() =>
		readCachedEntry(pageDocCache, data, cacheKey),
	);
	const [loadError, setLoadError] = useState<string | undefined>(undefined);
	const [loading, setLoading] = useState(false);
	const { pendingConfirm, settleConfirm } = usePluginWebviewBridge({
		iframeRef,
		pluginId,
		data,
		onOpenSession,
	});

	const loadPage = useCallback(async (): Promise<void> => {
		setLoadError(undefined);
		setLoading(true);
		try {
			const loaded = await data.loadPageHtml(pluginId, pageId);
			writeCachedEntry(pageDocCache, data, cacheKey, loaded);
			setDoc(loaded);
		} catch (error) {
			setLoadError(errorText(error));
		} finally {
			setLoading(false);
		}
	}, [cacheKey, data, pluginId, pageId]);

	useEffect(() => {
		setDoc(readCachedEntry(pageDocCache, data, cacheKey));
		void loadPage();
	}, [cacheKey, data, loadPage]);

	const srcDoc = useMemo(() => {
		if (doc === undefined) return undefined;
		const theme = readHostThemeSnapshot();
		const css = buildPluginHostCss(theme.tokens, theme.base);
		return injectPluginBridgeIntoHtml(doc.html, css, {
			pluginId,
			pageId,
			locale: language,
		});
	}, [doc, language, pageId, pluginId]);

	if (loadError !== undefined) {
		return (
			<div className="plugin-page">
				<div className="plugin-errors">
					<StatusNote message={loadError} onRetry={() => void loadPage()} />
				</div>
			</div>
		);
	}

	if (srcDoc === undefined) {
		return <PluginPageLoading identity={cacheKey} />;
	}

	return (
		<div className="plugin-frame-host">
			<LoadingBar active={loading} identity={cacheKey} />
			<div className="plugin-frame-bar">
				<span className="plugin-frame-title">{doc?.title}</span>
				<Button variant="ghost" size="sm" onClick={() => void loadPage()}>
					<RotateCw size={ICON_SIZE.sm} />
					<span>{t("plugins.reload")}</span>
				</Button>
			</div>
			<iframe
				ref={iframeRef}
				title={doc?.title ?? pluginId}
				sandbox="allow-scripts"
				className="plugin-frame"
				srcDoc={srcDoc}
			/>
			<ConfirmDialog
				open={pendingConfirm !== undefined}
				title={pendingConfirm?.title ?? ""}
				description={pendingConfirm?.description ?? ""}
				confirmLabel={pendingConfirm?.confirmLabel ?? t("plugins.confirm")}
				tone={pendingConfirm?.tone ?? "caution"}
				onCancel={() => settleConfirm(false)}
				onConfirm={() => settleConfirm(true)}
			/>
		</div>
	);
}
