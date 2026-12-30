/**
 * 外部 ACP Agent 注册表与可用性探测。
 *
 * 配置文件采用标准 JSON 存放在宿主数据目录（`<agentDir>/acp-agents.json`），既供
 * Facet 主机拉起会话使用，也供未来的独立跨 Agent 调度插件直接读取而无需引用 @facet/*。
 */
import { accessSync, constants, existsSync, readFileSync, statSync } from "node:fs";
import { join, posix, resolve, win32 } from "node:path";
import { type AcpAgentProfile, type AgentAvailability, isValidAgentIcon, PI_AGENT_ID } from "@facet/protocol";
import { writeFileAtomic } from "../atomic-write.ts";
import type { AcpAgentAdapter } from "./acp-events.ts";

/** 注册表文件格式版本。 */
const REGISTRY_SCHEMA_VERSION = 1;

/** 配置文件名，与 pi 的 models.json 同级放在 agentDir 下。 */
export const ACP_REGISTRY_FILENAME = "acp-agents.json";

/** 环境变量覆盖注册表路径（便于独立插件或测试定位）。 */
export const ACP_REGISTRY_ENV = "FACET_ACP_AGENTS_PATH";

/** 内置 ACP 预设清单（核心不内置任何具体厂商，全部由宿主插件动态注册）。 */
export const BUILTIN_ACP_PROFILES: readonly AcpAgentProfile[] = [];

/** 探测命令存在性所需的最小环境接口，便于单元测试注入。 */
export interface CommandProbeEnv {
	readonly pathEnv?: string;
	readonly pathExt?: string;
	readonly platform?: NodeJS.Platform;
	readonly isExecutable?: (candidate: string) => boolean;
}

/** PATH 未命中时的可执行文件回退探测函数。 */
export type CommandPathFallback = (
	command: string,
	isExecutable: (candidate: string) => boolean,
) => string | undefined;

/** 自定义探测回调：用于 `probeAgent` 时尝试握手或检错。 */
export type AgentHandshakeProbe = (
	profile: AcpAgentProfile,
	binaryPath: string,
) => Promise<{ ok: boolean; issue?: string }>;

interface StoredRegistry {
	version: number;
	profiles: AcpAgentProfile[];
}

function readEnvPath(env: CommandProbeEnv): string {
	if (env.pathEnv !== undefined) {
		return env.pathEnv;
	}
	const entry = Object.entries(process.env).findLast(([key]) => key.toUpperCase() === "PATH");
	return entry?.[1] ?? "";
}

function defaultIsExecutable(candidate: string): boolean {
	if (!existsSync(candidate)) {
		return false;
	}
	try {
		if (!statSync(candidate).isFile()) {
			return false;
		}
		accessSync(candidate, constants.X_OK);
		return true;
	} catch {
		return false;
	}
}

/** 在 PATH 或指定绝对/相对路径中解析可执行文件位置；未命中时允许调用适配器回退查找。 */
export function resolveCommandPath(
	command: string,
	env: CommandProbeEnv = {},
	fallback?: CommandPathFallback,
): string | undefined {
	const trimmed = command.trim();
	if (trimmed.length === 0) {
		return undefined;
	}
	const check = env.isExecutable ?? defaultIsExecutable;
	const platform = env.platform ?? process.platform;
	const pathOps = platform === "win32" ? win32 : posix;
	if (pathOps.isAbsolute(trimmed) || trimmed.includes("/") || trimmed.includes("\\")) {
		const resolved = pathOps.resolve(trimmed);
		return check(resolved) ? resolved : undefined;
	}
	const pathValue = readEnvPath(env);
	const dirs = pathValue.split(pathOps.delimiter).filter((item) => item.length > 0);
	const extensions =
		platform === "win32"
			? ["", ...(env.pathExt ?? process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";").filter(Boolean)]
			: [""];
	for (const dir of dirs) {
		for (const ext of extensions) {
			const candidate = pathOps.join(dir, `${trimmed}${ext}`);
			if (check(candidate)) {
				return candidate;
			}
		}
	}
	if (env.pathEnv === undefined && env.isExecutable === undefined && fallback !== undefined) {
		return fallback(trimmed, check);
	}
	return undefined;
}

