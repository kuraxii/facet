/**
 * 会话级 MCP 服务器状态观测。
 *
 * 内置 MCP 扩展不对外暴露各服务器的连接状态，这里给它替换 `createTransport`，在传输层
 * 旁听 JSON-RPC 消息与底层错误：`initialize` 成功表示已连接，`tools/list` 结果给出工具
 * 数量，鉴权失败与其余连接错误分别归入对应状态。
 */
import { execSync } from "node:child_process";
import {
	createMcpExtension,
	type ExtensionAPI,
	type ExtensionFactory,
	type McpTransportFactory,
} from "@earendil-works/pi-coding-agent";
import {
	type JsonRpcMessage,
	McpAuthRequiredError,
	type McpHttpServerConfig,
	type McpStdioServerConfig,
	type McpTransport,
	type McpTransportSendOptions,
	StdioTransport,
	StreamableHttpTransport,
} from "@earendil-works/pi-mcp";
import { McpOAuthAuthorizationRequiredError } from "@earendil-works/pi-mcp/oauth";
import type { McpExposure, McpSessionServerState, McpSessionServerStatus } from "@facet/protocol";
import { expandHomePath, resolveStdioCwd } from "./mcp-config.ts";

type McpEntry = Parameters<McpTransportFactory>[0];
type McpAuthProvider = Parameters<McpTransportFactory>[2];

/** 配置值里的 `!command` 结果缓存，与 pi 的解析行为一致，避免每次重连都重跑命令。 */
const commandCache = new Map<string, string>();

/** 按 pi 的规则解析配置值：支持整串 `!command` 与 `${ENV_VAR}`，未解析时抛出明确错误。 */
function resolveRequiredConfigValue(raw: string, label: string): string {
	if (raw.startsWith("!")) {
		const command = raw.slice(1).trim();
		const cached = commandCache.get(command);
		if (cached !== undefined) {
			return cached;
		}
		try {
			const output = execSync(command, { encoding: "utf8", timeout: 10_000 }).trim();
			commandCache.set(command, output);
			return output;
		} catch {
			throw new Error(`Failed to resolve ${label} from shell command: ${raw.slice(1)}`);
		}
	}
	return raw.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_match, key: string) => {
		const value = process.env[key];
		if (value === undefined) {
			throw new Error(`Failed to resolve ${label} from environment variable: ${key}`);
		}
		return value;
	});
}

function resolveHeaders(
	headers: Record<string, string> | undefined,
	label: string,
): Record<string, string> | undefined {
	if (headers === undefined) {
		return undefined;
	}
	const resolved: Record<string, string> = {};
	for (const [key, value] of Object.entries(headers)) {
		resolved[key] = resolveRequiredConfigValue(value, `${label} header "${key}"`);
	}
	return Object.keys(resolved).length > 0 ? resolved : undefined;
}

/** 按 pi 默认规则建一条真实传输：HTTP 带 OAuth 提供方，stdio 带解析后的环境变量。 */
function createDefaultTransport(entry: McpEntry, cwd: string, authProvider: McpAuthProvider): McpTransport {
	const { config, name } = entry;
	if ("url" in config) {
		const httpConfig = config as McpHttpServerConfig;
		return new StreamableHttpTransport({
			url: httpConfig.url,
			headers: resolveHeaders(httpConfig.headers, `MCP server "${name}"`),
			...(authProvider === undefined ? {} : { authProvider }),
		});
	}
	const stdioConfig = config as McpStdioServerConfig;
	const env: Record<string, string> = {};
	for (const [key, value] of Object.entries(stdioConfig.env ?? {})) {
		env[key] = resolveRequiredConfigValue(value, `MCP server "${name}" env "${key}"`);
	}
	return new StdioTransport({
		command: expandHomePath(stdioConfig.command),
		args: stdioConfig.args?.map(expandHomePath),
		cwd: resolveStdioCwd(cwd, stdioConfig.cwd),
		env,
		stderr: "pipe",
	});
}

/** 传输层旁听得到的服务器状态变化。 */
export type McpTransportObservation =
	| { kind: "connected"; hasResources: boolean }
	| { kind: "tools"; count: number }
	| { kind: "needs_auth" }
	| { kind: "failed"; error: string }
	| { kind: "disconnected" };

