/**
 * MCP 服务器弹窗表单的纯逻辑转换与校验。
 *
 * 负责在结构化的 `McpServerConfig` 与表单草稿文本（参数拆行/空格引号拆词、
 * `KEY=VALUE` 环境变量/请求头、单工具 `toolExposure` 规则）之间做双向无副作用转换。
 */
import type { TranslationKey } from "@facet/i18n";
import { MCP_EXPOSURES, type McpExposure, type McpServerConfig, type McpServerRecord } from "@facet/protocol";

/** 表单传输类型。 */
export type McpTransportDraft = "stdio" | "http";

/** 编辑/新增 MCP 服务器弹窗的受控草稿状态。 */
export interface McpServerDraft {
	/** 服务器名称（仅字母、数字、_、-） */
	name: string;
	/** 传输方式 */
	transport: McpTransportDraft;
	/** stdio 命令 */
	command: string;
	/** stdio 参数文本（支持空格与双引号/单引号包裹） */
	argsText: string;
	/** stdio 工作目录 */
	cwd: string;
	/** stdio 环境变量（每行 `KEY=VALUE`） */
	envText: string;
	/** HTTP URL */
	url: string;
	/** HTTP 请求头（每行 `Key=Value`） */
	headersText: string;
	/** HTTP OAuth Client ID（可空） */
	oauthClientId: string;
	/** HTTP OAuth Scope（可空） */
	oauthScope: string;
	/** 一句话说明 */
	description: string;
	/** 默认暴露策略 */
	exposure: McpExposure;
	/** 超时秒数字符串 */
	timeoutText: string;
	/** 单工具覆写文本（每行 `tool=exposure`） */
	toolExposureText: string;
	/** 是否启用 */
	enabled: boolean;
}

const VALID_NAME_RE = /^[A-Za-z0-9_-]+$/;

/** 按 shell 习惯拆解命令行参数，保留单引号或双引号内的空格。 */
export function parseArgsText(text: string): string[] {
	const args: string[] = [];
	let current = "";
	let quote: "'" | '"' | undefined;
	let hasToken = false;

	for (let i = 0; i < text.length; i += 1) {
		const ch = text[i] ?? "";
		if (quote !== undefined) {
			if (ch === quote) {
				quote = undefined;
			} else if (ch === "\\" && quote === '"' && i + 1 < text.length) {
				i += 1;
				current += text[i] ?? "";
			} else {
				current += ch;
			}
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			hasToken = true;
			continue;
		}
		if (/\s/.test(ch)) {
			if (hasToken) {
				args.push(current);
				current = "";
				hasToken = false;
			}
			continue;
		}
		current += ch;
		hasToken = true;
	}
	if (hasToken) {
		args.push(current);
	}
	return args;
}

/** 将参数数组格式化为单行文本，带空白的参数用双引号包裹。 */
export function formatArgsText(args: readonly string[] | undefined): string {
	if (args === undefined || args.length === 0) {
		return "";
	}
	return args
		.map((item) => (item.length === 0 || /\s/.test(item) ? `"${item.replaceAll('"', '\\"')}"` : item))
		.join(" ");
}

/** 将对象按每行 `KEY=VALUE` 格式化。 */
export function formatKeyValueLines(record: Readonly<Record<string, string>> | undefined): string {
	if (record === undefined) {
		return "";
	}
	return Object.entries(record)
		.map(([k, v]) => `${k}=${v}`)
		.join("\n");
}

/** 解析每行 `KEY=VALUE` 文本为字典；空行自动忽略，缺 `=` 的行忽略。 */
export function parseKeyValueLines(text: string): Record<string, string> | undefined {
	const result: Record<string, string> = {};
	for (const rawLine of text.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (line.length === 0) {
			continue;
		}
		const eq = line.indexOf("=");
		if (eq <= 0) {
			continue;
		}
		const key = line.slice(0, eq).trim();
		const value = line.slice(eq + 1).trim();
		if (key.length > 0) {
			result[key] = value;
		}
	}
	return Object.keys(result).length > 0 ? result : undefined;
}

/** 解析单工具暴露策略覆写（每行 `pattern=exposure`）。 */
export function parseToolExposureLines(
	text: string,
): { ok: true; value: Record<string, McpExposure> | undefined } | { ok: false } {
	const mapped: Record<string, McpExposure> = {};
	for (const rawLine of text.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (line.length === 0) {
			continue;
		}
		const eq = line.indexOf("=");
		if (eq <= 0) {
			return { ok: false };
		}
		const pattern = line.slice(0, eq).trim();
		const exposure = line.slice(eq + 1).trim();
		if (pattern.length === 0 || !(MCP_EXPOSURES as readonly string[]).includes(exposure)) {
			return { ok: false };
		}
		mapped[pattern] = exposure as McpExposure;
	}
	return { ok: true, value: Object.keys(mapped).length > 0 ? mapped : undefined };
}

