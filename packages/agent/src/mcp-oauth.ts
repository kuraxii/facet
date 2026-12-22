/**
 * 远程 HTTP MCP 服务器的 OAuth 授权编排。
 *
 * 复用 `@earendil-works/pi-mcp/oauth` 的两段式流程：
 * 1. 先尝试静默刷新已存 Token；需要浏览器授权时起本地回环监听并签发 `authUrl`；
 * 2. 等待本地回环回调自动落盘，或由界面（如经 SSH 连接远端主机时）提交从浏览器复制的
 *    重定向 URL 完成授权码换取；随时支持取消并清理监听端口。
 */
import { randomUUID } from "node:crypto";
import {
	completeMcpSignIn,
	listenForLoopbackSignIn,
	type McpLoopbackCallback,
	type McpOAuthSettings,
	type McpSignInRedirect,
	type OAuthCallbackPage,
	responseFromRedirectUrl,
	startMcpSignIn,
	waitForLoopbackSignIn,
} from "@earendil-works/pi-mcp/oauth";
import type { McpOAuthConfig, McpOAuthStatus, McpServerRecord } from "@facet/protocol";
import type { McpAuthFileStore } from "./mcp-auth-store.ts";
import { resolveMcpConfigValue, usesMcpOAuth } from "./mcp-config.ts";
import type { SystemContextScope } from "./system-context.ts";

function escapeHtml(text: string): string {
	return text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;");
}