/** 校验并规范化单条 ACP 后端配置。 */
export function normalizeAcpProfile(
	raw: unknown,
	builtInIds: ReadonlySet<string>,
): AcpAgentProfile | undefined {
	if (typeof raw !== "object" || raw === null) {
		return undefined;
	}
	const record = raw as Record<string, unknown>;
	const id = typeof record.id === "string" ? record.id.trim() : "";
	const name = typeof record.name === "string" ? record.name.trim() : "";
	const command = typeof record.command === "string" ? record.command.trim() : "";
	if (id.length === 0 || id === PI_AGENT_ID || name.length === 0 || command.length === 0) {
		return undefined;
	}
	const icon =
		typeof record.icon === "string" && isValidAgentIcon(record.icon) ? record.icon.trim() : undefined;
	const args = Array.isArray(record.args)
		? record.args.filter((item): item is string => typeof item === "string")
		: [];
	let env: Record<string, string> | undefined;
	if (typeof record.env === "object" && record.env !== null && !Array.isArray(record.env)) {
		const entries: Array<[string, string]> = [];
		for (const [key, value] of Object.entries(record.env)) {
			if (key.trim().length > 0 && typeof value === "string") {
				entries.push([key.trim(), value]);
			}
		}
		if (entries.length > 0) {
			env = Object.fromEntries(entries);
		}
	}
	const loginHint =
		typeof record.loginHint === "string" && record.loginHint.trim().length > 0
			? record.loginHint.trim()
			: undefined;
	return {
		id,
		name,
		...(icon === undefined ? {} : { icon }),
		command,
		args,
		...(env === undefined ? {} : { env }),
		enabled: typeof record.enabled === "boolean" ? record.enabled : true,
		...(builtInIds.has(id) || record.builtIn === true ? { builtIn: true } : {}),
		...(loginHint === undefined ? {} : { loginHint }),
	};
}

/** 合并基础/插件预设与磁盘存储配置：同 id 用户覆盖优先，并继承缺失的 icon 与 loginHint。 */
export function mergeAcpProfiles(
	stored: readonly AcpAgentProfile[],
	builtIns: readonly AcpAgentProfile[] = BUILTIN_ACP_PROFILES,
): AcpAgentProfile[] {
	const byId = new Map<string, AcpAgentProfile>();
	for (const item of builtIns) {
		byId.set(item.id, {
			...item,
			args: [...item.args],
			...(item.builtIn === true ? { builtIn: true } : {}),
		});
	}
	for (const item of stored) {
		const existing = byId.get(item.id);
		if (existing !== undefined) {
			const icon = item.icon ?? existing.icon;
			const builtIn = existing.builtIn === true || item.builtIn === true;
			byId.set(item.id, {
				...item,
				args: [...item.args],
				...(icon === undefined ? {} : { icon }),
				...(builtIn ? { builtIn: true } : {}),
				loginHint: item.loginHint ?? existing.loginHint,
			});
		} else {
			byId.set(item.id, { ...item, args: [...item.args] });
		}
	}
	return [...byId.values()];
}

/** 返回单个 ACP 后端的基础可执行性状态（不拉起长连进程）。 */
export function inspectAcpAvailability(
	profile: AcpAgentProfile,
	env: CommandProbeEnv = {},
	fallback?: CommandPathFallback,
): AgentAvailability {
	const iconField = profile.icon === undefined ? {} : { icon: profile.icon };
	if (!profile.enabled) {
		return {
			id: profile.id,
			kind: "acp",
			name: profile.name,
			...iconField,
			available: false,
			enabled: false,
			...(profile.builtIn ? { builtIn: true } : {}),
			...(profile.loginHint === undefined ? {} : { loginHint: profile.loginHint }),
		};
	}
	const binaryPath = resolveCommandPath(profile.command, env, fallback);
	if (binaryPath === undefined) {
		return {
			id: profile.id,
			kind: "acp",
			name: profile.name,
			...iconField,
			available: false,
			enabled: true,
			...(profile.builtIn ? { builtIn: true } : {}),
			issue: `Executable not found: ${profile.command}`,
			...(profile.loginHint === undefined ? {} : { loginHint: profile.loginHint }),
		};
	}
	return {
		id: profile.id,
		kind: "acp",
		name: profile.name,
		...iconField,
		available: true,
		enabled: true,
		...(profile.builtIn ? { builtIn: true } : {}),
		binaryPath,
		...(profile.loginHint === undefined ? {} : { loginHint: profile.loginHint }),
	};
}

interface DynamicAgentEntry {
	profile: AcpAgentProfile;
	adapter?: AcpAgentAdapter;
}

/**
 * 外部 ACP 后端配置注册表存储。
 *
 * 支持内置预设、磁盘覆盖配置与宿主插件运行期动态注册（多 ACP 插件并行共存）。
 */
export class AcpRegistryStore {
	readonly filePath: string;
	private readonly builtIns: readonly AcpAgentProfile[];
	private readonly probeEnv: CommandProbeEnv;
	/** 宿主插件在运行期动态注册的 ACP 后端 */
	private readonly dynamicAgents = new Map<string, DynamicAgentEntry>();
	/** 外部插件代理提供者的可用性快照回调 */
	private externalAvailabilityProvider: (() => readonly AgentAvailability[]) | undefined;
	/** 缓存上次通过 probeAgent 拿到的深度预检结果 */
	private readonly probeCache = new Map<string, { issue?: string; checkedAt: number }>();

