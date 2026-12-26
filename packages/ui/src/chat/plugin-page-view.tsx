/**
 * 中栏插件页面容器（双轨分发：`declarative` 原生渲染 + `webview` 沙箱 iframe 逃生舱）。
 *
 * - `mode === "declarative"`：交由 `PluginDeclarativePage` 用 Facet 原生 React 原语渲染；
 * - `mode === "webview"`（缺省）：使用 `<iframe sandbox="allow-scripts" srcDoc={...} />` 隔离插件
 *   脚本与样式，同步主题 CSS 变量并通过 `facet-plugin-bridge/v1` 提供受控宿主能力。
 */
import type { PluginPageDocument, PluginPageMode } from "@facet/protocol";
import { RotateCw } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../common/Button.tsx";
import { ConfirmDialog } from "../common/ConfirmDialog.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { PluginDeclarativePage } from "./plugin-declarative-page.tsx";
import type { PluginsDataSource } from "./plugins-data-source.ts";
import {
	buildPluginHostCss,
	injectPluginBridgeIntoHtml,
	PLUGIN_BRIDGE_PROTOCOL,
	PLUGIN_THEME_TOKEN_NAMES,
	parsePluginBridgeRequest,
} from "./plugins-model.ts";
import { StatusNote } from "./settings-layout.tsx";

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

interface PendingConfirm {
	id: string;
	title: string;
	description: string;
	confirmLabel?: string;
	tone: "default" | "caution" | "danger";
}

interface ResolvedPageMode {
	mode: PluginPageMode;
	viewRpc?: string;
}

