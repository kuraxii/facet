/**
 * 宿主插件界面的纯逻辑：侧栏分桶、主题变量注入与 `postMessage` 桥接协议校验。
 *
 * 不依赖 React 与 DOM，供侧栏、插件页与单测直接复用。
 */
import type { PluginBadge, PluginSummary } from "@facet/protocol";

/** 侧栏默认最多平铺的已固定插件入口数量；超出部分进入「更多」溢出菜单。 */
export const MAX_PINNED_SIDEBAR_PLUGINS = 2;

/** 宿主与插件 iframe 之间的 `postMessage` 协议标识。 */
export const PLUGIN_BRIDGE_PROTOCOL = "facet-plugin-bridge/v1";

/** 同步到插件沙箱 iframe 的 CSS 变量名清单。 */
export const PLUGIN_THEME_TOKEN_NAMES: readonly string[] = [
	"--bg-canvas",
	"--bg-subtle",
	"--bg-surface",
	"--bg-elevated",
	"--bg-hover",
	"--bg-active",
	"--fg-default",
	"--fg-muted",
	"--fg-subtle",
	"--border-subtle",
	"--border-default",
	"--accent-fg",
	"--accent-fill",
	"--accent-fill-hover",
	"--accent-fill-active",
	"--accent-on-fill",
	"--status-ok-fg",
	"--status-warn-fg",
	"--status-err-fg",
	"--status-run-fg",
	"--status-warn-bg",
	"--status-err-bg",
	"--status-warn-border",
	"--shadow-control",
	"--shadow-popover",
	"--font-sans",
	"--font-mono",
	"--text-xs",
	"--text-ui",
	"--text-body",
	"--text-title-sm",
	"--text-title-md",
	"--leading-tight",
	"--leading-ui",
	"--leading-prose",
	"--space-1",
	"--space-2",
	"--space-3",
	"--space-4",
	"--space-5",
	"--space-6",
	"--space-8",
	"--space-10",
	"--space-12",
	"--control-xs",
	"--control-sm",
	"--control-md",
	"--control-lg",
	"--radius-sm",
	"--radius-md",
	"--radius-lg",
	"--radius-xl",
	"--radius-pill",
];

/** 侧栏或「更多」菜单中的单个插件页面条目。 */
export interface SidebarPluginPageItem {
	/** 所属插件标识 */
	pluginId: string;
	/** 页面标识 */
	pageId: string;
	/** 展示标题 */
	title: string;
	/** 线性图标名 */
	icon?: string;
	/** 实时角标或状态点 */
	badge?: PluginBadge;
}

/** 侧栏插件入口分区结果。 */
export interface SidebarPluginPartition {
	/** 直接展示在侧栏「插件」下方的快捷入口（最多 `MAX_PINNED_SIDEBAR_PLUGINS` 个） */
	pinnedItems: SidebarPluginPageItem[];
	/** 收纳在「更多」浮层菜单里的其余启用插件页面 */
	overflowItems: SidebarPluginPageItem[];
	/** 是否存在任一处于 `error` 状态的插件（用于「插件」入口告警点） */
	hasPluginIssue: boolean;
}

/**
 * 将已安装插件清单切分为侧栏固定入口与「更多」溢出列表。
 *
 * 规则：仅收集 `enabled && status !== "error"` 且含 UI 页面的插件；已固定项最多保留前
 * `MAX_PINNED_SIDEBAR_PLUGINS` 个在侧栏平铺，其余与未固定项一起进入溢出菜单。
 */
