/**
 * 服务端宿主插件管理器（`PluginHost`）。
 *
 * 负责托管 `<FACET_HOME>/plugins/` 目录、`registry.json` 注册表、插件 `.data/<id>` 数据目录
 * 与 `.secrets/<id>.json`（`0600`）私有凭据、后端 ESM 模块的激活/停用隔离、插件 RPC 路由与
 * 内联 HTML 页面读取。单个插件异常只标记 `status: "error"`，不阻断主机与其他插件。
 */
import { randomUUID } from "node:crypto";
import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { AcpAgentAdapter, AcpAgentRuntime } from "@facet/agent";
import {
	type AcpAgentProfile,
	type ActionFrame,
	type AgentAvailability,
	isValidAgentIcon,
	isValidPluginId,
	type ModelInfo,
	type ModelRef,
	PI_AGENT_ID,
	type PluginBadge,
	type PluginDetail,
	type PluginPageDocument,
	type PluginSummary,
	type SessionListItem,
	type SessionSnapshot,
	type StreamingBehavior,
	type ThinkingLevel,
} from "@facet/protocol";
import { gitExec } from "./git-exec.ts";
import { errorLog, infoLog, warnLog } from "./log.ts";
import {
	downloadPluginArchive,
	extractTarGz,
	fetchLatestGitHubPluginRelease,
	isArchiveUrl,
	normalizeArchiveUrl,
	parseGitHubRepo,
} from "./plugin-archive.ts";
import {
	inlinePluginPageHtml,
	type ParsedPluginManifest,
	PLUGIN_MANIFEST_FILENAME,
	parsePluginManifest,
	resolveSafePluginPath,
} from "./plugin-manifest.ts";

/** 插件注册表文件名。 */
const REGISTRY_FILENAME = "registry.json";
/** 插件私有数据根子目录。 */
const DATA_DIR_NAME = ".data";
/** 插件私有凭据根子目录。 */
const SECRETS_DIR_NAME = ".secrets";
/** README 文本读取上限（256 KiB）。 */
const README_MAX_BYTES = 256 * 1024;
/** Git 克隆超时时间（60s）。 */
const GIT_CLONE_TIMEOUT_MS = 60_000;
/** Git 远端 HEAD 探测超时时间（8s）。 */
const GIT_LS_REMOTE_TIMEOUT_MS = 8_000;
/** 40 位十六进制 Git commit SHA 校验。 */
const GIT_SHA_PATTERN = /^[0-9a-f]{40}$/i;

/** 插件业务错误：RPC 处理器据此翻成 `rejected`。 */
export class PluginHostError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "PluginHostError";
	}
}

/** 插件注册表里的单条持久化记录。 */
interface RegistryEntry {
	/** 安装来源（`local:<absPath>` / `git:<url>` / `dir:<id>`） */
	source: string;
	/** 磁盘上的插件根目录（相对 `pluginsDir` 托管时直接存绝对路径） */
	installPath: string;
	/** 是否属于 `PluginHost` 托管目录（卸载时删除目录） */
	managed: boolean;
	/** Git 托管插件当前已安装的完整 40 位 commit SHA */
	commit?: string;
	/** GitHub Release 插件当前已安装的标签（如 `v0.2.0`） */
	releaseTag?: string;
	/** 用户意图：是否启用 */
	enabled: boolean;
	/** 用户意图：是否固定到侧栏 */
	pinned: boolean;
	/** 登记安装时间戳（epoch ms） */
	installedAt: number;
}

interface RegistryFile {
	version: 1;
	plugins: Record<string, RegistryEntry>;
}

/** 插件后端可调用的私有凭据存储（仅服务端可用，绝不回传前端）。 */
export interface PluginSecretStore {
	get(key: string): Promise<string | undefined>;
	set(key: string, value: string): Promise<void>;
	delete(key: string): Promise<void>;
}

/** 插件创建会话的可选参数。 */
export interface PluginCreateSessionOptions {
	/** 工作目录 */
	cwd?: string;
	/** 初始展示名 */
	name?: string;
	/** 代理后端标识，缺省内置 Pi */
	agentId?: string;
	/** 初始模型 */
	model?: ModelRef;
	/** 初始思考档位 */
	thinkingLevel?: ThinkingLevel;
	/** 插件内子作用域标识（如某个机器人 ID），用于细分 `plugin:<id>:<scope>` 归属 */
	scope?: string;
	/** 是否对侧栏收件箱与清单推送隐藏；缺省 `true` */
	hidden?: boolean;
}

/** 插件打开已有会话的可选参数。 */
export interface PluginOpenSessionOptions {
	/** 工作目录 */
	cwd?: string;
	/** 若附带归属，使用的子作用域标识 */
	scope?: string;
	/** 是否标记为侧栏隐藏；未传时若尚未归属则保持原样 */
	hidden?: boolean;
}

/** 插件后端可调用的受控会话门面（按插件隔离归属命名空间，供 IM 桥接类插件跑通双向流式对话）。 */
export interface PluginSessionsFacade {
	/** 列出对侧栏可见的普通活跃会话 */
	listSessions(): SessionListItem[];
	/** 只列出当前插件（或指定子 scope）名下的未归档会话 */
	listOwnedSessions(scope?: string): SessionListItem[];
	/** 创建会话，默认归属当前插件且 `hidden: true`（侧栏不可见） */
	createSession(options?: PluginCreateSessionOptions): Promise<SessionSnapshot>;
	/** 打开已有会话（支持续聊） */
	openSession(sessionFile: string, options?: PluginOpenSessionOptions): Promise<SessionSnapshot>;
	/** 向会话发送消息（支持流式插话或排队） */
	sendMessage(
		sessionId: string,
		text: string,
		options?: { streamingBehavior?: StreamingBehavior },
	): Promise<void>;
	/** 中止会话当前回合与排队任务 */
	abortSession(sessionId: string): Promise<void>;
	/** 订阅指定会话的对话与会话动作流（含流式增量与回合终局），返回退订函数 */
	subscribeSession(sessionId: string, listener: (frame: ActionFrame) => void): Promise<() => void>;
	/** 持有会话租约，防止空闲回收；返回释放函数 */
	holdSession(sessionId: string): () => void;
	/** 列出主机当前可用模型 */
	listModels(): Promise<ModelInfo[]>;
	/** 切换指定会话的模型 */
	setModel(sessionId: string, model: ModelRef): Promise<void>;
	/** 切换指定会话的思考档位 */
	setThinkingLevel(sessionId: string, level: ThinkingLevel): Promise<void>;
	/** 删除当前插件（或指定子 scope）名下全部会话并返回删除条数 */
	deleteOwnedSessions(scope?: string): Promise<number>;
}

