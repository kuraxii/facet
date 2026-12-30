/**
 * 内置 MCP 服务器的注册、偏好持久化与视图拼装。
 *
 * 将用户对内置服务器的可调项（`enabled` 与 `exposure`）独立保存在 `<agentDir>/builtin-mcp.json`，
 * 避免往 `mcp.json` 写入临时回环端口或随机鉴权 Token，同时保证设置页、Pi 会话与 ACP 透传读到同一份生效配置。
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { McpServer as AcpMcpServer } from "@agentclientprotocol/sdk";
import type { InlineExtension } from "@earendil-works/pi-coding-agent";
import { MCP_EXPOSURES, type McpExposure, type McpServerConfig, type McpServerRecord } from "@facet/protocol";
import { writeFileAtomic } from "./atomic-write.ts";

const BUILTIN_MCP_PREFS_FILE = "builtin-mcp.json";
const DEFAULT_BUILTIN_EXPOSURE: McpExposure = "direct";

/** 宿主进程向 `PiAgentFactory` 注入的内置 MCP 服务端点描述。 */
export interface BuiltinMcpServerRegistration {
	/** 固定服务器名（如 `"facet"`） */
	readonly name: string;
	/** 一句话简介 */
	readonly description: string;
	/** 交互会话使用的完整端点 URL */
	readonly url: string;
	/** 自动化无人值守会话使用的只读端点 URL */
	readonly readonlyUrl: string;
	/** 连接鉴权请求头 */
	readonly headers: Readonly<Record<string, string>>;
	/** 未配置偏好时的默认暴露策略，默认 `"direct"` */
	readonly defaultExposure?: McpExposure;
}

/** 持久化在 `<agentDir>/builtin-mcp.json` 里的用户可调偏好。 */
export interface BuiltinMcpPreferences {
	/** 是否启用；缺省视为 true */
	enabled?: boolean;
	/** 暴露策略；缺省取注册时的 `defaultExposure` */
	exposure?: McpExposure;
}

function isExposure(value: unknown): value is McpExposure {
	return typeof value === "string" && (MCP_EXPOSURES as readonly string[]).includes(value);
}

/** 读取内置服务器偏好文件；文件不存在或损坏时退回空偏好。 */
export function readBuiltinMcpPrefs(agentDir: string, name: string): BuiltinMcpPreferences {
	const file = join(agentDir, BUILTIN_MCP_PREFS_FILE);
	if (!existsSync(file)) {
		return {};
	}
	try {
		const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
		if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
			return {};
		}
		const entry = (raw as Record<string, unknown>)[name];
		if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
			return {};
		}
		const obj = entry as Record<string, unknown>;
		return {
			...(typeof obj.enabled === "boolean" ? { enabled: obj.enabled } : {}),
			...(isExposure(obj.exposure) ? { exposure: obj.exposure } : {}),
		};
	} catch {
		return {};
	}
}

/** 保存内置服务器偏好（仅持久化 `enabled` 与 `exposure`）。 */
export async function writeBuiltinMcpPrefs(
	agentDir: string,
	name: string,
	patch: BuiltinMcpPreferences,
): Promise<BuiltinMcpPreferences> {
	const file = join(agentDir, BUILTIN_MCP_PREFS_FILE);
	let doc: Record<string, BuiltinMcpPreferences> = {};
	if (existsSync(file)) {
		try {
			const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
			if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
				doc = parsed as Record<string, BuiltinMcpPreferences>;
			}
		} catch {
			doc = {};
		}
	}
	const prev = doc[name] ?? {};
	const next: BuiltinMcpPreferences = {
		...(patch.enabled !== undefined
			? { enabled: patch.enabled }
			: prev.enabled !== undefined
				? { enabled: prev.enabled }
				: {}),
		...(patch.exposure !== undefined
			? { exposure: patch.exposure }
			: prev.exposure !== undefined
				? { exposure: prev.exposure }
				: {}),
	};
	doc[name] = next;
	mkdirSync(dirname(file), { recursive: true });
	await writeFileAtomic(file, `${JSON.stringify(doc, null, 2)}\n`);
	return next;
}

/** 解析内置服务器的生效开关与暴露策略。 */
export function resolveBuiltinMcpSettings(
	agentDir: string,
	reg: BuiltinMcpServerRegistration,
): { enabled: boolean; exposure: McpExposure } {
	const prefs = readBuiltinMcpPrefs(agentDir, reg.name);
	return {
		enabled: prefs.enabled !== false,
		exposure: prefs.exposure ?? reg.defaultExposure ?? DEFAULT_BUILTIN_EXPOSURE,
	};
}

/** 构造展示给设置页与查询接口的脱敏 `McpServerRecord`（不暴露鉴权 Token）。 */
export function toPublicBuiltinMcpRecord(
	agentDir: string,
	reg: BuiltinMcpServerRegistration,
): McpServerRecord {
	const { enabled, exposure } = resolveBuiltinMcpSettings(agentDir, reg);
	const config: McpServerConfig = {
		type: "http",
		url: reg.url,
		enabled,
		exposure,
		description: reg.description,
	};
	return {
		name: reg.name,
		scope: "global",
		isOverride: false,
		config,
		source: "builtin",
		hasOAuthTokens: false,
		builtin: true,
	};
}

/** 构造供探测（`probeMcpServer`）使用的完整 `McpServerRecord`（携带运行时鉴权头）。 */
export function toProbeBuiltinMcpRecord(
	agentDir: string,
	reg: BuiltinMcpServerRegistration,
): McpServerRecord {
	const publicRecord = toPublicBuiltinMcpRecord(agentDir, reg);
	return {
		...publicRecord,
		config: {
			...publicRecord.config,
			headers: { ...reg.headers },
		},
	};
}

/** 构造注入到 Pi 会话的内联扩展；每次加载或重载时动态读取全部托管 MCP 服务器的最新启用状态与暴露策略。 */
export function createBuiltinMcpInlineExtension(
	agentDir: string,
	regOrProvider: BuiltinMcpServerRegistration | (() => readonly BuiltinMcpServerRegistration[]),
	automation: boolean,
): Extract<InlineExtension, { factory: unknown }> {
	const getRegistrations = typeof regOrProvider === "function" ? regOrProvider : () => [regOrProvider];
	return {
		name: "builtin-mcp",
		builtin: true,
		factory: (pi) => {
			for (const reg of getRegistrations()) {
				const { enabled, exposure } = resolveBuiltinMcpSettings(agentDir, reg);
				if (!enabled) {
					continue;
				}
				pi.registerMcpServer(reg.name, {
					url: automation ? reg.readonlyUrl : reg.url,
					headers: { ...reg.headers },
					exposure,
					description: reg.description,
				});
			}
		},
	};
}

/** 构造透传给 ACP 后端的内置 HTTP MCP 条目；未启用或后端不支持 HTTP 时返回 undefined。 */
export function toAcpBuiltinMcpServer(
	agentDir: string,
	reg: BuiltinMcpServerRegistration,
	options: { supportsHttp: boolean; automation?: boolean },
): AcpMcpServer | undefined {
	if (!options.supportsHttp) {
		return undefined;
	}
	const { enabled } = resolveBuiltinMcpSettings(agentDir, reg);
	if (!enabled) {
		return undefined;
	}
	return {
		type: "http",
		name: reg.name,
		url: options.automation === true ? reg.readonlyUrl : reg.url,
		headers: Object.entries(reg.headers).map(([name, value]) => ({ name, value })),
	};
}
