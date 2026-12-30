/**
 * 外部 ACP 后端的进程级运行时容器。
 *
 * 与 `PiAgentFactory` 各自独立维护生命周期：拥有 ACP 注册表、轻量会话索引与创建/恢复/探测入口，
 * 不混入 Pi 的 `ModelRuntime` 与 `.jsonl` 目录扫描逻辑。
 */

import { randomUUID } from "node:crypto";
import { Readable, Writable } from "node:stream";
import { client, type McpServer, ndJsonStream, PROTOCOL_VERSION } from "@agentclientprotocol/sdk";
import type { AcpAgentProfile, AcpConfigOption, AcpModeState, AgentAvailability } from "@facet/protocol";
import type { ManagedAgent } from "../agent-contract.ts";
import {
	type ExternalAgentProbeResult,
	type ExternalAgentProvider,
	RemoteExternalAgent,
} from "../external-agent-provider.ts";
import { AcpAgent, formatAcpInitFailure } from "./acp-agent.ts";
import type { AcpAgentAdapter } from "./acp-events.ts";
import { AcpLoginManager } from "./acp-login.ts";
import { AcpProbeSessionStore, probeAcpDraftConfig } from "./acp-probe-session.ts";
import { AcpRegistryStore, type CommandProbeEnv, resolveCommandPath } from "./acp-registry.ts";
import { AcpSessionIndex } from "./acp-session-index.ts";
import { spawnAcpProcess, terminateAcpProcess } from "./acp-spawn.ts";

/** 构造 `AcpAgentRuntime` 的参数。 */
export interface AcpAgentRuntimeOptions {
	/** 后端默认数据目录（测试单目录传参时兜底） */
	agentDir: string;
	/** ACP 注册表目录（`acp-agents.json`），缺省回退 `agentDir` */
	configDir?: string;
	/** ACP 会话索引与占位空会话目录（`acp-sessions.json` / `acp-draft-session.json`），缺省回退 `agentDir` */
	acpDir?: string;
	/** 测试可注入自定义命令探测环境 */
	probeEnv?: CommandProbeEnv;
	/** 按工作目录与后端能力解析应透传给 ACP 会话的 MCP 服务器列表 */
	resolveMcpServers?: (options: { cwd: string; supportsHttp: boolean; automation?: boolean }) => McpServer[];
	onError?: (error: unknown) => void;
}

/** 外部 ACP 会话运行时工厂与配置管理。 */
export class AcpAgentRuntime {
	readonly registry: AcpRegistryStore;
	readonly index: AcpSessionIndex;
	private readonly probeStore: AcpProbeSessionStore;
	private readonly loginManager = new AcpLoginManager();
	/** 插件子进程内运行的外部代理提供者表：`agentId -> ExternalAgentProvider` */
	private readonly providers = new Map<string, ExternalAgentProvider>();
	/** 外部代理最近一次探测结果缓存 */
	private readonly providerProbeCache = new Map<string, ExternalAgentProbeResult>();
	/** 外部代理进行中的登录会话归属：`loginId -> agentId` */
	private readonly providerLoginOwners = new Map<string, string>();
	private readonly resolveMcpServers?: AcpAgentRuntimeOptions["resolveMcpServers"];
	private readonly onError?: (error: unknown) => void;

	constructor(options: AcpAgentRuntimeOptions) {
		const configDir = options.configDir ?? options.agentDir;
		const acpDir = options.acpDir ?? options.agentDir;
		this.registry = new AcpRegistryStore({
			agentDir: configDir,
			probeEnv: options.probeEnv,
		});
		this.registry.setExternalAvailabilityProvider(() =>
			Array.from(this.providers.values(), (provider) => this.providerAvailability(provider)),
		);
		this.index = new AcpSessionIndex(acpDir);
		this.probeStore = new AcpProbeSessionStore(acpDir);
		this.resolveMcpServers = options.resolveMcpServers;
		this.onError = options.onError;
	}

	/** 创建一条新的外部会话（优先使用插件外部代理提供者，否则回落到内置 ACP 运行时）。 */
	create(options: { agentId: string; cwd?: string; name?: string; automation?: boolean }): ManagedAgent {
		const provider = this.providers.get(options.agentId);
		const cwd = options.cwd ?? process.cwd();
		if (provider !== undefined) {
			const mcpServers =
				this.resolveMcpServers?.({
					cwd,
					supportsHttp: true,
					...(options.automation === true ? { automation: true } : {}),
				}) ?? [];
			return new RemoteExternalAgent({
				id: randomUUID(),
				cwd,
				name: options.name,
				automation: options.automation,
				mcpServers,
				provider,
				onIndexSync: (info) => {
					void this.index.upsert(info).catch((error) => this.onError?.(error));
				},
				onError: this.onError,
			});
		}
		const profile = this.requireEnabledProfile(options.agentId);
		return new AcpAgent({
			id: randomUUID(),
			profile,
			cwd,
			name: options.name,
			adapter: this.registry.getAdapter(profile.id),
			resolveMcpServers:
				this.resolveMcpServers === undefined
					? undefined
					: (caps) =>
							this.resolveMcpServers?.({
								cwd,
								supportsHttp: caps.supportsHttp,
								...(options.automation === true ? { automation: true } : {}),
							}) ?? [],
			onIndexSync: (info) => {
				void this.index.upsert(info).catch((error) => this.onError?.(error));
			},
			onError: this.onError,
		});
	}