/** 插件向宿主动态注册的外部 ACP 后端描述；`icon` 必填且需通过安全校验。 */
export interface PluginAcpAgentRegistration {
	/** 代理稳定标识（全局唯一，禁止占用 `pi`） */
	readonly id: string;
	/** 展示名称 */
	readonly name: string;
	/** 必填图标（安全图片 data URL 或内置线性图标 slug） */
	readonly icon: string;
	/** 可执行命令名或绝对路径 */
	readonly command: string;
	/** 启动参数 */
	readonly args: readonly string[];
	/** 附加环境变量 */
	readonly env?: Readonly<Record<string, string>>;
	/** 初始启用态，缺省 `true` */
	readonly enabled?: boolean;
	/** 未安装或未登录时的终端指引 */
	readonly loginHint?: string;
	/** 可选的后端行为适配器（全放行策略、参数归一化、命令查找回退与登录流程） */
	readonly adapter?: AcpAgentAdapter;
}

/** 插件后端可调用的 ACP 注册与运维门面。 */
export interface PluginAcpFacade {
	/** 动态注册一个 ACP 后端（强制要求 `icon`），返回注销函数 */
	registerAgent(registration: PluginAcpAgentRegistration): () => void;
	/** 更新当前插件已注册的 ACP 后端配置或适配器 */
	updateAgent(agentId: string, patch: Partial<Omit<PluginAcpAgentRegistration, "id">>): void;
	/** 查询当前插件已注册的后端可用性 */
	getAvailability(agentId: string): AgentAvailability | undefined;
	/** 探测当前插件已注册的后端握手与认证状态 */
	probeAgent(agentId: string): Promise<AgentAvailability>;
	/** 启动当前插件已注册后端的交互式登录流程 */
	loginStart(agentId: string): Promise<{ loginId: string; authUrl?: string }>;
	/** 提交授权码完成登录 */
	loginSubmit(loginId: string, code: string): Promise<AgentAvailability>;
	/** 取消正在进行的登录会话 */
	loginCancel(loginId: string): void;
}

/** 插件后端 `activate(ctx)` 接收的运行时上下文。 */
export interface FacetPluginRuntimeContext {
	/** 插件标识 */
	readonly pluginId: string;
	/** 插件私有数据目录（已自动创建） */
	readonly dataDir: string;
	/** 插件私有凭据存储 */
	readonly secrets: PluginSecretStore;
	/** 注册可供前端页面 `invokePluginRpc` 调用的 RPC 处理器 */
	registerRpc(method: string, handler: (params: unknown) => Promise<unknown> | unknown): void;
	/** 更新侧栏与列表展示的状态点或数字角标 */
	setBadge(badge: PluginBadge | undefined): void;
	/** 主动广播 `plugins/changed` 通知订阅端刷新 */
	emitChanged(): void;
	/** 宿主结构化日志出口 */
	readonly log: {
		info(message: string, details?: Record<string, unknown>): void;
		warn(message: string, details?: Record<string, unknown>): void;
		error(message: string, error?: unknown): void;
	};
	/** 受控会话门面 */
	readonly sessions: PluginSessionsFacade;
	/** 外部 ACP 后端注册与运维门面 */
	readonly acp: PluginAcpFacade;
}

/** 插件后端 ESM 模块应满足的导出形状。 */
interface PluginBackendModule {
	activate?: (ctx: FacetPluginRuntimeContext) => Promise<void> | void;
	deactivate?: () => Promise<void> | void;
}

/** 单个已加载插件的内存态。 */
interface LoadedPlugin {
	entry: RegistryEntry;
	manifest?: ParsedPluginManifest;
	error?: string;
	badge?: PluginBadge;
	/** 最近一次检测到的远端 HEAD 完整 SHA */
	latestCommit?: string;
	/** 最近一次检测到的远端 Release 版本号 */
	latestVersion?: string;
	/** 远端是否存在新提交 */
	updateAvailable?: boolean;
	active: boolean;
	rpcHandlers: Map<string, (params: unknown) => Promise<unknown> | unknown>;
	/** 插件激活期间创建的会话订阅/租约清理回调；停用或卸载时自动兜底释放 */
	cleanups: Set<() => void>;
	sessions?: PluginSessionsFacade;
	deactivate?: () => Promise<void> | void;
}

/** `PluginHost` 构造参数。 */
export interface PluginHostOptions {
	/** 插件托管根目录 */
	pluginsDir: string;
	/** 插件列表、状态或角标变化时的广播回调 */
	onChanged: () => void;
	/** 按插件 ID 构造隔离的会话门面（真实主机环境使用） */
	sessionsFactory?: (pluginId: string) => PluginSessionsFacade;
	/** 单测用的共享会话门面兜底 */
	sessions?: PluginSessionsFacade;
	/** 宿主共享的通用 ACP 运行时（供多 ACP 插件动态注册） */
	acpRuntime?: AcpAgentRuntime;
	/** 某个 ACP 后端注销前的回调（用于在内存中释放活跃会话，保留历史记录） */
	onAgentUnregistered?: (agentId: string) => void;
	/** 可选自定义 `fetch`（用于单测注入 mock，不访问外网） */
	fetchImpl?: typeof fetch;
}