function isAuthError(error: unknown): boolean {
	return error instanceof McpOAuthAuthorizationRequiredError || error instanceof McpAuthRequiredError;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function isRequestWithId(message: JsonRpcMessage): message is JsonRpcMessage & {
	id: string | number;
	method: string;
} {
	return (
		typeof message === "object" &&
		message !== null &&
		"method" in message &&
		typeof message.method === "string" &&
		"id" in message &&
		(message.id as unknown) !== undefined
	);
}

function isResponse(message: JsonRpcMessage): message is JsonRpcMessage & {
	id: string | number;
	result?: unknown;
	error?: { message?: string; code?: number };
} {
	return (
		typeof message === "object" &&
		message !== null &&
		!("method" in message) &&
		"id" in message &&
		(message.id as unknown) !== undefined
	);
}

/**
 * 在真实传输外包一层旁听：不改变消息与错误流向，只把连接阶段、鉴权与工具数量
 * 转成状态观察交给调用方。
 */
export function observeMcpTransport(
	inner: McpTransport,
	onObservation: (observation: McpTransportObservation) => void,
): McpTransport {
	const pendingMethods = new Map<string | number, string>();
	let initialized = false;
	let closed = false;
	let closingByClient = false;
	let authFailed = false;
	let failed = false;
	let lastErrorMessage: string | undefined;

	const recordFailure = (error: unknown): void => {
		if (authFailed) {
			return;
		}
		if (isAuthError(error)) {
			authFailed = true;
			onObservation({ kind: "needs_auth" });
			return;
		}
		lastErrorMessage = errorMessage(error);
		if (!initialized) {
			failed = true;
			onObservation({ kind: "failed", error: lastErrorMessage });
		}
	};

	const handleMessage = (message: JsonRpcMessage): void => {
		if (isRequestWithId(message)) {
			return;
		}
		if (!isResponse(message)) {
			return;
		}
		const method = pendingMethods.get(message.id);
		pendingMethods.delete(message.id);
		if (method === "initialize") {
			if (message.error !== undefined) {
				lastErrorMessage = message.error.message ?? "initialize failed";
				if (!authFailed) {
					failed = true;
					onObservation({ kind: "failed", error: lastErrorMessage });
				}
				return;
			}
			const result = message.result as { capabilities?: { resources?: unknown } } | undefined;
			initialized = true;
			onObservation({ kind: "connected", hasResources: result?.capabilities?.resources !== undefined });
			return;
		}
		if (method === "tools/list" && message.error === undefined) {
			const tools = (message.result as { tools?: unknown } | undefined)?.tools;
			if (Array.isArray(tools)) {
				onObservation({ kind: "tools", count: tools.length });
			}
		}
	};

	const handleClose = (): void => {
		if (closed) {
			return;
		}
		closed = true;
		// 客户端主动 close（例如会话重载或释放）属于预期关闭，不得误报为意外掉线
		if (closingByClient || authFailed) {
			return;
		}
		if (initialized) {
			onObservation({ kind: "disconnected" });
			return;
		}
		if (!failed) {
			onObservation({ kind: "failed", error: lastErrorMessage ?? "connection closed" });
		}
	};

	// 旁听独立订阅底层事件，不依赖调用方何时注册自己的监听
	inner.onMessage(handleMessage);
	inner.onError((error) => {
		if (lastErrorMessage === undefined) {
			lastErrorMessage = errorMessage(error);
		}
	});
	inner.onClose(handleClose);

	return {
		start: () => inner.start(),
		async send(message: JsonRpcMessage, options?: McpTransportSendOptions): Promise<void> {
			if (isRequestWithId(message)) {
				pendingMethods.set(message.id, message.method);
			}
			try {
				await inner.send(message, options);
			} catch (error) {
				recordFailure(error);
				throw error;
			}
		},
		close: () => {
			closingByClient = true;
			return inner.close();
		},
		onMessage: (listener) => inner.onMessage(listener),
		onError: (listener) => inner.onError(listener),
		onClose: (listener) => inner.onClose(listener),
		...(inner.setProtocolVersion === undefined
			? {}
			: {
					setProtocolVersion: (version: string) => {
						inner.setProtocolVersion?.(version);
					},
				}),
	};
}

/** 去掉内置 MCP 扩展注册的 `/mcp` 命令：TUI 管理器在图形界面里不可用，服务器管理由设置页承担。 */
function stripMcpCommand(pi: ExtensionAPI): ExtensionAPI {
	return new Proxy(pi, {
		get(target, property, receiver) {
			if (property === "registerCommand") {
				return (name: string, options: Parameters<ExtensionAPI["registerCommand"]>[1]): void => {
					if (name === "mcp") {
						return;
					}
					target.registerCommand(name, options);
				};
			}
			const value = Reflect.get(target, property, receiver);
			return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
		},
	});
}

/** 会话启动时用来预先列出服务器（含禁用项）的配置摘要。 */
export interface McpSessionMonitorSeed {
	/** 服务器名称 */
	readonly name: string;
	/** 生效的工具暴露策略 */
	readonly exposure?: McpExposure;
	/** 是否启用 */
	readonly enabled: boolean;
}

interface MonitorEntry {
	name: string;
	state: McpSessionServerState;
	toolCount: number;
	hasResources: boolean;
	error?: string;
	exposure?: McpExposure;
	/** 每次新建传输换一个代次，旧传输的迟到状态不会覆盖新连接 */
	generation: symbol;
}

function sameEntry(a: MonitorEntry, b: MonitorEntry): boolean {
	return (
		a.name === b.name &&
		a.state === b.state &&
		a.toolCount === b.toolCount &&
		a.hasResources === b.hasResources &&
		a.error === b.error &&
		a.exposure === b.exposure
	);
}

/** 单个会话的 MCP 服务器状态表，同时提供替换了传输工厂的内置 MCP 扩展。 */
export class McpSessionMonitor {
	/** 可直接放进 `extensionFactories` 的 MCP 扩展工厂 */
	readonly extension: ExtensionFactory;
	private readonly entries = new Map<string, MonitorEntry>();
	private readonly listeners = new Set<() => void>();
	/** 上一次从配置里读到的服务器名，重载时用来移除配置里已删掉的条目 */
	private seeded = new Set<string>();

	constructor(
		seed: readonly McpSessionMonitorSeed[] = [],
		loadSeed?: () => readonly McpSessionMonitorSeed[],
	) {
		this.applySeed(seed);
		const base = createMcpExtension({
			createTransport: (entry, cwd, authProvider) => this.createTransport(entry, cwd, authProvider),
		});
		this.extension = (pi) => {
			base(stripMcpCommand(pi));
			if (loadSeed !== undefined) {
				// 会话重载会重新读取 mcp.json，配置里新增或删除的服务器在这里同步
				pi.on("session_start", () => {
					this.reconcileSeed(loadSeed());
				});
			}
		};
	}

	/** 用最新配置更新配置来源的条目，移除已从配置删掉的条目。 */
	reconcileSeed(seed: readonly McpSessionMonitorSeed[]): void {
		const names = new Set(seed.map((item) => item.name));
		let changed = false;
		for (const oldName of this.seeded) {
			if (!names.has(oldName)) {
				this.entries.delete(oldName);
				changed = true;
			}
		}
		for (const item of seed) {
			const current = this.entries.get(item.name);
			if (current === undefined) {
				this.entries.set(item.name, {
					name: item.name,
					state: item.enabled ? "connecting" : "disabled",
					toolCount: 0,
					hasResources: false,
					...(item.exposure === undefined ? {} : { exposure: item.exposure }),
					generation: Symbol(item.name),
				});
				changed = true;
				continue;
			}
			const next: MonitorEntry = {
				...current,
				...(item.exposure === undefined ? {} : { exposure: item.exposure }),
				...(item.enabled
					? current.state === "disabled"
						? { state: "connecting" as const }
						: {}
					: { state: "disabled" as const, toolCount: 0, hasResources: false, error: undefined }),
			};
			if (!sameEntry(current, next)) {
				this.entries.set(item.name, next);
				changed = true;
			}
		}
		this.seeded = names;
		if (changed) {
			this.notify();
		}
	}

	private applySeed(seed: readonly McpSessionMonitorSeed[]): void {
		for (const item of seed) {
			this.entries.set(item.name, {
				name: item.name,
				state: item.enabled ? "connecting" : "disabled",
				toolCount: 0,
				hasResources: false,
				...(item.exposure === undefined ? {} : { exposure: item.exposure }),
				generation: Symbol(item.name),
			});
		}
		this.seeded = new Set(seed.map((item) => item.name));
	}

	/** 当前各服务器的运行期状态，按首次出现顺序排列。 */
	snapshot(): McpSessionServerStatus[] {
		return [...this.entries.values()].map((entry) => {
			const { generation: _generation, ...status } = entry;
			return status;
		});
	}

	/** 订阅状态变化；返回取消订阅函数。 */
	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	private createTransport(entry: McpEntry, cwd: string, authProvider: McpAuthProvider): McpTransport {
		const name = entry.name;
		const exposure = entry.config.exposure as McpExposure | undefined;
		const generation = Symbol(name);
		this.entries.set(name, {
			name,
			state: "connecting",
			toolCount: 0,
			hasResources: false,
			...(exposure === undefined ? {} : { exposure }),
			generation,
		});
		this.notify();
		let transport: McpTransport;
		try {
			transport = createDefaultTransport(entry, cwd, authProvider);
		} catch (error) {
			this.applyObservation(generation, name, { kind: "failed", error: errorMessage(error) });
			throw error;
		}
		return observeMcpTransport(transport, (observation) =>
			this.applyObservation(generation, name, observation),
		);
	}

	private applyObservation(generation: symbol, name: string, observation: McpTransportObservation): void {
		const current = this.entries.get(name);
		if (current !== undefined && current.generation !== generation) {
			return;
		}
		const base: MonitorEntry = current ?? {
			name,
			state: "connecting",
			toolCount: 0,
			hasResources: false,
			generation,
		};
		let next: MonitorEntry;
		switch (observation.kind) {
			case "connected":
				next = { ...base, state: "connected", hasResources: observation.hasResources, error: undefined };
				break;
			case "tools":
				next = { ...base, toolCount: observation.count };
				break;
			case "needs_auth":
				next = { ...base, state: "needs_auth", error: undefined };
				break;
			case "failed":
				next = { ...base, state: "failed", error: observation.error };
				break;
			case "disconnected":
				next = { ...base, state: "disconnected" };
				break;
		}
		if (current !== undefined && sameEntry(current, next)) {
			return;
		}
		this.entries.set(name, next);
		this.notify();
	}

	private notify(): void {
		for (const listener of this.listeners) {
			listener();
		}
	}
}