	/** 从轻量索引恢复一条已有外部会话。 */
	open(locator: string, cwdOverride?: string, options?: { automation?: boolean }): ManagedAgent {
		const record = this.index.get(locator);
		if (record === undefined) {
			throw new Error(`ACP session not found in index: ${locator}`);
		}
		const cwd = cwdOverride ?? record.cwd;
		const provider = this.providers.get(record.agentId);
		if (provider !== undefined) {
			const mcpServers =
				this.resolveMcpServers?.({
					cwd,
					supportsHttp: true,
					...(options?.automation === true ? { automation: true } : {}),
				}) ?? [];
			return new RemoteExternalAgent({
				id: record.externalSessionId,
				cwd,
				externalSessionId: record.externalSessionId,
				name: record.name,
				automation: options?.automation,
				mcpServers,
				provider,
				onIndexSync: (info) => {
					void this.index.upsert(info).catch((error) => this.onError?.(error));
				},
				onError: this.onError,
			});
		}
		const profile = this.requireEnabledProfile(record.agentId);
		return new AcpAgent({
			id: record.externalSessionId,
			profile,
			cwd,
			externalSessionId: record.externalSessionId,
			name: record.name,
			adapter: this.registry.getAdapter(profile.id),
			resolveMcpServers:
				this.resolveMcpServers === undefined
					? undefined
					: (caps) =>
							this.resolveMcpServers?.({
								cwd,
								supportsHttp: caps.supportsHttp,
								...(options?.automation === true ? { automation: true } : {}),
							}) ?? [],
			onIndexSync: (info) => {
				void this.index.upsert(info).catch((error) => this.onError?.(error));
			},
			onError: this.onError,
		});
	}

	/** 动态注册一个完全运行在插件子进程内的外部代理提供者，返回注销函数。 */
	registerProvider(provider: ExternalAgentProvider): () => void {
		const id = provider.meta.id.trim();
		if (id.length === 0 || id === "pi") {
			throw new Error(`Invalid external agent id: ${provider.meta.id}`);
		}
		this.providers.set(id, provider);
		this.providerProbeCache.delete(id);
		return () => {
			if (this.providers.get(id) === provider) {
				this.providers.delete(id);
				this.providerProbeCache.delete(id);
			}
		};
	}

	/** 动态注册一个由插件提供的 ACP 后端（强制要求携带合法 `icon`），返回注销函数。 */
	registerAgent(input: { profile: AcpAgentProfile; adapter?: AcpAgentAdapter }): () => void {
		this.registry.registerDynamic(input.profile, input.adapter);
		const id = input.profile.id.trim();
		return () => {
			this.registry.unregisterDynamic(id);
		};
	}

	/** 更新已动态注册的 ACP 后端配置或适配器。 */
	updateAgent(
		agentId: string,
		patch: Partial<Omit<AcpAgentProfile, "id">> & { adapter?: AcpAgentAdapter },
	): AcpAgentProfile {
		return this.registry.updateDynamic(agentId, patch);
	}

	/** 注销已动态注册的 ACP 后端。 */
	unregisterAgent(agentId: string): boolean {
		return this.registry.unregisterDynamic(agentId);
	}

	/** 判断指定外部后端当前是否已注册。 */
	hasAgent(agentId: string): boolean {
		return this.providers.has(agentId) || this.registry.hasAgent(agentId);
	}

	/** 获取单个后端当前的可用性摘要。 */
	getAvailability(agentId: string): AgentAvailability | undefined {
		return this.registry.listAvailability().find((item) => item.id === agentId);
	}

	/** 启动探测验证目标后端可用性；插件提供者由插件子进程自行完成探测。 */
	async probeAgent(agentId: string): Promise<AgentAvailability> {
		const provider = this.providers.get(agentId);
		if (provider !== undefined) {
			const result = await provider.probe();
			this.providerProbeCache.set(agentId, result);
			return this.providerAvailability(provider);
		}
		return await this.registry.probe(agentId, async (profile) => {
			return await runAcpHandshakeProbe(profile, this.registry.getAdapter(profile.id));
		});
	}

	/** 拉取新建草稿页所需的模式与模型/思考强度配置。 */
	async getDraftConfig(options: {
		agentId: string;
		cwd?: string;
		configId?: string;
		configValue?: string;
	}): Promise<{ mode?: AcpModeState; configOptions: AcpConfigOption[] }> {
		const provider = this.providers.get(options.agentId);
		if (provider !== undefined) {
			if (provider.getDraftConfig === undefined) {
				return { configOptions: [] };
			}
			return await provider.getDraftConfig({
				cwd: options.cwd ?? process.cwd(),
				configId: options.configId,
				configValue: options.configValue,
			});
		}
		const profile = this.requireEnabledProfile(options.agentId);
		return await probeAcpDraftConfig({
			profile,
			cwd: options.cwd ?? process.cwd(),
			adapter: this.registry.getAdapter(profile.id),
			probeStore: this.probeStore,
			configId: options.configId,
			configValue: options.configValue,
		});
	}