const NOOP_SESSIONS: PluginSessionsFacade = {
	listSessions: () => [],
	listOwnedSessions: () => [],
	createSession: async () => {
		throw new Error("Session facade is not configured on this host");
	},
	openSession: async () => {
		throw new Error("Session facade is not configured on this host");
	},
	sendMessage: async () => {
		throw new Error("Session facade is not configured on this host");
	},
	abortSession: async () => {
		throw new Error("Session facade is not configured on this host");
	},
	subscribeSession: async () => {
		throw new Error("Session facade is not configured on this host");
	},
	holdSession: () => () => {},
	listModels: async () => [],
	setModel: async () => {
		throw new Error("Session facade is not configured on this host");
	},
	setThinkingLevel: async () => {
		throw new Error("Session facade is not configured on this host");
	},
	deleteOwnedSessions: async () => 0,
};

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function isGitSource(source: string): boolean {
	return source.startsWith("git:") || /^https?:\/\//i.test(source) || /\.git$/i.test(source);
}

function normalizeGitUrl(source: string): string {
	return source.startsWith("git:") ? source.slice(4).trim() : source.trim();
}

function shortCommit(sha: string | undefined): string | undefined {
	if (sha === undefined || !GIT_SHA_PATTERN.test(sha)) {
		return undefined;
	}
	return sha.slice(0, 7).toLowerCase();
}

async function readGitHeadCommit(dir: string): Promise<string | undefined> {
	const result = await gitExec
		.runRead(dir, ["rev-parse", "HEAD"], { timeoutMs: GIT_LS_REMOTE_TIMEOUT_MS })
		.catch(() => undefined);
	if (result === undefined || result.code !== 0) {
		return undefined;
	}
	const sha = result.stdout.trim().split(/\s+/)[0];
	return sha !== undefined && GIT_SHA_PATTERN.test(sha) ? sha.toLowerCase() : undefined;
}

async function readRemoteHeadCommit(cwd: string, gitUrl: string): Promise<string | undefined> {
	const result = await gitExec
		.runRead(cwd, ["ls-remote", gitUrl, "HEAD"], { timeoutMs: GIT_LS_REMOTE_TIMEOUT_MS })
		.catch(() => undefined);
	if (result === undefined || result.code !== 0) {
		return undefined;
	}
	const firstLine = result.stdout.trim().split(/\r?\n/)[0];
	const sha = firstLine?.trim().split(/\s+/)[0];
	return sha !== undefined && GIT_SHA_PATTERN.test(sha) ? sha.toLowerCase() : undefined;
}

/** 将内部记录投影为协议摘要。 */
function toSummary(id: string, state: LoadedPlugin): PluginSummary {
	const manifest = state.manifest;
	const status: PluginSummary["status"] =
		state.error !== undefined ? "error" : state.entry.enabled ? "enabled" : "disabled";
	const installedCommit = shortCommit(state.entry.commit);
	const latestCommit = shortCommit(state.latestCommit);
	return {
		id,
		name: manifest?.name ?? id,
		version: manifest?.version ?? "0.0.0",
		description: manifest?.description ?? "",
		source: state.entry.source,
		...(manifest?.icon === undefined ? {} : { icon: manifest.icon }),
		status,
		enabled: state.entry.enabled,
		pinned: state.entry.pinned,
		pages: manifest?.pages ?? [],
		...(state.badge === undefined ? {} : { badge: state.badge }),
		...(state.error === undefined ? {} : { error: state.error }),
		...(installedCommit === undefined ? {} : { installedCommit }),
		...(latestCommit === undefined ? {} : { latestCommit }),
		...(state.latestVersion === undefined ? {} : { latestVersion: state.latestVersion }),
		...(state.updateAvailable === true ? { updateAvailable: true } : {}),
		installedAt: state.entry.installedAt,
	};
}

/** 创建带 `0600` 权限保护的插件凭据读写适配器。 */
function createSecretStore(filePath: string): PluginSecretStore {
	const readAll = async (): Promise<Record<string, string>> => {
		try {
			const raw = await readFile(filePath, "utf8");
			const parsed: unknown = JSON.parse(raw);
			if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
				return {};
			}
			const out: Record<string, string> = {};
			for (const [k, v] of Object.entries(parsed)) {
				if (typeof v === "string") {
					out[k] = v;
				}
			}
			return out;
		} catch {
			return {};
		}
	};
	const writeAll = async (map: Record<string, string>): Promise<void> => {
		await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
		await writeFile(filePath, JSON.stringify(map, null, 2), { encoding: "utf8", mode: 0o600 });
		if (process.platform !== "win32") {
			await chmod(filePath, 0o600).catch(() => undefined);
		}
	};
	return {
		get: async (key) => (await readAll())[key],
		set: async (key, value) => {
			const all = await readAll();
			all[key] = value;
			await writeAll(all);
		},
		delete: async (key) => {
			const all = await readAll();
			if (key in all) {
				delete all[key];
				await writeAll(all);
			}
		},
	};
}

async function readManifestFromDir(dir: string): Promise<ParsedPluginManifest> {
	const manifestPath = join(dir, PLUGIN_MANIFEST_FILENAME);
	let text: string;
	try {
		text = await readFile(manifestPath, "utf8");
	} catch {
		throw new PluginHostError(`Missing ${PLUGIN_MANIFEST_FILENAME} in ${dir}`);
	}
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch (error) {
		throw new PluginHostError(`Invalid JSON in ${PLUGIN_MANIFEST_FILENAME}: ${errorText(error)}`);
	}
	const parsed = parsePluginManifest(raw);
	if (!parsed.ok) {
		throw new PluginHostError(parsed.error);
	}
	return parsed.manifest;
}

export class PluginHost {
	private readonly pluginsDir: string;
	private readonly registryFile: string;
	private readonly onChanged: () => void;
	private readonly sessionsFactory: (pluginId: string) => PluginSessionsFacade;
	private readonly plugins = new Map<string, LoadedPlugin>();
	private readonly fetchImpl: typeof fetch;
	private readonly acpRuntime: AcpAgentRuntime | undefined;
	private readonly onAgentUnregistered: ((agentId: string) => void) | undefined;
	/** 已动态注册的 ACP 后端归属表：`agentId -> pluginId` */
	private readonly agentOwners = new Map<string, string>();
	private started = false;
	private loadSeq = 0;

	constructor(options: PluginHostOptions) {
		this.pluginsDir = resolve(options.pluginsDir);
		this.registryFile = join(this.pluginsDir, REGISTRY_FILENAME);
		this.onChanged = options.onChanged;
		this.sessionsFactory = options.sessionsFactory ?? (() => options.sessions ?? NOOP_SESSIONS);
		this.acpRuntime = options.acpRuntime;
		this.onAgentUnregistered = options.onAgentUnregistered;
		this.fetchImpl = options.fetchImpl ?? fetch;
	}

