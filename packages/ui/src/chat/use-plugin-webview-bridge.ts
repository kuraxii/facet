/**
 * 插件沙箱 iframe 的主题同步与 `facet-plugin-bridge/v1` 消息桥接 Hook。
 *
 * 从 `plugin-page-view.tsx` 拆出，保持主容器在健康行数上限内。
 */
import { type RefObject, useCallback, useEffect, useState } from "react";
import type { PluginsDataSource } from "./plugins-data-source.ts";
import {
	PLUGIN_BRIDGE_PROTOCOL,
	PLUGIN_THEME_TOKEN_NAMES,
	parsePluginBridgeRequest,
} from "./plugins-model.ts";

/** 沙箱页面发起的待确认对话框状态。 */
export interface WebviewPendingConfirm {
	id: string;
	title: string;
	description: string;
	confirmLabel?: string;
	tone: "default" | "caution" | "danger";
}

/** 读取宿主根元素当前生效的主题令牌快照。 */
export function readHostThemeSnapshot(): { tokens: Record<string, string>; base: string } {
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

/** 管理插件 iframe 的双向桥接消息、主题推送与 `plugins/changed` 转发。 */
export function usePluginWebviewBridge(options: {
	iframeRef: RefObject<HTMLIFrameElement | null>;
	pluginId: string;
	data: PluginsDataSource;
	onOpenSession?: (file: string) => void;
}) {
	const { iframeRef, pluginId, data, onOpenSession } = options;
	const [pendingConfirm, setPendingConfirm] = useState<WebviewPendingConfirm | undefined>(undefined);

	const reply = useCallback(
		(id: string, ok: boolean, payload: unknown): void => {
			const target = iframeRef.current?.contentWindow;
			if (target === null || target === undefined) return;
			target.postMessage(
				ok
					? { protocol: PLUGIN_BRIDGE_PROTOCOL, kind: "response", id, ok: true, data: payload }
					: { protocol: PLUGIN_BRIDGE_PROTOCOL, kind: "response", id, ok: false, error: String(payload) },
				"*",
			);
		},
		[iframeRef],
	);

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
	}, [iframeRef]);

	useEffect(() => {
		return data.subscribe(() => {
			const target = iframeRef.current?.contentWindow;
			if (target === null || target === undefined) return;
			target.postMessage({ protocol: PLUGIN_BRIDGE_PROTOCOL, kind: "event", event: "plugins/changed" }, "*");
		});
	}, [data, iframeRef]);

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
	}, [data, iframeRef, onOpenSession, pluginId, reply]);

	const settleConfirm = useCallback(
		(confirmed: boolean): void => {
			if (pendingConfirm === undefined) return;
			const id = pendingConfirm.id;
			setPendingConfirm(undefined);
			reply(id, true, confirmed);
		},
		[pendingConfirm, reply],
	);

	return { pendingConfirm, settleConfirm };
}