/** 由已有记录生成表单草稿；不传时生成默认新建草稿。 */
export function draftFromMcpRecord(record?: McpServerRecord): McpServerDraft {
	if (record === undefined) {
		return {
			name: "",
			transport: "stdio",
			command: "",
			argsText: "",
			cwd: "",
			envText: "",
			url: "",
			headersText: "",
			oauthClientId: "",
			oauthScope: "",
			description: "",
			exposure: "codemode",
			timeoutText: "",
			toolExposureText: "",
			enabled: true,
		};
	}
	const { config } = record;
	const transport: McpTransportDraft = config.url !== undefined && config.url.length > 0 ? "http" : "stdio";
	return {
		name: record.name,
		transport,
		command: config.command ?? "",
		argsText: formatArgsText(config.args),
		cwd: config.cwd ?? "",
		envText: formatKeyValueLines(config.env),
		url: config.url ?? "",
		headersText: formatKeyValueLines(config.headers),
		oauthClientId: config.oauth?.clientId ?? "",
		oauthScope: config.oauth?.scope ?? "",
		description: config.description ?? "",
		exposure: config.exposure ?? "codemode",
		timeoutText: config.timeout !== undefined ? String(config.timeout) : "",
		toolExposureText: formatKeyValueLines(config.toolExposure),
		enabled: config.enabled ?? true,
	};
}

/** 校验草稿并拼出要提交的 `(name, config)`；非法时返回 i18n 文案键。 */
export function buildMcpConfigFromDraft(
	draft: McpServerDraft,
	existing?: McpServerRecord,
): { ok: true; name: string; config: McpServerConfig } | { ok: false; errorKey: TranslationKey } {
	const name = draft.name.trim();
	if (name.length === 0 || !VALID_NAME_RE.test(name)) {
		return { ok: false, errorKey: "settings.mcpPage.errNameRequired" };
	}

	const toolExposureResult = parseToolExposureLines(draft.toolExposureText);
	if (!toolExposureResult.ok) {
		return { ok: false, errorKey: "settings.mcpPage.errToolExposureInvalid" };
	}

	const timeoutParsed = Number(draft.timeoutText.trim());
	const timeout =
		draft.timeoutText.trim().length > 0 && Number.isFinite(timeoutParsed) && timeoutParsed > 0
			? timeoutParsed
			: undefined;
	const description = draft.description.trim();

	const common: McpServerConfig = {
		enabled: draft.enabled,
		exposure: draft.exposure,
		...(description.length > 0 ? { description } : {}),
		...(timeout !== undefined ? { timeout } : {}),
		...(toolExposureResult.value !== undefined ? { toolExposure: toolExposureResult.value } : {}),
	};

	if (draft.transport === "http") {
		const url = draft.url.trim();
		if (url.length === 0) {
			return { ok: false, errorKey: "settings.mcpPage.errUrlRequired" };
		}
		const headers = parseKeyValueLines(draft.headersText);
		const clientId = draft.oauthClientId.trim();
		const scope = draft.oauthScope.trim();
		const mergedOAuth = {
			...existing?.config.oauth,
			...(clientId.length > 0 ? { clientId } : {}),
			...(scope.length > 0 ? { scope } : {}),
		};
		if (clientId.length === 0) {
			delete mergedOAuth.clientId;
		}
		if (scope.length === 0) {
			delete mergedOAuth.scope;
		}
		return {
			ok: true,
			name,
			config: {
				...common,
				type: "http",
				url,
				...(headers !== undefined ? { headers } : {}),
				...(Object.keys(mergedOAuth).length > 0 ? { oauth: mergedOAuth } : {}),
				...(existing?.config.auth !== undefined ? { auth: existing.config.auth } : {}),
			},
		};
	}

	const command = draft.command.trim();
	if (command.length === 0) {
		return { ok: false, errorKey: "settings.mcpPage.errCommandRequired" };
	}
	const args = parseArgsText(draft.argsText);
	const cwd = draft.cwd.trim();
	const env = parseKeyValueLines(draft.envText);
	return {
		ok: true,
		name,
		config: {
			...common,
			type: "stdio",
			command,
			...(args.length > 0 ? { args } : {}),
			...(cwd.length > 0 ? { cwd } : {}),
			...(env !== undefined ? { env } : {}),
		},
	};
}