	/** 启动：加载注册表、自动发现托管目录中的插件并激活已启用项。 */
	async start(): Promise<void> {
		if (this.started) {
			return;
		}
		this.started = true;
		await mkdir(this.pluginsDir, { recursive: true });
		const registry = await this.loadRegistry();

		for (const [id, entry] of Object.entries(registry.plugins)) {
			if (!isValidPluginId(id)) {
				continue;
			}
			await this.loadEntry(id, entry);
		}

		// 自动发现直接放进 pluginsDir 的插件子目录
		const entries = await readdir(this.pluginsDir, { withFileTypes: true }).catch(() => []);
		let registryDirty = false;
		for (const item of entries) {
			if (!item.isDirectory() || item.name.startsWith(".")) {
				continue;
			}
			const dir = join(this.pluginsDir, item.name);
			const manifestPath = join(dir, PLUGIN_MANIFEST_FILENAME);
			const exists = await stat(manifestPath)
				.then((info) => info.isFile())
				.catch(() => false);
			if (!exists) {
				continue;
			}
			try {
				const manifest = await readManifestFromDir(dir);
				if (this.plugins.has(manifest.id)) {
					continue;
				}
				const entry: RegistryEntry = {
					source: `dir:${item.name}`,
					installPath: dir,
					managed: true,
					enabled: true,
					pinned: manifest.pages.some((page) => page.sidebarDefault === true),
					installedAt: Date.now(),
				};
				await this.loadEntry(manifest.id, entry);
				registryDirty = true;
			} catch (error) {
				warnLog("plugins", "Skipped invalid discovered plugin directory", { dir, error });
			}
		}

		if (registryDirty) {
			await this.saveRegistry();
		}
	}

	/** 关闭：依次停用所有已激活的插件后端。 */
	async close(): Promise<void> {
		for (const [id, state] of this.plugins) {
			await this.deactivateState(id, state);
		}
		this.plugins.clear();
		this.started = false;
	}

	/** 列出全部已安装插件摘要（按名称排序）。 */
	listPlugins(): PluginSummary[] {
		return [...this.plugins.entries()]
			.map(([id, state]) => toSummary(id, state))
			.sort((left, right) => left.name.localeCompare(right.name));
	}

	/** 获取单个插件的详情与 README 内容。 */
	async getPluginDetail(pluginId: string): Promise<PluginDetail> {
		const state = this.requirePlugin(pluginId);
		let readme: string | undefined;
		const readmeRel = state.manifest?.readme ?? "README.md";
		try {
			const readmePath = resolveSafePluginPath(state.entry.installPath, readmeRel);
			const info = await stat(readmePath);
			if (info.isFile()) {
				const content = await readFile(readmePath, "utf8");
				readme =
					Buffer.byteLength(content, "utf8") > README_MAX_BYTES
						? Buffer.from(content, "utf8").subarray(0, README_MAX_BYTES).toString("utf8")
						: content;
			}
		} catch {
			// README 可选，不存在时安静跳过
		}
		return {
			plugin: toSummary(pluginId, state),
			...(readme === undefined ? {} : { readme }),
			installPath: state.entry.installPath,
			permissions: state.manifest?.permissions ?? [],
		};
	}