function readHostThemeSnapshot(): { tokens: Record<string, string>; base: string } {
	if (typeof document === "undefined" || typeof getComputedStyle !== "function") {
		return { tokens: {}, base: "dark" };
	}
	const root = document.documentElement;
	const style = getComputedStyle(root);
	const tokens: Record<string, string> = {};
	for (const name of PLUGIN_THEME_TOKEN_NAMES) {
		const value = style.getPropertyValue(name).trim();
		if (value.length > 0) {
			tokens[name] = value;
		}
	}
	return { tokens, base: root.dataset.themeBase === "light" ? "light" : "dark" };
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
	const [resolved, setResolved] = useState<ResolvedPageMode | undefined>(() =>
		mode === undefined ? undefined : { mode, ...(viewRpc === undefined ? {} : { viewRpc }) },
	);

	useEffect(() => {
		if (mode !== undefined) {
			setResolved({ mode, ...(viewRpc === undefined ? {} : { viewRpc }) });
			return;
		}
		let cancelled = false;
		setResolved(undefined);
		void data
			.loadPlugins()
			.then((list) => {
				if (cancelled) return;
				const page = list.find((item) => item.id === pluginId)?.pages.find((entry) => entry.id === pageId);
				setResolved({
					mode: page?.mode ?? "webview",
					...(page?.viewRpc === undefined ? {} : { viewRpc: page.viewRpc }),
				});
			})
			.catch(() => {
				if (!cancelled) setResolved({ mode: "webview" });
			});
		return () => {
			cancelled = true;
		};
	}, [data, mode, pageId, pluginId, viewRpc]);

	if (resolved === undefined) {
		return <PluginPageLoading />;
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

function PluginPageLoading(): ReactNode {
	const { t } = useI18n();
	return (
		<div className="plugin-page">
			<div className="plugin-empty">
				<p className="plugin-hint">{t("plugins.loading")}</p>
			</div>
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
	const [doc, setDoc] = useState<PluginPageDocument | undefined>(undefined);
	const [loadError, setLoadError] = useState<string | undefined>(undefined);
	const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | undefined>(undefined);

	const loadPage = useCallback(async (): Promise<void> => {
		setLoadError(undefined);
		setDoc(undefined);
		try {
			const loaded = await data.loadPageHtml(pluginId, pageId);
			setDoc(loaded);
		} catch (error) {
			setLoadError(errorText(error));
		}
	}, [data, pluginId, pageId]);

	useEffect(() => {
		void loadPage();
	}, [loadPage]);

	const reply = useCallback((id: string, ok: boolean, payload: unknown): void => {
		const target = iframeRef.current?.contentWindow;
		if (target === null || target === undefined) return;
		target.postMessage(
			ok
				? { protocol: PLUGIN_BRIDGE_PROTOCOL, kind: "response", id, ok: true, data: payload }
				: { protocol: PLUGIN_BRIDGE_PROTOCOL, kind: "response", id, ok: false, error: String(payload) },
			"*",
		);
	}, []);

	useEffect(() => {
		if (typeof MutationObserver === "undefined") return;
		const pushTheme = (): void => {
			const target = iframeRef.current?.contentWindow;
			if (target === null || target === undefined) return;
			const snapshot = readHostThemeSnapshot();
			target.postMessage(
				{ protocol: PLUGIN_BRIDGE_PROTOCOL, kind: "theme", tokens: snapshot.tokens, base: snapshot.base },
				"*",
			);
		};
		const observer = new MutationObserver(pushTheme);
		observer.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ["data-theme", "data-theme-base", "style"],
		});
		return () => observer.disconnect();
	}, []);

	useEffect(() => {
		return data.subscribe(() => {
			const target = iframeRef.current?.contentWindow;
			if (target === null || target === undefined) return;
			target.postMessage({ protocol: PLUGIN_BRIDGE_PROTOCOL, kind: "event", event: "plugins/changed" }, "*");
		});
	}, [data]);

	useEffect(() => {
		const onMessage = (event: MessageEvent): void => {
			const win = iframeRef.current?.contentWindow;
			if (win === null || win === undefined || event.source !== win) return;
			const request = parsePluginBridgeRequest(event.data);
			if (request === undefined) return;
			switch (request.type) {
				case "rpc:call":
					data
						.invokeRpc(pluginId, request.method, request.params)
						.then((result) => reply(request.id, true, result))
						.catch((error: unknown) => reply(request.id, false, errorText(error)));
					return;
				case "host:openSession":
					if (onOpenSession === undefined) {
						reply(request.id, false, "Navigation unavailable");
						return;
					}
					onOpenSession(request.file);
					reply(request.id, true, true);
					return;
				case "host:pickDirectory":
					if (data.pickFolder === undefined) {
						reply(request.id, true, undefined);
						return;
					}
					data
						.pickFolder()
						.then((dir) => reply(request.id, true, dir))
						.catch((error: unknown) => reply(request.id, false, errorText(error)));
					return;
				case "host:confirm":
					setPendingConfirm({
						id: request.id,
						title: request.title,
						description: request.description,
						...(request.confirmLabel === undefined ? {} : { confirmLabel: request.confirmLabel }),
						tone: request.tone ?? "caution",
					});
					return;
				case "host:toast":
					data.showToast?.(request.message, request.tone);
					reply(request.id, true, true);
					return;
				case "host:listProjects":
					(data.loadProjects?.() ?? Promise.resolve([]))
						.then((projects) => reply(request.id, true, projects))
						.catch((error: unknown) => reply(request.id, false, errorText(error)));
					return;
				case "host:listModels":
					(data.loadModels?.() ?? Promise.resolve([]))
						.then((models) => reply(request.id, true, models))
						.catch((error: unknown) => reply(request.id, false, errorText(error)));
					return;
			}
		};
		window.addEventListener("message", onMessage);
		return () => window.removeEventListener("message", onMessage);
	}, [data, onOpenSession, pluginId, reply]);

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

	const settleConfirm = (confirmed: boolean): void => {
		if (pendingConfirm === undefined) return;
		const id = pendingConfirm.id;
		setPendingConfirm(undefined);
		reply(id, true, confirmed);
	};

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
		return <PluginPageLoading />;
	}

	return (
		<div className="plugin-frame-host">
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