export function partitionSidebarPlugins(plugins: readonly PluginSummary[]): SidebarPluginPartition {
	const pinnedItems: SidebarPluginPageItem[] = [];
	const overflowItems: SidebarPluginPageItem[] = [];
	let hasPluginIssue = false;

	for (const plugin of plugins) {
		if (plugin.status === "error") {
			hasPluginIssue = true;
			continue;
		}
		if (!plugin.enabled || plugin.pages.length === 0) {
			continue;
		}
		const primaryPage = plugin.pages[0];
		if (primaryPage === undefined) {
			continue;
		}
		const item: SidebarPluginPageItem = {
			pluginId: plugin.id,
			pageId: primaryPage.id,
			title: primaryPage.title,
			...(primaryPage.icon === undefined
				? plugin.icon === undefined
					? {}
					: { icon: plugin.icon }
				: { icon: primaryPage.icon }),
			...(plugin.badge === undefined ? {} : { badge: plugin.badge }),
		};
		if (plugin.pinned && pinnedItems.length < MAX_PINNED_SIDEBAR_PLUGINS) {
			pinnedItems.push(item);
		} else {
			overflowItems.push(item);
		}
		// 同一插件声明多个页面时，其余页面统一收入溢出菜单
		for (const extra of plugin.pages.slice(1)) {
			overflowItems.push({
				pluginId: plugin.id,
				pageId: extra.id,
				title: extra.title,
				...(extra.icon === undefined
					? plugin.icon === undefined
						? {}
						: { icon: plugin.icon }
					: { icon: extra.icon }),
			});
		}
	}

	return { pinnedItems, overflowItems, hasPluginIssue };
}

/** 生成注入插件 iframe 的宿主主题 CSS。 */
export function buildPluginHostCss(tokens: Readonly<Record<string, string>>, base: string): string {
	const lines = Object.entries(tokens)
		.filter(([key, value]) => key.startsWith("--") && value.trim().length > 0)
		.map(([key, value]) => `\t${key}: ${value};`);
	const colorScheme = base === "light" ? "light" : "dark";
	return `:root {\n\tcolor-scheme: ${colorScheme};\n${lines.join("\n")}\n}\nhtml, body {\n\tmargin: 0;\n\tpadding: 0;\n\tbackground: var(--bg-canvas);\n\tcolor: var(--fg-default);\n\tfont-family: var(--font-sans);\n\tfont-size: var(--text-body);\n\tline-height: var(--leading-ui);\n}`;
}

/** 构造注入插件 HTML 的轻量化 bridge SDK 脚本。 */
function buildBridgeBootstrapScript(meta: { pluginId: string; pageId: string; locale: string }): string {
	const serializedMeta = JSON.stringify(meta).replace(/</g, "\\u003c");
	const serializedProtocol = JSON.stringify(PLUGIN_BRIDGE_PROTOCOL);
	return `<script data-facet-bridge="true">
(() => {
	const PROTOCOL = ${serializedProtocol};
	const META = ${serializedMeta};
	let seq = 0;
	const pending = new Map();
	const listeners = new Set();
	function request(type, payload) {
		return new Promise((resolve, reject) => {
			const id = "fp-" + (++seq);
			pending.set(id, { resolve, reject });
			window.parent.postMessage({ protocol: PROTOCOL, kind: "request", id, type, payload }, "*");
		});
	}
	function applyTheme(tokens, base) {
		const root = document.documentElement;
		if (base) {
			root.dataset.themeBase = base;
			root.style.colorScheme = base === "light" ? "light" : "dark";
		}
		if (tokens && typeof tokens === "object") {
			for (const [k, v] of Object.entries(tokens)) {
				if (k.startsWith("--") && typeof v === "string") {
					root.style.setProperty(k, v);
				}
			}
		}
	}
	window.addEventListener("message", (event) => {
		const msg = event.data;
		if (!msg || msg.protocol !== PROTOCOL) return;
		if (msg.kind === "response" && typeof msg.id === "string") {
			const entry = pending.get(msg.id);
			if (!entry) return;
			pending.delete(msg.id);
			if (msg.ok) entry.resolve(msg.data);
			else entry.reject(new Error(msg.error || "Plugin bridge error"));
			return;
		}
		if (msg.kind === "theme") {
			applyTheme(msg.tokens, msg.base);
			return;
		}
		if (msg.kind === "event") {
			for (const fn of listeners) {
				try { fn(msg.event, msg.data); } catch {}
			}
		}
	});
	window.facetPlugin = Object.freeze({
		meta: Object.freeze(META),
		call: (method, params) => request("rpc:call", { method, params }),
		openSession: (file) => request("host:openSession", { file }),
		pickDirectory: () => request("host:pickDirectory"),
		confirm: (options) => request("host:confirm", options),
		toast: (message, tone) => request("host:toast", { message, tone }),
		listProjects: () => request("host:listProjects"),
		listModels: () => request("host:listModels"),
		onEvent: (fn) => {
			listeners.add(fn);
			return () => listeners.delete(fn);
		},
	});
})();
</script>`;
}