	/** 从本地目录或 Git 地址安装插件并立即激活。 */
	async installPlugin(rawSource: string): Promise<{ plugin: PluginSummary; plugins: PluginSummary[] }> {
		const source = rawSource.trim();
		if (source.length === 0) {
			throw new PluginHostError("Plugin source is required");
		}
		await mkdir(this.pluginsDir, { recursive: true });

		let installPath: string;
		let managed: boolean;
		let normalizedSource: string;
		let releaseTag: string | undefined;

		const githubRepo = parseGitHubRepo(source);
		if (isArchiveUrl(source)) {
			const archiveUrl = normalizeArchiveUrl(source);
			const tempDir = join(this.pluginsDir, `.tmp-${randomUUID()}`);
			try {
				const archive = await downloadPluginArchive(archiveUrl, this.fetchImpl);
				await extractTarGz(archive, tempDir);
				const manifest = await readManifestFromDir(tempDir);
				const targetDir = join(this.pluginsDir, manifest.id);
				const existing = this.plugins.get(manifest.id);
				if (existing !== undefined) {
					await this.deactivateState(manifest.id, existing);
				}
				await rm(targetDir, { recursive: true, force: true });
				await rename(tempDir, targetDir);
				installPath = targetDir;
				managed = true;
				normalizedSource = `archive:${archiveUrl}`;
			} catch (error) {
				await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
				if (error instanceof PluginHostError) {
					throw error;
				}
				throw new PluginHostError(errorText(error));
			}
		} else if (githubRepo !== undefined) {
			const tempDir = join(this.pluginsDir, `.tmp-${randomUUID()}`);
			try {
				const release = await fetchLatestGitHubPluginRelease(
					githubRepo.owner,
					githubRepo.repo,
					this.fetchImpl,
				);
				if (release !== undefined) {
					const archive = await downloadPluginArchive(release.downloadUrl, this.fetchImpl);
					await extractTarGz(archive, tempDir);
					const manifest = await readManifestFromDir(tempDir);
					const targetDir = join(this.pluginsDir, manifest.id);
					const existing = this.plugins.get(manifest.id);
					if (existing !== undefined) {
						await this.deactivateState(manifest.id, existing);
					}
					await rm(targetDir, { recursive: true, force: true });
					await rename(tempDir, targetDir);
					installPath = targetDir;
					managed = true;
					normalizedSource = `github:${githubRepo.owner}/${githubRepo.repo}`;
					releaseTag = release.tag;
				} else {
					const gitUrl = `https://github.com/${githubRepo.owner}/${githubRepo.repo}.git`;
					const result = await gitExec.runRead(this.pluginsDir, ["clone", "--depth", "1", gitUrl, tempDir], {
						timeoutMs: GIT_CLONE_TIMEOUT_MS,
					});
					if (result.code !== 0) {
						throw new PluginHostError(
							result.stderr.trim() || result.stdout.trim() || `git clone failed (${String(result.code)})`,
						);
					}
					const manifest = await readManifestFromDir(tempDir);
					const targetDir = join(this.pluginsDir, manifest.id);
					const existing = this.plugins.get(manifest.id);
					if (existing !== undefined) {
						await this.deactivateState(manifest.id, existing);
					}
					await rm(targetDir, { recursive: true, force: true });
					await rename(tempDir, targetDir);
					installPath = targetDir;
					managed = true;
					normalizedSource = `git:${gitUrl}`;
				}
			} catch (error) {
				await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
				if (error instanceof PluginHostError) {
					throw error;
				}
				throw new PluginHostError(errorText(error));
			}
		} else if (isGitSource(source)) {
			const gitUrl = normalizeGitUrl(source);
			const tempDir = join(this.pluginsDir, `.tmp-${randomUUID()}`);
			try {
				const result = await gitExec.runRead(this.pluginsDir, ["clone", "--depth", "1", gitUrl, tempDir], {
					timeoutMs: GIT_CLONE_TIMEOUT_MS,
				});
				if (result.code !== 0) {
					throw new PluginHostError(
						result.stderr.trim() || result.stdout.trim() || `git clone failed (${String(result.code)})`,
					);
				}
				const manifest = await readManifestFromDir(tempDir);
				const targetDir = join(this.pluginsDir, manifest.id);
				const existing = this.plugins.get(manifest.id);
				if (existing !== undefined) {
					await this.deactivateState(manifest.id, existing);
				}
				await rm(targetDir, { recursive: true, force: true });
				await rename(tempDir, targetDir);
				installPath = targetDir;
				managed = true;
				normalizedSource = `git:${gitUrl}`;
			} catch (error) {
				await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
				if (error instanceof PluginHostError) {
					throw error;
				}
				throw new PluginHostError(errorText(error));
			}
		} else {
			const resolvedDir = isAbsolute(source) ? resolve(source) : resolve(source);
			const info = await stat(resolvedDir).catch(() => undefined);
			if (info === undefined || !info.isDirectory()) {
				throw new PluginHostError(`Plugin directory not found: ${source}`);
			}
			const manifest = await readManifestFromDir(resolvedDir);
			const existing = this.plugins.get(manifest.id);
			if (existing !== undefined) {
				await this.deactivateState(manifest.id, existing);
			}
			installPath = resolvedDir;
			managed = false;
			normalizedSource = `local:${resolvedDir}`;
		}

		const manifest = await readManifestFromDir(installPath);
		const installedCommit = normalizedSource.startsWith("git:")
			? await readGitHeadCommit(installPath)
			: undefined;
		const entry: RegistryEntry = {
			source: normalizedSource,
			installPath,
			managed,
			...(installedCommit === undefined ? {} : { commit: installedCommit }),
			...(releaseTag === undefined ? {} : { releaseTag }),
			enabled: true,
			pinned: manifest.pages.some((page) => page.sidebarDefault === true),
			installedAt: Date.now(),
		};
		await this.loadEntry(manifest.id, entry);
		await this.saveRegistry();
		this.onChanged();
		const loaded = this.requirePlugin(manifest.id);
		return { plugin: toSummary(manifest.id, loaded), plugins: this.listPlugins() };
	}

	/**
	 * 并发检测全部 GitHub Release 与 Git 托管插件是否存在远端新版本。
	 *
	 * 单条探测失败或超时安静跳过，不影响其他插件与主机运行。
	 */
	async checkPluginUpdates(): Promise<PluginSummary[]> {
		const targets = [...this.plugins.entries()].filter(
			([, state]) => state.entry.source.startsWith("github:") || state.entry.source.startsWith("git:"),
		);
		let changed = false;
		await Promise.all(
			targets.map(async ([_id, state]) => {
				if (state.entry.source.startsWith("github:")) {
					const repoRef = parseGitHubRepo(state.entry.source);
					if (repoRef === undefined) return;
					const release = await fetchLatestGitHubPluginRelease(
						repoRef.owner,
						repoRef.repo,
						this.fetchImpl,
					).catch(() => undefined);
					if (release === undefined) return;
					const nextAvailable = release.tag !== state.entry.releaseTag;
					if (state.latestVersion !== release.version || state.updateAvailable !== nextAvailable) {
						state.latestVersion = release.version;
						state.updateAvailable = nextAvailable;
						changed = true;
					}
					return;
				}
				const gitUrl = normalizeGitUrl(state.entry.source);
				let localCommit = state.entry.commit;
				if (localCommit === undefined) {
					localCommit = await readGitHeadCommit(state.entry.installPath);
					if (localCommit !== undefined) {
						state.entry.commit = localCommit;
						changed = true;
					}
				}
				const remoteCommit = await readRemoteHeadCommit(this.pluginsDir, gitUrl);
				if (remoteCommit === undefined) {
					return;
				}
				const nextAvailable = localCommit !== undefined ? remoteCommit !== localCommit : true;
				if (state.latestCommit !== remoteCommit || state.updateAvailable !== nextAvailable) {
					state.latestCommit = remoteCommit;
					state.updateAvailable = nextAvailable;
					changed = true;
				}
			}),
		);
		if (changed) {
			await this.saveRegistry();
			this.onChanged();
		}
		return this.listPlugins();
	}

	/**
	 * 更新指定插件或批量更新全部存在新版本的 GitHub Release / Git 托管插件。
	 *
	 * - `github:` / `archive:` / `git:` 托管插件：下载或浅克隆至临时目录校验清单后原子替换旧目录；新版激活失败自动回滚。
	 * - `local:` / `dir:` 插件：不改用户目录，仅停用旧实例并破 ESM 缓存热重载。
	 */
	async updatePlugin(
		pluginId?: string,
	): Promise<{ plugin?: PluginSummary; plugins: PluginSummary[]; updatedIds: string[] }> {
		if (pluginId !== undefined) {
			const updated = await this.updateSinglePlugin(pluginId);
			return { plugin: updated, plugins: this.listPlugins(), updatedIds: [pluginId] };
		}
		await this.checkPluginUpdates();
		const candidates = [...this.plugins.entries()]
			.filter(
				([, state]) =>
					(state.entry.source.startsWith("github:") || state.entry.source.startsWith("git:")) &&
					state.updateAvailable === true,
			)
			.map(([id]) => id);
		const updatedIds: string[] = [];
		for (const id of candidates) {
			try {
				await this.updateSinglePlugin(id);
				updatedIds.push(id);
			} catch (error) {
				warnLog("plugins", `Failed to update plugin '${id}'`, { error });
			}
		}
		return { plugins: this.listPlugins(), updatedIds };
	}

