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
	private readonly resolveMcpServers?: AcpAgentRuntimeOptions["resolveMcpServers"];
	private readonly onError?: (error: unknown) => void;

	constructor(options: AcpAgentRuntimeOptions) {
		const configDir = options.configDir ?? options.agentDir;
		const acpDir = options.acpDir ?? options.agentDir;
		this.registry = new AcpRegistryStore({
			agentDir: configDir,
			probeEnv: options.probeEnv,
		});
		this.index = new AcpSessionIndex(acpDir);
		this.probeStore = new AcpProbeSessionStore(acpDir);
		this.resolveMcpServers = options.resolveMcpServers;
		this.onError = options.onError;
	}

	/** 创建一条新的 ACP 会话（先同步建好句柄，由 SessionHub 订阅后调 initialize）。 */
	create(options: { agentId: string; cwd?: string; name?: string; automation?: boolean }): AcpAgent {
		const profile = this.requireEnabledProfile(options.agentId);
		const cwd = options.cwd ?? process.cwd();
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

	/** 从轻量索引恢复一条已有 ACP 会话。 */
	open(locator: string, cwdOverride?: string, options?: { automation?: boolean }): AcpAgent {
		const record = this.index.get(locator);
		if (record === undefined) {
			throw new Error(`ACP session not found in index: ${locator}`);
		}
		const profile = this.requireEnabledProfile(record.agentId);
		const cwd = cwdOverride ?? record.cwd;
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

	/** 判断指定 ACP 后端当前是否已注册。 */
	hasAgent(agentId: string): boolean {
		return this.registry.hasAgent(agentId);
	}

	/** 获取单个后端当前的可用性摘要。 */
	getAvailability(agentId: string): AgentAvailability | undefined {
		return this.registry.listAvailability().find((item) => item.id === agentId);
	}

	/** 启动一次短生命探测子进程，验证目标 ACP CLI 能否完成 initialize 与认证握手。 */
	async probeAgent(agentId: string): Promise<AgentAvailability> {
		return await this.registry.probe(agentId, async (profile) => {
			return await runAcpHandshakeProbe(profile, this.registry.getAdapter(profile.id));
		});
	}

	/** 通过复用的占位空会话实时拉取新建草稿页所需的模式与模型/思考强度配置。 */
	async getDraftConfig(options: {
		agentId: string;
		cwd?: string;
		configId?: string;
		configValue?: string;
	}): Promise<{ mode?: AcpModeState; configOptions: AcpConfigOption[] }> {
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

	/** 启动指定 ACP 后端的交互式登录流程。 */
	async loginStart(agentId: string): Promise<{ loginId: string; authUrl?: string }> {
		const profile = this.requireEnabledProfile(agentId);
		return await this.loginManager.start(profile, this.registry.getAdapter(profile.id));
	}

	/** 提交授权码完成 ACP 登录并刷新后端可用状态。 */
	async loginSubmit(loginId: string, code: string): Promise<AgentAvailability> {
		const agentId = await this.loginManager.submit(loginId, code);
		return await this.probeAgent(agentId);
	}

	/** 取消正在进行的 ACP 登录流程。 */
	loginCancel(loginId: string): void {
		this.loginManager.cancel(loginId);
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