/**
 * 将宿主主题变量样式与 `window.facetPlugin` 桥接脚本注入插件 HTML。
 */
export function injectPluginBridgeIntoHtml(
	rawHtml: string,
	themeCss: string,
	meta: { pluginId: string; pageId: string; locale: string },
): string {
	const styleTag = `<style data-facet-theme="true">\n${themeCss}\n</style>`;
	const scriptTag = buildBridgeBootstrapScript(meta);
	const payload = `${styleTag}\n${scriptTag}\n`;
	if (/<head[^>]*>/i.test(rawHtml)) {
		return rawHtml.replace(/<head[^>]*>/i, (match) => `${match}\n${payload}`);
	}
	if (/<html[^>]*>/i.test(rawHtml)) {
		return rawHtml.replace(/<html[^>]*>/i, (match) => `${match}\n<head>${payload}</head>`);
	}
	return `<!doctype html><html><head><meta charset="utf-8" />${payload}</head><body>${rawHtml}</body></html>`;
}

/** 合法的 iframe 桥接请求消息。 */
export type PluginBridgeRequest =
	| { id: string; type: "rpc:call"; method: string; params?: unknown }
	| { id: string; type: "host:openSession"; file: string }
	| { id: string; type: "host:pickDirectory" }
	| {
			id: string;
			type: "host:confirm";
			title: string;
			description: string;
			confirmLabel?: string;
			tone?: "default" | "caution" | "danger";
	  }
	| { id: string; type: "host:toast"; message: string; tone?: "info" | "ok" | "warn" | "err" }
	| { id: string; type: "host:listProjects" }
	| { id: string; type: "host:listModels" };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 校验并解析来自插件 iframe 的 `postMessage` 请求；非法形状返回 `undefined`。
 */
export function parsePluginBridgeRequest(raw: unknown): PluginBridgeRequest | undefined {
	if (!isRecord(raw) || raw.protocol !== PLUGIN_BRIDGE_PROTOCOL || raw.kind !== "request") {
		return undefined;
	}
	if (typeof raw.id !== "string" || raw.id.length === 0 || typeof raw.type !== "string") {
		return undefined;
	}
	const payload = isRecord(raw.payload) ? raw.payload : {};
	switch (raw.type) {
		case "rpc:call": {
			if (typeof payload.method !== "string" || payload.method.trim().length === 0) {
				return undefined;
			}
			return { id: raw.id, type: "rpc:call", method: payload.method, params: payload.params };
		}
		case "host:openSession": {
			if (typeof payload.file !== "string" || payload.file.trim().length === 0) {
				return undefined;
			}
			return { id: raw.id, type: "host:openSession", file: payload.file };
		}
		case "host:pickDirectory":
			return { id: raw.id, type: "host:pickDirectory" };
		case "host:confirm": {
			if (typeof payload.title !== "string" || typeof payload.description !== "string") {
				return undefined;
			}
			const tone =
				payload.tone === "default" || payload.tone === "caution" || payload.tone === "danger"
					? payload.tone
					: undefined;
			return {
				id: raw.id,
				type: "host:confirm",
				title: payload.title,
				description: payload.description,
				...(typeof payload.confirmLabel === "string" ? { confirmLabel: payload.confirmLabel } : {}),
				...(tone === undefined ? {} : { tone }),
			};
		}
		case "host:toast": {
			if (typeof payload.message !== "string" || payload.message.trim().length === 0) {
				return undefined;
			}
			const tone =
				payload.tone === "info" || payload.tone === "ok" || payload.tone === "warn" || payload.tone === "err"
					? payload.tone
					: undefined;
			return {
				id: raw.id,
				type: "host:toast",
				message: payload.message,
				...(tone === undefined ? {} : { tone }),
			};
		}
		case "host:listProjects":
			return { id: raw.id, type: "host:listProjects" };
		case "host:listModels":
			return { id: raw.id, type: "host:listModels" };
		default:
			return undefined;
	}
}