	private async swapPluginDirAtomically(
		pluginId: string,
		state: LoadedPlugin,
		tempDir: string,
		nextMeta: { commit?: string; releaseTag?: string; latestCommit?: string; latestVersion?: string },
	): Promise<PluginSummary> {
		const targetDir = state.entry.installPath;
		const backupDir = join(this.pluginsDir, `.backup-${pluginId}-${randomUUID()}`);
		const prevCommit = state.entry.commit;
		const prevReleaseTag = state.entry.releaseTag;
		let movedOldToBackup = false;
		let movedNewToTarget = false;

		try {
			const nextManifest = await readManifestFromDir(tempDir);
			if (nextManifest.id !== pluginId) {
				throw new PluginHostError(`Updated manifest id '${nextManifest.id}' does not match '${pluginId}'`);
			}
			await this.deactivateState(pluginId, state);
			await rename(targetDir, backupDir);
			movedOldToBackup = true;
			await rename(tempDir, targetDir);
			movedNewToTarget = true;

			if (nextMeta.commit !== undefined) {
				state.entry.commit = nextMeta.commit;
			}
			if (nextMeta.releaseTag !== undefined) {
				state.entry.releaseTag = nextMeta.releaseTag;
			}
			await this.loadEntry(pluginId, state.entry);
			const nextState = this.requirePlugin(pluginId);

			if (state.entry.enabled && nextState.error !== undefined) {
				const failureMessage = nextState.error;
				await this.deactivateState(pluginId, nextState);
				await rm(targetDir, { recursive: true, force: true }).catch(() => undefined);
				await rename(backupDir, targetDir);
				movedOldToBackup = false;
				movedNewToTarget = false;
				state.entry.commit = prevCommit;
				state.entry.releaseTag = prevReleaseTag;
				await this.loadEntry(pluginId, state.entry);
				this.onChanged();
				throw new PluginHostError(`Update failed and rolled back: ${failureMessage}`);
			}

			await rm(backupDir, { recursive: true, force: true }).catch(() => undefined);
			if (nextMeta.latestCommit !== undefined) {
				nextState.latestCommit = nextMeta.latestCommit;
			}
			if (nextMeta.latestVersion !== undefined) {
				nextState.latestVersion = nextMeta.latestVersion;
			}
			nextState.updateAvailable = false;
			await this.saveRegistry();
			this.onChanged();
			return toSummary(pluginId, nextState);
		} catch (error) {
			if (movedOldToBackup && !movedNewToTarget) {
				await rename(backupDir, targetDir).catch(() => undefined);
			}
			if (error instanceof PluginHostError) {
				throw error;
			}
			throw new PluginHostError(errorText(error));
		}
	}

	private async updateSinglePlugin(pluginId: string): Promise<PluginSummary> {
		const state = this.requirePlugin(pluginId);
		if (
			!state.entry.source.startsWith("github:") &&
			!state.entry.source.startsWith("archive:") &&
			!state.entry.source.startsWith("git:")
		) {
			await this.deactivateState(pluginId, state);
			await this.loadEntry(pluginId, state.entry);
			await this.saveRegistry();
			this.onChanged();
			return toSummary(pluginId, this.requirePlugin(pluginId));
		}

		const tempDir = join(this.pluginsDir, `.tmp-${randomUUID()}`);
		try {
			if (state.entry.source.startsWith("github:")) {
				const repoRef = parseGitHubRepo(state.entry.source);
				if (repoRef === undefined) {
					throw new PluginHostError(`Invalid GitHub plugin source: ${state.entry.source}`);
				}
				const release = await fetchLatestGitHubPluginRelease(repoRef.owner, repoRef.repo, this.fetchImpl);
				if (release === undefined) {
					throw new PluginHostError(`No release archive found for ${repoRef.owner}/${repoRef.repo}`);
				}
				const archive = await downloadPluginArchive(release.downloadUrl, this.fetchImpl);
				await extractTarGz(archive, tempDir);
				return await this.swapPluginDirAtomically(pluginId, state, tempDir, {
					releaseTag: release.tag,
					latestVersion: release.version,
				});
			}

			if (state.entry.source.startsWith("archive:")) {
				const archiveUrl = normalizeArchiveUrl(state.entry.source);
				const archive = await downloadPluginArchive(archiveUrl, this.fetchImpl);
				await extractTarGz(archive, tempDir);
				return await this.swapPluginDirAtomically(pluginId, state, tempDir, {});
			}

			const gitUrl = normalizeGitUrl(state.entry.source);
			const result = await gitExec.runRead(this.pluginsDir, ["clone", "--depth", "1", gitUrl, tempDir], {
				timeoutMs: GIT_CLONE_TIMEOUT_MS,
			});
			if (result.code !== 0) {
				throw new PluginHostError(
					result.stderr.trim() || result.stdout.trim() || `git clone failed (${String(result.code)})`,
				);
			}
			const newCommit = await readGitHeadCommit(tempDir);
			return await this.swapPluginDirAtomically(pluginId, state, tempDir, {
				commit: newCommit,
				latestCommit: newCommit,
			});
		} catch (error) {
			await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
			if (error instanceof PluginHostError) {
				throw error;
			}
			throw new PluginHostError(errorText(error));
		}
	}