	constructor(options: {
		agentDir: string;
		builtIns?: readonly AcpAgentProfile[];
		probeEnv?: CommandProbeEnv;
	}) {
		const envPath = process.env[ACP_REGISTRY_ENV];
		this.filePath =
			envPath !== undefined && envPath.trim().length > 0
				? resolve(envPath.trim())
				: join(options.agentDir, ACP_REGISTRY_FILENAME);
		this.builtIns = options.builtIns ?? BUILTIN_ACP_PROFILES;
		this.probeEnv = options.probeEnv ?? {};
	}

	/** 动态注册一个由插件提供的 ACP 后端；强制要求携带合法的 `icon`。 */
	registerDynamic(profile: AcpAgentProfile, adapter?: AcpAgentAdapter): void {
		const id = profile.id.trim();
		const name = profile.name.trim();
		const command = profile.command.trim();
		if (id.length === 0 || id === PI_AGENT_ID) {
			throw new Error(`Invalid ACP agent id: ${profile.id}`);
		}
		if (name.length === 0 || command.length === 0) {
			throw new Error(`ACP agent '${id}' requires non-empty name and command`);
		}
		if (typeof profile.icon !== "string" || !isValidAgentIcon(profile.icon)) {
			throw new Error(`ACP agent '${id}' requires a valid 'icon'`);
		}
		if (this.dynamicAgents.has(id)) {
			throw new Error(`ACP agent already registered: ${id}`);
		}
		const normalized: AcpAgentProfile = {
			...profile,
			id,
			name,
			icon: profile.icon.trim(),
			command,
			args: [...profile.args],
			...(profile.env === undefined ? {} : { env: { ...profile.env } }),
			enabled: profile.enabled,
		};
		this.dynamicAgents.set(id, { profile: normalized, adapter });
		this.probeCache.delete(id);
	}

	/** 更新已动态注册的 ACP 后端配置或适配器；若传入 `icon` 则必须合法且不可清空。 */
	updateDynamic(
		agentId: string,
		patch: Partial<Omit<AcpAgentProfile, "id">> & { adapter?: AcpAgentAdapter },
	): AcpAgentProfile {
		const entry = this.dynamicAgents.get(agentId);
		if (entry === undefined) {
			throw new Error(`Dynamic ACP agent not registered: ${agentId}`);
		}
		if ("icon" in patch && (typeof patch.icon !== "string" || !isValidAgentIcon(patch.icon))) {
			throw new Error(`ACP agent '${agentId}' requires a valid 'icon'`);
		}
		const nextProfile: AcpAgentProfile = {
			...entry.profile,
			...(patch.name === undefined ? {} : { name: patch.name.trim() }),
			...(patch.icon === undefined ? {} : { icon: patch.icon.trim() }),
			...(patch.command === undefined ? {} : { command: patch.command.trim() }),
			...(patch.args === undefined ? {} : { args: [...patch.args] }),
			...(patch.env === undefined ? {} : { env: { ...patch.env } }),
			...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
			...(patch.loginHint === undefined ? {} : { loginHint: patch.loginHint }),
			id: entry.profile.id,
		};
		if (nextProfile.name.length === 0 || nextProfile.command.length === 0) {
			throw new Error(`ACP agent '${agentId}' requires non-empty name and command`);
		}
		const nextAdapter = "adapter" in patch ? patch.adapter : entry.adapter;
		this.dynamicAgents.set(agentId, { profile: nextProfile, adapter: nextAdapter });
		this.probeCache.delete(agentId);
		return nextProfile;
	}

	/** 注销已动态注册的 ACP 后端并清理预检缓存。 */
	unregisterDynamic(agentId: string): boolean {
		const deleted = this.dynamicAgents.delete(agentId);
		if (deleted) {
			this.probeCache.delete(agentId);
		}
		return deleted;
	}

	/** 获取动态注册后端的可选适配器。 */
	getAdapter(agentId: string): AcpAgentAdapter | undefined {
		return this.dynamicAgents.get(agentId)?.adapter;
	}

	/** 判断指定后端当前是否已在注册表中（含内置、动态与磁盘配置）。 */
	hasAgent(agentId: string): boolean {
		return this.getProfile(agentId) !== undefined;
	}

	/** 列出已合并内置预设、插件动态项与磁盘覆盖的完整配置清单。 */
	listProfiles(): AcpAgentProfile[] {
		const stored = this.readStored();
		const baseProfiles = [
			...this.builtIns,
			...Array.from(this.dynamicAgents.values(), (entry) => entry.profile),
		];
		return mergeAcpProfiles(stored, baseProfiles);
	}

