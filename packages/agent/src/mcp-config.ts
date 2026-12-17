/**
 * MCP 服务器配置读写（`<agentDir>/mcp.json` 与 `<cwd>/.pi/mcp.json`）及 ACP 透传解析。
 *
 * 复用 `@earendil-works/pi-mcp` 的条目校验与命名空间规则，保持与 pi SDK 完全一致：
 * - 全局定义落在 `<agentDir>/mcp.json`，项目定义或轻量化覆写落在 `<cwd>/.pi/mcp.json`；
 * - 写入时保留 `autoEnableCodemode` 等其余顶层键与既有服务器条目，用原子写落盘；
 * - 可将有效、未禁用的 stdio / HTTP 服务器转换并透传给 ACP 后端会话。
 */
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { McpServer as AcpMcpServer } from "@agentclientprotocol/sdk";
import { isMcpServerOverride, mcpNamespace, validateMcpServerConfig } from "@earendil-works/pi-mcp";
import {
	MCP_EXPOSURES,
	type McpConfigScope,
	type McpConfigState,
	type McpExposure,
	type McpOAuthConfig,
	type McpOverridePatch,
	type McpProjectTrustDecision,
	type McpServerConfig,
	type McpServerRecord,
} from "@facet/protocol";
import { writeFileAtomic } from "./atomic-write.ts";
import type { McpAuthFileStore } from "./mcp-auth-store.ts";