	/** 停用并卸载插件；清理该插件名下归属会话，托管目录一并删除，本地直挂目录保留。 */
	async removePlugin(pluginId: string): Promise<PluginSummary[]> {
		const state = this.requirePlugin(pluginId);
		const sessions = state.sessions ?? this.sessionsFactory(pluginId);
		await this.deactivateState(pluginId, state);
		await sessions.deleteOwnedSessions().catch((error) => {
			warnLog("plugins", `Failed to delete owned sessions for plugin '${pluginId}'`, { error });
		});
		this.plugins.delete(pluginId);
		if (state.entry.managed) {
			await rm(state.entry.installPath, { recursive: true, force: true }).catch(() => undefined);
		}
		await this.saveRegistry();
		this.onChanged();
		return this.listPlugins();
	}

	/** 启用或停用插件。 */
	async setPluginEnabled(
		pluginId: string,
		enabled: boolean,
	): Promise<{ plugin: PluginSummary; plugins: PluginSummary[] }> {
		const state = this.requirePlugin(pluginId);
		if (state.entry.enabled === enabled && state.active === enabled && state.error === undefined) {
			return { plugin: toSummary(pluginId, state), plugins: this.listPlugins() };
		}
		state.entry.enabled = enabled;
		if (enabled) {
			await this.loadEntry(pluginId, state.entry);
		} else {
			await this.deactivateState(pluginId, state);
			state.error = undefined;
			state.badge = undefined;
		}
		await this.saveRegistry();
		this.onChanged();
		const updated = this.requirePlugin(pluginId);
		return { plugin: toSummary(pluginId, updated), plugins: this.listPlugins() };
	}

	/** 固定或取消固定插件入口到侧栏。 */
	async setPluginPinned(
		pluginId: string,
		pinned: boolean,
	): Promise<{ plugin: PluginSummary; plugins: PluginSummary[] }> {
		const state = this.requirePlugin(pluginId);
		state.entry.pinned = pinned;
		await this.saveRegistry();
		this.onChanged();
		return { plugin: toSummary(pluginId, state), plugins: this.listPlugins() };
	}

	/** 读取并内联指定插件页面的 HTML 文档。 */
	async getPluginPageHtml(pluginId: string, pageId: string): Promise<PluginPageDocument> {
		const state = this.requirePlugin(pluginId);
		if (!state.entry.enabled) {
			throw new PluginHostError(`Plugin '${pluginId}' is disabled`);
		}
		if (state.manifest === undefined) {
			throw new PluginHostError(state.error ?? `Plugin '${pluginId}' manifest is unavailable`);
		}
		const page = state.manifest.pages.find((item) => item.id === pageId);
		if (page === undefined) {
			throw new PluginHostError(`Page '${pageId}' not found in plugin '${pluginId}'`);
		}
		if (page.mode === "declarative" || page.entry.length === 0) {
			throw new PluginHostError(
				`Page '${pageId}' in plugin '${pluginId}' is declarative and has no HTML entry`,
			);
		}
		try {
			const html = await inlinePluginPageHtml(state.entry.installPath, page.entry);
			return { pluginId, pageId, title: page.title, html };
		} catch (error) {
			throw new PluginHostError(errorText(error));
		}
	}

	/** 调用已启用插件注册的 RPC 处理器。 */
	async invokePluginRpc(pluginId: string, method: string, params: unknown): Promise<unknown> {
		const state = this.requirePlugin(pluginId);
		if (!state.entry.enabled || state.error !== undefined) {
			throw new PluginHostError(`Plugin '${pluginId}' is not active`);
		}
		const handler = state.rpcHandlers.get(method);
		if (handler === undefined) {
			throw new PluginHostError(`Unknown RPC method '${method}' on plugin '${pluginId}'`);
		}
		return await handler(params);
	}

	private requirePlugin(pluginId: string): LoadedPlugin {
		const state = this.plugins.get(pluginId);
		if (state === undefined) {
			throw new PluginHostError(`Plugin not found: ${pluginId}`);
		}
		return state;
	}

	private async loadEntry(id: string, entry: RegistryEntry): Promise<void> {
		const state: LoadedPlugin = {
			entry,
			active: false,
			rpcHandlers: new Map(),
			cleanups: new Set(),
		};
		this.plugins.set(id, state);
		try {
			const manifest = await readManifestFromDir(entry.installPath);
			state.manifest = manifest;
			if (!entry.enabled || manifest.entry === undefined) {
				return;
			}
			const entryPath = resolveSafePluginPath(entry.installPath, manifest.entry);
			const dataDir = join(this.pluginsDir, DATA_DIR_NAME, id);
			await mkdir(dataDir, { recursive: true });
			const secretsPath = join(this.pluginsDir, SECRETS_DIR_NAME, `${id}.json`);
			const rawSessions = this.sessionsFactory(id);
			state.sessions = rawSessions;
			// 包一层托管清理：插件停用或卸载时自动退订未手动释放的会话监听与租约
			const trackedSessions: PluginSessionsFacade = {
				...rawSessions,
				subscribeSession: async (sessionId, listener) => {
					const unsubscribe = await rawSessions.subscribeSession(sessionId, listener);
					const dispose = (): void => {
						state.cleanups.delete(dispose);
						unsubscribe();
					};
					state.cleanups.add(dispose);
					return dispose;
				},
				holdSession: (sessionId) => {
					const release = rawSessions.holdSession(sessionId);
					const dispose = (): void => {
						state.cleanups.delete(dispose);
						release();
					};
					state.cleanups.add(dispose);
					return dispose;
				},
			};
			const ctx: FacetPluginRuntimeContext = {
				pluginId: id,
				dataDir,
				secrets: createSecretStore(secretsPath),
				registerRpc: (method, handler) => {
					state.rpcHandlers.set(method, handler);
				},
				setBadge: (badge) => {
					state.badge = badge;
					this.onChanged();
				},
				emitChanged: () => {
					this.onChanged();
				},
				log: {
					info: (message, details) => infoLog(`plugin:${id}`, message, details),
					warn: (message, details) => warnLog(`plugin:${id}`, message, details),
					error: (message, error) => errorLog(`plugin:${id}`, message, error),
				},
				sessions: trackedSessions,
				acp: this.createAcpFacade(id, state),
			};
			// 追加时间戳与单调序号查询串，保证同毫秒内多次热重载也绕过 Node ESM 模块缓存
			const moduleUrl = `${pathToFileURL(entryPath).href}?v=${String(Date.now())}-${String(++this.loadSeq)}`;
			const loaded = (await import(moduleUrl)) as PluginBackendModule;
			if (typeof loaded.activate === "function") {
				await loaded.activate(ctx);
			}
			state.deactivate = loaded.deactivate;
			state.active = true;
		} catch (error) {
			state.active = false;
			state.rpcHandlers.clear();
			this.runCleanups(id, state);
			state.error = errorText(error);
			errorLog("plugins", `Failed to load plugin '${id}'`, error);
		}
	}

