/**
 * 远程配对链接（`facet://<host>:<port>?code=<code>`）的纯函数格式化与解析。
 *
 * 不依赖 DOM 或 Node API，供设置页生成链接与新增主机弹窗粘贴解析共用。
 */

/** 配对链接的统一协议头。 */
export const PAIRING_LINK_SCHEME = "facet://";

/** 解析后的配对链接内容。 */
export interface ParsedPairingLink {
	/** 远端主机名或 IP（IPv6 不含方括号） */
	readonly host: string;
	/** 远端监听端口（1..65535） */
	readonly port: number;
	/** 归一化后的 `host:port`（IPv6 带方括号） */
	readonly endpoint: string;
	/** 一次性配对码 */
	readonly code: string;
}

/** 构造 `facet://<host>:<port>?code=<code>` 链接。 */
export function formatPairingLink(host: string, port: number, code: string): string {
	const cleanHost = host.trim();
	const formattedHost = cleanHost.includes(":") && !cleanHost.startsWith("[") ? `[${cleanHost}]` : cleanHost;
	return `${PAIRING_LINK_SCHEME}${formattedHost}:${port}?code=${encodeURIComponent(code.trim())}`;
}

/**
 * 解析 `facet://<host>:<port>?code=<code>` 配对链接。
 *
 * 协议头、主机名、端口或 `code` 参数不合法时返回 `undefined`。
 */
export function parsePairingLink(input: string): ParsedPairingLink | undefined {
	const trimmed = input.trim();
	if (!trimmed.toLowerCase().startsWith(PAIRING_LINK_SCHEME)) {
		return undefined;
	}
	let url: URL;
	try {
		url = new URL(trimmed);
	} catch {
		return undefined;
	}
	if (url.protocol !== "facet:") {
		return undefined;
	}
	const rawHost = url.hostname.trim();
	if (rawHost.length === 0) {
		return undefined;
	}
	const port = Number(url.port);
	if (!Number.isInteger(port) || port < 1 || port > 65_535) {
		return undefined;
	}
	const code = url.searchParams.get("code")?.trim() ?? "";
	if (code.length === 0) {
		return undefined;
	}
	// `URL.hostname` 在 IPv6 下保留方括号，拆分 host 时剥离并在 endpoint 保留
	const host = rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;
	const endpoint = host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;
	return { host, port, endpoint, code };
}

/** 校验用户输入的端口号（1..65535 的十进制整数）。 */
export function parseRemotePort(input: string): number | undefined {
	const trimmed = input.trim();
	if (!/^\d+$/.test(trimmed)) {
		return undefined;
	}
	const port = Number(trimmed);
	if (!Number.isInteger(port) || port < 1 || port > 65_535) {
		return undefined;
	}
	return port;
}