function renderOAuthCallbackPage(page: OAuthCallbackPage): string {
	const title = page.ok ? "MCP 授权成功" : "MCP 授权失败";
	const body = page.ok
		? "已完成 MCP 服务器授权，你可以关闭此标签页并返回 Facet。"
		: `${page.message}${page.details === undefined ? "" : `\n${page.details}`}`;
	return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body style="font-family:system-ui,sans-serif;padding:32px;line-height:1.6"><h2>${escapeHtml(title)}</h2><p>${escapeHtml(body)}</p></body></html>`;
}

/** 把 `mcp.json` 中的 `oauth` 配置转成 `pi-mcp/oauth` 所需的运行时配置。 */
export function toPiMcpOAuthSettings(
	oauth: McpOAuthConfig | undefined,
	serverName: string,
): McpOAuthSettings {
	let authServerMetadataUrl: URL | undefined;
	if (oauth?.authServerMetadataUrl !== undefined && oauth.authServerMetadataUrl.length > 0) {
		authServerMetadataUrl = new URL(oauth.authServerMetadataUrl);
	}
	const clientSecret =
		oauth?.clientSecret !== undefined && oauth.clientSecret.length > 0
			? resolveMcpConfigValue(oauth.clientSecret, `MCP "${serverName}" oauth.clientSecret`)
			: undefined;
	// Facet 非 pi.dev 域名，auto 注册模式统一走标准动态客户端注册（dcr）
	const rawReg = oauth?.clientRegistration;
	const clientRegistration: "dcr" | "cimd" = rawReg === "cimd" ? "cimd" : "dcr";
	return {
		...(oauth?.clientId === undefined ? {} : { clientId: oauth.clientId }),
		...(clientSecret === undefined ? {} : { clientSecret }),
		...(oauth?.callbackPort === undefined ? {} : { callbackPort: oauth.callbackPort }),
		...(oauth?.callbackUrl === undefined ? {} : { callbackUrl: oauth.callbackUrl }),
		...(oauth?.scope === undefined ? {} : { scope: oauth.scope }),
		...(oauth?.clientName === undefined ? {} : { clientName: oauth.clientName }),
		clientRegistration,
		...(authServerMetadataUrl === undefined ? {} : { authServerMetadataUrl }),
	};
}

interface ActiveMcpOAuth {
	loginId: string;
	serverName: string;
	serverUrl: string;
	settings: McpOAuthSettings;
	redirectUrl: string;
	authorization: McpSignInRedirect;
	loopback: McpLoopbackCallback;
	controller: AbortController;
	status: McpOAuthStatus;
	settled: boolean;
	scope: SystemContextScope;
}

/** 主机级 MCP OAuth 会话管理器，同时支持回环自动回调与远程手动粘贴重定向 URL。 */
export class McpOAuthService {
	private readonly authStore: McpAuthFileStore;
	private readonly onAuthorized: ((scope: SystemContextScope) => void) | undefined;
	private readonly active = new Map<string, ActiveMcpOAuth>();

	constructor(authStore: McpAuthFileStore, onAuthorized?: (scope: SystemContextScope) => void) {
		this.authStore = authStore;
		this.onAuthorized = onAuthorized;
	}

	/** 对指定 HTTP MCP 服务器启动一次 OAuth 授权。 */
	async start(
		record: McpServerRecord,
		scope: SystemContextScope = { kind: "global" },
	): Promise<McpOAuthStatus> {
		const { name, config } = record;
		if (config.url === undefined || !usesMcpOAuth(config)) {
			throw new Error(`MCP server "${name}" is not configured for OAuth`);
		}
		const serverUrl = config.url;
		const store = this.authStore.forServer(name, serverUrl);
		const settings = toPiMcpOAuthSettings(config.oauth, name);
		const loginId = randomUUID();
		const controller = new AbortController();

		// 先清掉同一个 server 的旧进行中流程，免得回调端口或状态打架
		for (const item of [...this.active.values()]) {
			if (item.serverName === name && !item.settled) {
				this.cancel(item.loginId);
			}
		}

		const loopback = await listenForLoopbackSignIn({
			serverUrl,
			store,
			settings,
			renderPage: renderOAuthCallbackPage,
		});

		try {
			const signIn = await startMcpSignIn({
				serverUrl,
				store,
				settings,
				clientName: "facet",
				redirectUrl: loopback.redirectUrl,
				signal: controller.signal,
			});
			if (signIn.kind === "authorized") {
				await loopback.callback.close().catch(() => undefined);
				this.onAuthorized?.(scope);
				const done: McpOAuthStatus = { loginId, serverName: name, phase: "done" };
				return done;
			}

			const initialStatus: McpOAuthStatus = {
				loginId,
				serverName: name,
				phase: "waiting_browser",
				authUrl: signIn.authorizationUrl,
			};
			const entry: ActiveMcpOAuth = {
				loginId,
				serverName: name,
				serverUrl,
				settings,
				redirectUrl: loopback.redirectUrl,
				authorization: signIn,
				loopback,
				controller,
				status: initialStatus,
				settled: false,
				scope,
			};
			this.active.set(loginId, entry);
			void this.awaitLoopback(entry);
			return initialStatus;
		} catch (error) {
			await loopback.callback.close().catch(() => undefined);
			throw error;
		}
	}

	/** 查询一次 OAuth 登录的当前状态。 */
	status(loginId: string): McpOAuthStatus {
		const entry = this.active.get(loginId);
		if (entry === undefined) {
			throw new Error(`Unknown MCP OAuth loginId: ${loginId}`);
		}
		return entry.status;
	}

	/** 由用户在界面粘贴浏览器重定向 URL，用于回环不可达（如 SSH 远端主机）场景。 */
	async submitRedirect(loginId: string, redirectUrl: string): Promise<McpOAuthStatus> {
		const entry = this.active.get(loginId);
		if (entry === undefined) {
			throw new Error(`Unknown MCP OAuth loginId: ${loginId}`);
		}
		if (entry.settled) {
			return entry.status;
		}
		try {
			const response = responseFromRedirectUrl(redirectUrl.trim(), entry.authorization);
			await completeMcpSignIn({
				serverUrl: entry.serverUrl,
				store: this.authStore.forServer(entry.serverName, entry.serverUrl),
				settings: entry.settings,
				clientName: "facet",
				redirectUrl: entry.redirectUrl,
				authorization: entry.authorization,
				response,
				signal: entry.controller.signal,
			});
			this.finishEntry(entry, { loginId: entry.loginId, serverName: entry.serverName, phase: "done" });
		} catch (error) {
			this.finishEntry(entry, {
				loginId: entry.loginId,
				serverName: entry.serverName,
				phase: "failed",
				error: error instanceof Error ? error.message : String(error),
			});
		}
		return entry.status;
	}

	/** 取消一次进行中的 OAuth 授权并关闭回环回调监听。 */
	cancel(loginId: string): boolean {
		const entry = this.active.get(loginId);
		if (entry === undefined || entry.settled) {
			return false;
		}
		this.finishEntry(entry, {
			loginId: entry.loginId,
			serverName: entry.serverName,
			phase: "cancelled",
		});
		return true;
	}

	/** 清理所有未完成的 OAuth 会话监听，随工厂销毁调用。 */
	dispose(): void {
		for (const entry of this.active.values()) {
			if (!entry.settled) {
				entry.settled = true;
				entry.controller.abort();
				void entry.loopback.callback.close().catch(() => undefined);
			}
		}
		this.active.clear();
	}

	private async awaitLoopback(entry: ActiveMcpOAuth): Promise<void> {
		try {
			const response = await waitForLoopbackSignIn({
				callback: entry.loopback.callback,
				authorization: entry.authorization,
				signal: entry.controller.signal,
			});
			if (entry.settled) {
				return;
			}
			await completeMcpSignIn({
				serverUrl: entry.serverUrl,
				store: this.authStore.forServer(entry.serverName, entry.serverUrl),
				settings: entry.settings,
				clientName: "facet",
				redirectUrl: entry.redirectUrl,
				authorization: entry.authorization,
				response,
				signal: entry.controller.signal,
			});
			this.finishEntry(entry, {
				loginId: entry.loginId,
				serverName: entry.serverName,
				phase: "done",
			});
		} catch (error) {
			if (entry.settled) {
				return;
			}
			this.finishEntry(entry, {
				loginId: entry.loginId,
				serverName: entry.serverName,
				phase: entry.controller.signal.aborted ? "cancelled" : "failed",
				...(entry.controller.signal.aborted
					? {}
					: { error: error instanceof Error ? error.message : String(error) }),
			});
		}
	}

	private finishEntry(entry: ActiveMcpOAuth, next: McpOAuthStatus): void {
		if (entry.settled) {
			return;
		}
		entry.settled = true;
		entry.status = next;
		entry.controller.abort();
		void entry.loopback.callback.close().catch(() => undefined);
		if (next.phase === "done") {
			this.onAuthorized?.(entry.scope);
		}
	}
}