const MCP_FILENAME = "mcp.json";
const PROJECT_PI_DIR = ".pi";
const OVERRIDE_KEYS = ["enabled", "exposure", "toolExposure"] as const;
const ENV_REF_RE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stripBom(text: string): string {
	return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function normalizeExposure(value: unknown): McpExposure | undefined {
	if (value === "codemode-deferred") {
		return "codemode";
	}
	if (typeof value === "string" && (MCP_EXPOSURES as readonly string[]).includes(value)) {
		return value as McpExposure;
	}
	return undefined;
}

function validateFacetExtras(
	name: string,
	config: McpServerConfig & Record<string, unknown>,
): string | undefined {
	if (config.exposure !== undefined && normalizeExposure(config.exposure) === undefined) {
		return `server "${name}": invalid exposure "${String(config.exposure)}"`;
	}
	if (config.toolExposure !== undefined) {
		if (!isRecord(config.toolExposure)) {
			return `server "${name}": toolExposure must be an object`;
		}
		for (const [toolPattern, exp] of Object.entries(config.toolExposure)) {
			if (normalizeExposure(exp) === undefined) {
				return `server "${name}": invalid toolExposure for "${toolPattern}"`;
			}
		}
	}
	return undefined;
}

function sanitizeServerConfig(raw: McpServerConfig & Record<string, unknown>): McpServerConfig {
	const cleaned: McpServerConfig = {};
	if (raw.type !== undefined) cleaned.type = raw.type;
	if ("command" in raw && typeof raw.command === "string") cleaned.command = raw.command;
	if ("args" in raw && Array.isArray(raw.args)) cleaned.args = [...raw.args];
	if ("env" in raw && isRecord(raw.env)) cleaned.env = { ...(raw.env as Record<string, string>) };
	if ("cwd" in raw && typeof raw.cwd === "string") cleaned.cwd = raw.cwd;
	if ("url" in raw && typeof raw.url === "string") cleaned.url = raw.url;
	if ("headers" in raw && isRecord(raw.headers))
		cleaned.headers = { ...(raw.headers as Record<string, string>) };
	if ("oauth" in raw && isRecord(raw.oauth)) cleaned.oauth = { ...(raw.oauth as McpOAuthConfig) };
	if ("auth" in raw && isRecord(raw.auth) && typeof raw.auth.provider === "string") {
		cleaned.auth = { provider: raw.auth.provider };
	}
	if (typeof raw.enabled === "boolean") cleaned.enabled = raw.enabled;
	if (typeof raw.timeout === "number") cleaned.timeout = raw.timeout;
	if (typeof raw.description === "string") cleaned.description = raw.description;
	const exposure = normalizeExposure(raw.exposure);
	if (exposure !== undefined) cleaned.exposure = exposure;
	if (isRecord(raw.toolExposure)) {
		const mapped: Record<string, McpExposure> = {};
		for (const [pattern, exp] of Object.entries(raw.toolExposure)) {
			const norm = normalizeExposure(exp);
			if (norm !== undefined) mapped[pattern] = norm;
		}
		if (Object.keys(mapped).length > 0) {
			cleaned.toolExposure = mapped;
		}
	}
	return cleaned;
}

function readJsonDocument(filePath: string): { doc: Record<string, unknown>; error?: string } {
	if (!existsSync(filePath)) {
		return { doc: {} };
	}
	try {
		const parsed: unknown = JSON.parse(stripBom(readFileSync(filePath, "utf8")));
		if (!isRecord(parsed)) {
			return { doc: {}, error: `${filePath}: expected a JSON object` };
		}
		if (parsed.mcpServers !== undefined && !isRecord(parsed.mcpServers)) {
			return { doc: {}, error: `${filePath}: "mcpServers" must be an object` };
		}
		return { doc: parsed };
	} catch (error) {
		return {
			doc: {},
			error: `${filePath}: ${error instanceof Error ? error.message : String(error)}`,
		};
	}
}

async function writeJsonDocument(filePath: string, doc: Record<string, unknown>): Promise<void> {
	mkdirSync(dirname(filePath), { recursive: true });
	await writeFileAtomic(filePath, `${JSON.stringify(doc, null, 2)}\n`);
}

function extractOverridePatch(value: Record<string, unknown>): McpOverridePatch {
	const patch: McpOverridePatch = {};
	if (typeof value.enabled === "boolean") {
		patch.enabled = value.enabled;
	}
	const exposure = normalizeExposure(value.exposure);
	if (exposure !== undefined) {
		patch.exposure = exposure;
	}
	if (isRecord(value.toolExposure)) {
		const mapped: Record<string, McpExposure> = {};
		for (const [pattern, exp] of Object.entries(value.toolExposure)) {
			const norm = normalizeExposure(exp);
			if (norm !== undefined) {
				mapped[pattern] = norm;
			}
		}
		if (Object.keys(mapped).length > 0) {
			patch.toolExposure = mapped;
		}
	}
	return patch;
}

/** 根据服务器 `exposure` 与 `toolExposure` 通配规则解析单个工具的生效暴露策略。 */
export function resolveMcpToolExposure(config: McpServerConfig, toolName: string): McpExposure {
	const base = normalizeExposure(config.exposure) ?? "codemode";
	const overrides = config.toolExposure;
	if (overrides === undefined) {
		return base;
	}
	const exact = overrides[toolName];
	if (exact !== undefined) {
		return normalizeExposure(exact) ?? base;
	}
	for (const [pattern, exposure] of Object.entries(overrides)) {
		if (!pattern.includes("*")) {
			continue;
		}
		const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*");
		if (new RegExp(`^${escaped}$`).test(toolName)) {
			return normalizeExposure(exposure) ?? base;
		}
	}
	return base;
}

/** 解析 `~` 家目录简写。 */
export function expandHomePath(value: string): string {
	if (value === "~") {
		return homedir();
	}
	if (value.startsWith("~/") || (process.platform === "win32" && value.startsWith("~\\"))) {
		return join(homedir(), value.slice(2));
	}
	return value;
}

/** 按 pi 规则解析环境变量或 HTTP 头的值：支持整串 `!command` 与 `${ENV_VAR}` 展开。 */
export function resolveMcpConfigValue(
	raw: string,
	contextLabel: string,
	env: NodeJS.ProcessEnv = process.env,
): string {
	if (raw.startsWith("!")) {
		const command = raw.slice(1).trim();
		if (command.length === 0) {
			throw new Error(`${contextLabel}: empty command reference`);
		}
		return execSync(command, { encoding: "utf8", timeout: 10_000 }).trim();
	}
	return raw.replace(ENV_REF_RE, (_match, key: string) => env[key] ?? "");
}

/** 判断 HTTP 服务器是否走 OAuth 流程（未配置 `Authorization` 头且未使用提供方登录复用）。 */
export function usesMcpOAuth(config: McpServerConfig): boolean {
	if (config.url === undefined || config.url.length === 0 || config.auth !== undefined) {
		return false;
	}
	return !Object.keys(config.headers ?? {}).some((header) => header.toLowerCase() === "authorization");
}

export interface LoadFacetMcpOptions {
	agentDir: string;
	cwd?: string;
	projectTrusted: boolean;
	trustDecision: McpProjectTrustDecision;
	requiresTrust: boolean;
	authStore?: McpAuthFileStore;
}

/** 读取全局与（已信任时）项目级 MCP 配置并合并成前端与运行态共用的结构化视图。 */
export function loadFacetMcpConfig(options: LoadFacetMcpOptions): McpConfigState {
	const globalPath = join(options.agentDir, MCP_FILENAME);
	const projectPath = options.cwd !== undefined ? join(options.cwd, PROJECT_PI_DIR, MCP_FILENAME) : undefined;
	const hasProjectMcpFile = projectPath !== undefined && existsSync(projectPath);
	const errors: string[] = [];
	const records = new Map<string, McpServerRecord>();
	let autoEnableCodemode = true;

	const loadLayer = (filePath: string, scope: McpConfigScope): void => {
		const { doc, error } = readJsonDocument(filePath);
		if (error !== undefined) {
			errors.push(error);
			return;
		}
		if (typeof doc.autoEnableCodemode === "boolean") {
			autoEnableCodemode = doc.autoEnableCodemode;
		} else if (doc.autoEnableCodemode !== undefined) {
			errors.push(`${filePath}: autoEnableCodemode must be a boolean`);
		}
		const serversObj = isRecord(doc.mcpServers) ? doc.mcpServers : {};
		for (const [name, rawValue] of Object.entries(serversObj)) {
			if (scope === "project" && isRecord(rawValue) && isMcpServerOverride(rawValue)) {
				const base = records.get(name);
				const extraKeys = Object.keys(rawValue).filter(
					(key) => !(OVERRIDE_KEYS as readonly string[]).includes(key),
				);
				if (base === undefined) {
					errors.push(
						`${filePath}: server "${name}" needs "command" or "url", or a global server to override`,
					);
					continue;
				}
				if (extraKeys.length > 0) {
					errors.push(`${filePath}: server "${name}" override can only set ${OVERRIDE_KEYS.join(", ")}`);
					continue;
				}
				const override = extractOverridePatch(rawValue);
				const mergedRaw = { ...base.config, ...override };
				const checked = validateMcpServerConfig(name, mergedRaw);
				if (checked.kind === "invalid") {
					errors.push(`${filePath}: ${checked.error}`);
					continue;
				}
				const extraError = validateFacetExtras(name, checked.config);
				if (extraError !== undefined) {
					errors.push(`${filePath}: ${extraError}`);
					continue;
				}
				const merged = sanitizeServerConfig(checked.config);
				records.set(name, {
					...base,
					isOverride: true,
					override,
					overrideSource: filePath,
					config: merged,
					hasOAuthTokens:
						merged.url !== undefined && usesMcpOAuth(merged)
							? (options.authStore?.hasTokens(name, merged.url) ?? false)
							: false,
				});
				continue;
			}

			const checked = validateMcpServerConfig(name, rawValue);
			if (checked.kind === "invalid") {
				errors.push(`${filePath}: ${checked.error}`);
				continue;
			}
			const extraError = validateFacetExtras(name, checked.config);
			if (extraError !== undefined) {
				errors.push(`${filePath}: ${extraError}`);
				continue;
			}
			const clash = [...records.keys()].find(
				(other) => other !== name && mcpNamespace(other) === mcpNamespace(name),
			);
			if (clash !== undefined) {
				errors.push(`${filePath}: server "${name}" conflicts with "${clash}"`);
				continue;
			}
			const sanitized = sanitizeServerConfig(checked.config);
			if (scope === "project" && sanitized.url !== undefined && sanitized.auth !== undefined) {
				errors.push(`${filePath}: server "${name}": auth is only allowed in global mcp.json`);
				continue;
			}
			records.set(name, {
				name,
				scope,
				isOverride: false,
				config: sanitized,
				source: filePath,
				hasOAuthTokens:
					sanitized.url !== undefined && usesMcpOAuth(sanitized)
						? (options.authStore?.hasTokens(name, sanitized.url) ?? false)
						: false,
			});
		}
	};

	loadLayer(globalPath, "global");
	if (projectPath !== undefined && options.projectTrusted) {
		loadLayer(projectPath, "project");
	}

	return {
		globalPath,
		...(options.cwd === undefined ? {} : { cwd: options.cwd }),
		...(projectPath === undefined ? {} : { projectPath }),
		projectTrusted: options.projectTrusted,
		trustDecision: options.trustDecision,
		requiresTrust: options.requiresTrust,
		hasProjectMcpFile,
		autoEnableCodemode,
		servers: [...records.values()],
		errors,
	};
}

function targetConfigPath(agentDir: string, scope: McpConfigScope, cwd?: string): string {
	if (scope === "project") {
		if (cwd === undefined || cwd.trim().length === 0) {
			throw new Error("Project cwd is required for project MCP configuration");
		}
		return join(cwd, PROJECT_PI_DIR, MCP_FILENAME);
	}
	return join(agentDir, MCP_FILENAME);
}

function assertValidServerEntry(
	name: string,
	config: McpServerConfig,
	scope: McpConfigScope,
): McpServerConfig {
	const checked = validateMcpServerConfig(name, config);
	if (checked.kind === "invalid") {
		throw new Error(checked.error);
	}
	const extraError = validateFacetExtras(name, checked.config);
	if (extraError !== undefined) {
		throw new Error(extraError);
	}
	const sanitized = sanitizeServerConfig(checked.config);
	if (scope === "project" && sanitized.auth !== undefined) {
		throw new Error(`server "${name}": auth is only allowed in global mcp.json`);
	}
	return sanitized;
}

/** 新增、更新或重命名单个 MCP 服务器条目并落盘。 */
export async function saveMcpServerConfig(options: {
	agentDir: string;
	scope: McpConfigScope;
	cwd?: string;
	name: string;
	previousName?: string;
	config: McpServerConfig;
}): Promise<void> {
	const filePath = targetConfigPath(options.agentDir, options.scope, options.cwd);
	const sanitized = assertValidServerEntry(options.name, options.config, options.scope);
	const { doc, error } = readJsonDocument(filePath);
	if (error !== undefined) {
		throw new Error(error);
	}
	const existing = isRecord(doc.mcpServers) ? { ...doc.mcpServers } : {};
	const targetNs = mcpNamespace(options.name);
	for (const other of Object.keys(existing)) {
		if (other === options.name || other === options.previousName) {
			continue;
		}
		if (mcpNamespace(other) === targetNs) {
			throw new Error(`Server "${options.name}" conflicts with existing server "${other}"`);
		}
	}
	if (options.previousName !== undefined && options.previousName !== options.name) {
		delete existing[options.previousName];
	}
	existing[options.name] = sanitized;
	await writeJsonDocument(filePath, { ...doc, mcpServers: existing });
}

/** 在 `<cwd>/.pi/mcp.json` 为全局同名服务器写入或清除轻量化覆写（仅改 enabled/exposure/toolExposure）。 */
export async function setMcpProjectOverrideConfig(options: {
	agentDir: string;
	cwd: string;
	name: string;
	patch: McpOverridePatch | null;
}): Promise<void> {
	const filePath = targetConfigPath(options.agentDir, "project", options.cwd);
	const { doc, error } = readJsonDocument(filePath);
	if (error !== undefined) {
		throw new Error(error);
	}
	const existing = isRecord(doc.mcpServers) ? { ...doc.mcpServers } : {};
	const current = existing[options.name];
	if (options.patch === null) {
		if (isRecord(current) && !isMcpServerOverride(current)) {
			throw new Error(`"${options.name}" is defined directly in project mcp.json; remove it instead`);
		}
		delete existing[options.name];
	} else {
		const cleaned = extractOverridePatch(options.patch as Record<string, unknown>);
		if (isRecord(current) && !isMcpServerOverride(current)) {
			// 已是项目级完整定义时原地合并覆写字段，不丢掉它的 command/url
			existing[options.name] = { ...current, ...cleaned };
		} else if (Object.keys(cleaned).length === 0) {
			delete existing[options.name];
		} else {
			existing[options.name] = cleaned;
		}
	}
	await writeJsonDocument(filePath, { ...doc, mcpServers: existing });
}

/** 从指定作用域的 `mcp.json` 移除服务器条目。 */
export async function removeMcpServerConfig(options: {
	agentDir: string;
	scope: McpConfigScope;
	cwd?: string;
	name: string;
}): Promise<boolean> {
	const filePath = targetConfigPath(options.agentDir, options.scope, options.cwd);
	if (!existsSync(filePath)) {
		return false;
	}
	const { doc, error } = readJsonDocument(filePath);
	if (error !== undefined) {
		throw new Error(error);
	}
	const existing = isRecord(doc.mcpServers) ? { ...doc.mcpServers } : {};
	if (!(options.name in existing)) {
		return false;
	}
	delete existing[options.name];
	await writeJsonDocument(filePath, { ...doc, mcpServers: existing });
	return true;
}

/** 从 JSON 文本批量导入服务器配置（兼容 `{ mcpServers }`、`{ servers }` 与裸映射）。 */
export async function importMcpServersFromJson(options: {
	agentDir: string;
	scope: McpConfigScope;
	cwd?: string;
	jsonText: string;
	overwrite?: boolean;
}): Promise<{ imported: string[]; skipped: string[] }> {
	let parsed: unknown;
	try {
		parsed = JSON.parse(stripBom(options.jsonText));
	} catch (error) {
		throw new Error(`Invalid JSON: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (!isRecord(parsed)) {
		throw new Error("Expected a JSON object");
	}
	const sourceMap = isRecord(parsed.mcpServers)
		? parsed.mcpServers
		: isRecord(parsed.servers)
			? parsed.servers
			: parsed;
	const entries = Object.entries(sourceMap);
	if (entries.length === 0) {
		throw new Error("No MCP servers found in JSON");
	}

	const filePath = targetConfigPath(options.agentDir, options.scope, options.cwd);
	const { doc, error } = readJsonDocument(filePath);
	if (error !== undefined) {
		throw new Error(error);
	}
	const targetMap = isRecord(doc.mcpServers) ? { ...doc.mcpServers } : {};
	const imported: string[] = [];
	const skipped: string[] = [];

	for (const [name, rawConfig] of entries) {
		if (!options.overwrite && name in targetMap) {
			skipped.push(name);
			continue;
		}
		if (!isRecord(rawConfig)) {
			throw new Error(`server "${name}": expected a configuration object`);
		}
		const normalized = assertValidServerEntry(name, rawConfig as McpServerConfig, options.scope);
		const targetNs = mcpNamespace(name);
		const clash = Object.keys(targetMap).find((other) => other !== name && mcpNamespace(other) === targetNs);
		if (clash !== undefined) {
			throw new Error(`server "${name}" conflicts with "${clash}"`);
		}
		targetMap[name] = normalized;
		imported.push(name);
	}

	if (imported.length > 0) {
		await writeJsonDocument(filePath, { ...doc, mcpServers: targetMap });
	}
	return { imported, skipped };
}

/**
 * 将已配置且未禁用的 MCP 服务器转成 ACP 协议 `session/new` / `session/load` 所需的 `McpServer[]`。
 *
 * `stdio` 传输所有 ACP 后端按规范必须支持；`http` 仅在后端 `mcpCapabilities.http` 为真时透传。
 */
export function resolveAcpMcpServers(options: {
	agentDir: string;
	cwd: string;
	projectTrusted: boolean;
	supportsHttp: boolean;
	authStore?: McpAuthFileStore;
}): AcpMcpServer[] {
	const state = loadFacetMcpConfig({
		agentDir: options.agentDir,
		cwd: options.cwd,
		projectTrusted: options.projectTrusted,
		trustDecision: options.projectTrusted ? "trusted" : "unset",
		requiresTrust: false,
		authStore: options.authStore,
	});
	const result: AcpMcpServer[] = [];
	for (const record of state.servers) {
		const { config, name } = record;
		if (config.enabled === false || config.exposure === "hidden") {
			continue;
		}
		if (config.command !== undefined && config.command.length > 0) {
			const env: Array<{ name: string; value: string }> = [];
			for (const [k, v] of Object.entries(config.env ?? {})) {
				try {
					env.push({ name: k, value: resolveMcpConfigValue(v, `MCP "${name}" env "${k}"`) });
				} catch {
					// 单个 env 解析失败不阻断其它变量与会话启动
				}
			}
			result.push({
				name,
				command: expandHomePath(config.command),
				args: (config.args ?? []).map(expandHomePath),
				env,
			});
			continue;
		}
		if (config.url !== undefined && config.url.length > 0 && options.supportsHttp) {
			const headers: Array<{ name: string; value: string }> = [];
			for (const [k, v] of Object.entries(config.headers ?? {})) {
				try {
					headers.push({ name: k, value: resolveMcpConfigValue(v, `MCP "${name}" header "${k}"`) });
				} catch {
					// 跳过解析失败的头
				}
			}
			// 若配置本身没写 Authorization 且此前已通过 OAuth 授权，读取最近存储的 accessToken 一并透传
			const hasExplicitAuth = headers.some((h) => h.name.toLowerCase() === "authorization");
			if (!hasExplicitAuth && options.authStore !== undefined && usesMcpOAuth(config)) {
				const token = readStoredBearerToken(options.authStore.filePath, name, config.url);
				if (token !== undefined) {
					headers.push({ name: "Authorization", value: `Bearer ${token}` });
				}
			}
			result.push({
				type: "http",
				name,
				url: config.url,
				headers,
			});
		}
	}
	return result;
}

function readStoredBearerToken(filePath: string, name: string, serverUrl: string): string | undefined {
	if (!existsSync(filePath)) {
		return undefined;
	}
	try {
		const raw = JSON.parse(readFileSync(filePath, "utf8")) as Record<
			string,
			{ tokens?: { access_token?: string } }
		>;
		let normalized = serverUrl;
		try {
			normalized = String(new URL(serverUrl));
		} catch {
			// 原样匹配
		}
		const entry = raw[`${mcpNamespace(name)}|${normalized}`] ?? raw[normalized];
		return entry?.tokens?.access_token;
	} catch {
		return undefined;
	}
}

export function resolveStdioCwd(cwd: string, serverCwd: string | undefined): string {
	return resolve(cwd, expandHomePath(serverCwd ?? "."));
}