	/** 按 id 获取单条配置。 */
	getProfile(id: string): AcpAgentProfile | undefined {
		return this.listProfiles().find((item) => item.id === id);
	}

	/** 注入外部插件代理提供者的可用性快照回调（由 `AcpAgentRuntime` 装配）。 */
	setExternalAvailabilityProvider(provider: (() => readonly AgentAvailability[]) | undefined): void {
		this.externalAvailabilityProvider = provider;
	}

	/** 返回包含 Pi、外部插件代理与全部 ACP 后端的可用性列表。 */
	listAvailability(): AgentAvailability[] {
		const piItem: AgentAvailability = {
			id: PI_AGENT_ID,
			kind: "pi",
			name: "Pi",
			available: true,
			enabled: true,
			builtIn: true,
		};
		const externalItems = this.externalAvailabilityProvider?.() ?? [];
		const externalIds = new Set(externalItems.map((item) => item.id));
		const acpItems = this.listProfiles()
			.filter((profile) => !externalIds.has(profile.id))
			.map((profile) => {
				const base = inspectAcpAvailability(
					profile,
					this.probeEnv,
					this.getAdapter(profile.id)?.resolveCommand,
				);
				const cached = this.probeCache.get(profile.id);
				if (base.available && cached?.issue !== undefined) {
					return { ...base, available: false, issue: cached.issue };
				}
				return base;
			});
		return [piItem, ...externalItems, ...acpItems];
	}

	/** 保存或更新一条 ACP 配置，写入后清理对应预检缓存。 */
	async saveProfile(input: AcpAgentProfile): Promise<AcpAgentProfile[]> {
		const builtInIds = new Set(this.builtIns.map((item) => item.id));
		const normalized = normalizeAcpProfile(input, builtInIds);
		if (normalized === undefined) {
			throw new Error(`Invalid ACP agent profile: ${input.id}`);
		}
		const current = this.readStored();
		const next = [...current.filter((item) => item.id !== normalized.id), normalized];
		await this.writeStored(next);
		this.probeCache.delete(normalized.id);
		return this.listProfiles();
	}

	/** 删除一条自定义 ACP 配置（内置预设拒绝删除）。 */
	async removeProfile(agentId: string): Promise<AcpAgentProfile[]> {
		if (agentId === PI_AGENT_ID || this.builtIns.some((item) => item.id === agentId)) {
			throw new Error(`Built-in agent cannot be removed: ${agentId}`);
		}
		const current = this.readStored();
		const next = current.filter((item) => item.id !== agentId);
		await this.writeStored(next);
		this.probeCache.delete(agentId);
		return this.listProfiles();
	}

	/** 对指定后端执行可达性与可选的握手探测，并记下失败原因。 */
	async probe(agentId: string, handshakeProbe?: AgentHandshakeProbe): Promise<AgentAvailability> {
		if (agentId === PI_AGENT_ID) {
			return {
				id: PI_AGENT_ID,
				kind: "pi",
				name: "Pi",
				available: true,
				enabled: true,
				builtIn: true,
			};
		}
		const profile = this.getProfile(agentId);
		if (profile === undefined) {
			throw new Error(`Unknown agent: ${agentId}`);
		}
		const base = inspectAcpAvailability(profile, this.probeEnv, this.getAdapter(profile.id)?.resolveCommand);
		if (!base.available || base.binaryPath === undefined || handshakeProbe === undefined) {
			this.probeCache.delete(agentId);
			return base;
		}
		const check = await handshakeProbe(profile, base.binaryPath);
		if (check.ok) {
			this.probeCache.delete(agentId);
			return base;
		}
		const issue = check.issue ?? "Backend initialization probe failed";
		this.probeCache.set(agentId, { issue, checkedAt: Date.now() });
		return { ...base, available: false, issue };
	}

	private readStored(): AcpAgentProfile[] {
		if (!existsSync(this.filePath)) {
			return [];
		}
		try {
			const parsed = JSON.parse(readFileSync(this.filePath, "utf8")) as Partial<StoredRegistry>;
			const list = Array.isArray(parsed.profiles) ? parsed.profiles : [];
			const builtInIds = new Set(this.builtIns.map((item) => item.id));
			return list
				.map((item) => normalizeAcpProfile(item, builtInIds))
				.filter((item): item is AcpAgentProfile => item !== undefined);
		} catch {
			return [];
		}
	}

	private async writeStored(profiles: AcpAgentProfile[]): Promise<void> {
		const payload: StoredRegistry = { version: REGISTRY_SCHEMA_VERSION, profiles };
		await writeFileAtomic(this.filePath, `${JSON.stringify(payload, null, "\t")}\n`);
	}
}
