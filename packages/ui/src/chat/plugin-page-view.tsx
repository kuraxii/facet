/**
 * 中栏沙箱插件页面容器。
 *
 * 使用 `<iframe sandbox="allow-scripts" srcDoc={...} />` 隔离插件脚本与样式：
 * - 实时读取并同步宿主根元素的语义主题 CSS 变量，自然融入 Facet 8 套明暗主题；
 * - 通过 `facet-plugin-bridge/v1` `postMessage` 协议向插件暴露受控宿主能力（RPC、目录选择、
 *   确认弹窗、轻提示、打开会话、只读项目与模型列表）；
 * - 仅接受来自当前 iframe `contentWindow` 的消息，杜绝跨窗口伪造。
 */
import type { PluginPageDocument } from "@facet/protocol";
import { RotateCw } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../common/Button.tsx";
import { ConfirmDialog } from "../common/ConfirmDialog.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import type { PluginsDataSource } from "./plugins-data-source.ts";
import {
	buildPluginHostCss,
	injectPluginBridgeIntoHtml,
	PLUGIN_BRIDGE_PROTOCOL,
	PLUGIN_THEME_TOKEN_NAMES,
	parsePluginBridgeRequest,
} from "./plugins-model.ts";
import { StatusNote } from "./settings-layout.tsx";

/** 沙箱插件页参数。 */
export interface PluginPageViewProps {
	/** 插件标识 */
	pluginId: string;
	/** 页面标识 */
	pageId: string;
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

/** 渲染单个宿主插件提供的沙箱页面。 */
export function PluginPageView({ pluginId, pageId, data, onOpenSession }: PluginPageViewProps): ReactNode {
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

	// 监听主题切换并实时推送变量到 iframe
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

	// 订阅插件变更事件并通知 iframe 按需刷新
	useEffect(() => {
		return data.subscribe(() => {
			const target = iframeRef.current?.contentWindow;
			if (target === null || target === undefined) return;
			target.postMessage({ protocol: PLUGIN_BRIDGE_PROTOCOL, kind: "event", event: "plugins/changed" }, "*");
		});
	}, [data]);

	// 处理来自当前 iframe 的受控桥接请求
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
		return (
			<div className="plugin-page">
				<div className="plugin-empty">
					<p className="plugin-hint">{t("plugins.loading")}</p>
				</div>
			</div>
		);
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