	/** 启动指定后端的交互式登录流程。 */
	async loginStart(agentId: string): Promise<{ loginId: string; authUrl?: string }> {
		const provider = this.providers.get(agentId);
		if (provider !== undefined) {
			if (provider.loginStart === undefined) {
				throw new Error(`Agent '${agentId}' does not support interactive login`);
			}
			const started = await provider.loginStart();
			this.providerLoginOwners.set(started.loginId, agentId);
			return started;
		}
		const profile = this.requireEnabledProfile(agentId);
		return await this.loginManager.start(profile, this.registry.getAdapter(profile.id));
	}

	/** 提交授权码完成登录并刷新后端可用状态。 */
	async loginSubmit(loginId: string, code: string): Promise<AgentAvailability> {
		const providerAgentId = this.providerLoginOwners.get(loginId);
		if (providerAgentId !== undefined) {
			this.providerLoginOwners.delete(loginId);
			const provider = this.providers.get(providerAgentId);
			if (provider?.loginSubmit === undefined) {
				throw new Error(`Agent '${providerAgentId}' does not support login submission`);
			}
			const result = await provider.loginSubmit(loginId, code);
			this.providerProbeCache.set(providerAgentId, result);
			return this.providerAvailability(provider);
		}
		const agentId = await this.loginManager.submit(loginId, code);
		return await this.probeAgent(agentId);
	}

	/** 取消正在进行的交互式登录会话。 */
	loginCancel(loginId: string): void {
		const providerAgentId = this.providerLoginOwners.get(loginId);
		if (providerAgentId !== undefined) {
			this.providerLoginOwners.delete(loginId);
			const provider = this.providers.get(providerAgentId);
			void provider?.loginCancel?.(loginId).catch((error) => this.onError?.(error));
			return;
		}
		this.loginManager.cancel(loginId);
	}

	private providerAvailability(provider: ExternalAgentProvider): AgentAvailability {
		const cached = this.providerProbeCache.get(provider.meta.id);
		return {
			id: provider.meta.id,
			kind: "acp",
			name: provider.meta.name,
			icon: provider.meta.icon,
			available: cached?.available ?? true,
			enabled: true,
			builtIn: false,
			...(cached?.binaryPath === undefined ? {} : { binaryPath: cached.binaryPath }),
			...(cached?.issue === undefined ? {} : { issue: cached.issue }),
			...(provider.meta.loginHint === undefined ? {} : { loginHint: provider.meta.loginHint }),
		};
	}

	private requireEnabledProfile(agentId: string): AcpAgentProfile {
		const profile = this.registry.getProfile(agentId);
		if (profile === undefined) {
			throw new Error(`Unknown ACP agent: ${agentId}`);
		}
		if (!profile.enabled) {
			throw new Error(`ACP agent is disabled: ${profile.name}`);
		}
		return profile;
	}
}

async function runAcpHandshakeProbe(
	profile: AcpAgentProfile,
	adapter?: AcpAgentAdapter,
): Promise<{ ok: boolean; issue?: string }> {
	const stderr: string[] = [];
	let failFast: ((error: Error) => void) | undefined;
	const earlyFailure = new Promise<never>((_resolve, reject) => {
		failFast = reject;
	});
	const child = spawnAcpProcess({
		command: profile.command,
		args: profile.args,
		profileEnv: profile.env,
		prepareEnv: adapter?.auth?.prepareEnv,
		resolveCommand: (cmd) => resolveCommandPath(cmd, {}, adapter?.resolveCommand),
		onStderrLine: (line) => stderr.push(line),
		onSpawnError: (error) => failFast?.(error),
	});
	child.on("exit", (code, signal) => {
		failFast?.(
			new Error(`ACP process exited before initialize (code=${code ?? "null"}, signal=${signal ?? "none"})`),
		);
	});
	const app = client({ name: "facet-probe" });
	const conn = app.connect(
		ndJsonStream(
			Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
			Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
		),
	);
	const handshakeTimeoutMs = process.platform === "win32" ? 15_000 : 5_000;
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		await Promise.race([
			conn.agent.request("initialize", {
				protocolVersion: PROTOCOL_VERSION,
				clientInfo: { name: "facet-probe", version: "0.1.0" },
				clientCapabilities: {},
			}),
			earlyFailure,
			new Promise<never>((_resolve, reject) => {
				timer = setTimeout(
					() => reject(new Error("Timed out waiting for ACP initialize")),
					handshakeTimeoutMs,
				);
			}),
		]);
		return { ok: true };
	} catch (error) {
		return { ok: false, issue: formatAcpInitFailure(error, stderr, profile) };
	} finally {
		if (timer !== undefined) clearTimeout(timer);
		try {
			conn.close();
		} catch {
			// ignore
		}
		terminateAcpProcess(child, 1500);
	}
}