	private createAcpFacade(pluginId: string, state: LoadedPlugin): PluginAcpFacade {
		const requireRuntime = (): AcpAgentRuntime => {
			if (this.acpRuntime === undefined) {
				throw new PluginHostError("ACP runtime is not configured on this host");
			}
			return this.acpRuntime;
		};
		const assertOwned = (agentId: string): AcpAgentRuntime => {
			const runtime = requireRuntime();
			if (this.agentOwners.get(agentId) !== pluginId) {
				throw new PluginHostError(`ACP agent '${agentId}' is not registered by plugin '${pluginId}'`);
			}
			return runtime;
		};
		return {
			registerAgent: (reg) => {
				const runtime = requireRuntime();
				const agentId = typeof reg.id === "string" ? reg.id.trim() : "";
				if (agentId.length === 0 || agentId === PI_AGENT_ID) {
					throw new PluginHostError(`Invalid ACP agent id: ${String(reg.id)}`);
				}
				if (typeof reg.icon !== "string" || !isValidAgentIcon(reg.icon)) {
					throw new PluginHostError(`ACP agent '${agentId}' requires a valid 'icon'`);
				}
				const existingOwner = this.agentOwners.get(agentId);
				if (existingOwner !== undefined && existingOwner !== pluginId) {
					throw new PluginHostError(
						`ACP agent '${agentId}' is already registered by plugin '${existingOwner}'`,
					);
				}
				const profile: AcpAgentProfile = {
					id: agentId,
					name: reg.name,
					icon: reg.icon.trim(),
					command: reg.command,
					args: [...reg.args],
					...(reg.env === undefined ? {} : { env: { ...reg.env } }),
					enabled: reg.enabled ?? true,
					...(reg.loginHint === undefined ? {} : { loginHint: reg.loginHint }),
				};
				let unregister: (() => void) | undefined;
				try {
					unregister = runtime.registerAgent({ profile, adapter: reg.adapter });
				} catch (error) {
					throw new PluginHostError(errorText(error));
				}
				this.agentOwners.set(agentId, pluginId);
				let disposed = false;
				const dispose = (): void => {
					if (disposed) return;
					disposed = true;
					state.cleanups.delete(dispose);
					if (this.agentOwners.get(agentId) === pluginId) {
						this.agentOwners.delete(agentId);
					}
					try {
						this.onAgentUnregistered?.(agentId);
					} catch (error) {
						warnLog("plugins", `onAgentUnregistered failed for '${agentId}'`, { error });
					}
					unregister?.();
					this.onChanged();
				};
				state.cleanups.add(dispose);
				this.onChanged();
				return dispose;
			},
			updateAgent: (agentId, patch) => {
				const runtime = assertOwned(agentId);
				if ("icon" in patch && (typeof patch.icon !== "string" || !isValidAgentIcon(patch.icon))) {
					throw new PluginHostError(`ACP agent '${agentId}' requires a valid 'icon'`);
				}
				runtime.updateAgent(agentId, {
					...(patch.name === undefined ? {} : { name: patch.name }),
					...(patch.icon === undefined ? {} : { icon: patch.icon.trim() }),
					...(patch.command === undefined ? {} : { command: patch.command }),
					...(patch.args === undefined ? {} : { args: [...patch.args] }),
					...(patch.env === undefined ? {} : { env: { ...patch.env } }),
					...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
					...(patch.loginHint === undefined ? {} : { loginHint: patch.loginHint }),
					...("adapter" in patch ? { adapter: patch.adapter } : {}),
				});
				this.onChanged();
			},
			getAvailability: (agentId) => assertOwned(agentId).getAvailability(agentId),
			probeAgent: (agentId) => assertOwned(agentId).probeAgent(agentId),
			loginStart: (agentId) => assertOwned(agentId).loginStart(agentId),
			loginSubmit: (loginId, code) => requireRuntime().loginSubmit(loginId, code),
			loginCancel: (loginId) => requireRuntime().loginCancel(loginId),
		};
	}

	private runCleanups(id: string, state: LoadedPlugin): void {
		// 兜底释放插件未主动归还的订阅、会话租约与动态注册的 ACP 后端
		for (const cleanup of [...state.cleanups]) {
			try {
				cleanup();
			} catch (error) {
				warnLog("plugins", `Plugin '${id}' resource cleanup threw`, { error });
			}
		}
		state.cleanups.clear();
	}

	private async deactivateState(id: string, state: LoadedPlugin): Promise<void> {
		state.rpcHandlers.clear();
		state.active = false;
		const deactivate = state.deactivate;
		state.deactivate = undefined;
		if (typeof deactivate === "function") {
			try {
				await deactivate();
			} catch (error) {
				warnLog("plugins", `Plugin '${id}' deactivate threw`, { error });
			}
		}
		this.runCleanups(id, state);
	}

	private async loadRegistry(): Promise<RegistryFile> {
		try {
			const raw = JSON.parse(await readFile(this.registryFile, "utf8")) as Partial<RegistryFile>;
			if (typeof raw.plugins === "object" && raw.plugins !== null && !Array.isArray(raw.plugins)) {
				return { version: 1, plugins: raw.plugins as Record<string, RegistryEntry> };
			}
		} catch {
			// 首次启动尚无注册表
		}
		return { version: 1, plugins: {} };
	}

	private async saveRegistry(): Promise<void> {
		const plugins: Record<string, RegistryEntry> = {};
		for (const [id, state] of this.plugins) {
			plugins[id] = state.entry;
		}
		const payload: RegistryFile = { version: 1, plugins };
		await mkdir(this.pluginsDir, { recursive: true });
		await writeFile(this.registryFile, JSON.stringify(payload, null, 2), "utf8");
	}
}
