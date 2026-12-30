/**
 * 服务端宿主插件管理器（`PluginHost`）。
 *
 * 负责托管 `<FACET_HOME>/plugins/` 目录、`registry.json` 注册表、插件 `.data/<id>` 数据目录
 * 与 `.secrets/<id>.json`（`0600`）私有凭据、后端 ESM 模块的激活/停用隔离、插件 RPC 路由与
 * 内联 HTML 页面读取。单个插件异常只标记 `status: "error"`，不阻断主机与其他插件。
 *
 * 内部职责已拆至 `plugin-host/`：`types.ts`、`storage.ts`、`acp-facade.ts`、`install.ts`。
 */
import { mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import type {
	AcpAgentRuntime,
	ExternalAgentProbeResult,
	ExternalAgentProvider,
	ExternalAgentProviderMeta,
} from "@facet/agent";
import {
	type AcpConfigOption,
	type AcpModeState,
	isValidAgentIcon,
	isValidPluginId,
	type ModelInfo,
	PI_AGENT_ID,
	type PluginDetail,
	type PluginPageDocument,
	type PluginSummary,
	type PromptDisposition,
} from "@facet/protocol";
import { errorLog, warnLog } from "./log.ts";
import { createPluginAcpFacade } from "./plugin-host/acp-facade.ts";
import { NOOP_AUTOMATIONS_FACADE } from "./plugin-host/automations-facade.ts";
import { createPluginHostUtilityFacade, NOOP_HOST_FACADE } from "./plugin-host/host-facade.ts";
import {
	checkRemotePluginUpdates,
	installPluginFromSource,
	type PluginInstallCallbacks,
	readGitHeadCommit,
	updateAllOutdatedPlugins,
	updateSinglePlugin,
} from "./plugin-host/install.ts";
import { NOOP_PROJECTS_FACADE } from "./plugin-host/projects-facade.ts";
import { createSecretStore, loadRegistryFile, saveRegistryFile } from "./plugin-host/storage.ts";
import { NOOP_TERMINALS_FACADE } from "./plugin-host/terminals-facade.ts";
import {
	errorText,
	type LoadedPlugin,
	NOOP_SESSIONS,
	type PluginAutomationsFacade,
	PluginHostError,
	type PluginHostOptions,
	type PluginHostUtilityFacade,
	type PluginMcpServerDescriptor,
	type PluginProjectsFacade,
	type PluginSessionsFacade,
	type PluginTerminalsFacade,
	type RegistryEntry,
	readManifestFromDir,
	toSummary,
} from "./plugin-host/types.ts";
import {
	dispatchWorkerHostEvent,
	dispatchWorkerHostRequest,
	type PluginMainThreadRuntime,
	type WorkerBridgeCallbacks,
} from "./plugin-host/worker-bridge.ts";
import { type PluginWorkerStatus, PluginWorkerSupervisor } from "./plugin-host/worker-supervisor.ts";
import { inlinePluginPageHtml, PLUGIN_MANIFEST_FILENAME, resolveSafePluginPath } from "./plugin-manifest.ts";

export { createPluginAutomationsFacade } from "./plugin-host/automations-facade.ts";
export { createPluginHostUtilityFacade } from "./plugin-host/host-facade.ts";
export { createPluginProjectsFacade, type PluginProjectsFacadeDeps } from "./plugin-host/projects-facade.ts";
export { createPluginTerminalsFacade } from "./plugin-host/terminals-facade.ts";
export type {
	FacetPluginRuntimeContext,
	PluginAcpAgentRegistration,
	PluginAcpFacade,
	PluginAutomationsFacade,
	PluginCreateSessionOptions,
	PluginHostOptions,
	PluginHostUtilityFacade,
	PluginMcpServerDescriptor,
	PluginMcpToolAnnotations,
	PluginMcpToolDefinition,
	PluginMcpToolResult,
	PluginOpenSessionOptions,
	PluginProjectsFacade,
	PluginSecretStore,
	PluginSessionsFacade,
	PluginTerminalsFacade,
	RegisteredPluginMcpTool,
} from "./plugin-host/types.ts";
export { PluginHostError } from "./plugin-host/types.ts";
export type { PluginWorkerState, PluginWorkerStatus } from "./plugin-host/worker-supervisor.ts";

/** 将插件 ID 或工具名归一化为跨模型供应商安全的 MCP 标识符片段（仅保留字母、数字、下划线）。 */
function sanitizeMcpSegment(raw: string): string {
	return raw
		.trim()
		.replaceAll(/[^a-zA-Z0-9_]+/g, "_")
		.replace(/^_+|_+$/g, "");
}

/** 插件注册表文件名。 */
const REGISTRY_FILENAME = "registry.json";
/** 插件私有数据根子目录。 */
const DATA_DIR_NAME = ".data";
/** 插件私有凭据根子目录。 */
const SECRETS_DIR_NAME = ".secrets";
/** README 文本读取上限（256 KiB）。 */
const README_MAX_BYTES = 256 * 1024;

export class PluginHost {
	private readonly pluginsDir: string;
	private readonly registryFile: string;
	private readonly onChanged: () => void;
	private readonly sessionsFactory: (pluginId: string) => PluginSessionsFacade;
	private readonly projectsFactory: (
		pluginId: string,
		permissions: ReadonlySet<string>,
	) => PluginProjectsFacade;
	private readonly terminalsFactory: (
		pluginId: string,
		permissions: ReadonlySet<string>,
	) => PluginTerminalsFacade;
	private readonly automationsFactory: (
		pluginId: string,
		permissions: ReadonlySet<string>,
	) => PluginAutomationsFacade;
	private readonly hostFactory: (
		pluginId: string,
		permissions: ReadonlySet<string>,
	) => PluginHostUtilityFacade;
	private readonly plugins = new Map<string, LoadedPlugin>();
	private readonly runtimes = new Map<string, PluginMainThreadRuntime>();
	private readonly worker: PluginWorkerSupervisor;
	private readonly fetchImpl: typeof fetch;
	private readonly acpRuntime: AcpAgentRuntime | undefined;
	private readonly onAgentUnregistered: ((agentId: string) => void) | undefined;
	/** 已动态注册的 ACP 后端归属表：`agentId -> pluginId` */
	private readonly agentOwners = new Map<string, string>();
	/** 进行中的 ACP 登录会话归属表：`loginId -> pluginId` */
	private readonly loginOwners = new Map<string, string>();
	private started = false;
	private loadSeq = 0;

	constructor(options: PluginHostOptions) {
		this.pluginsDir = resolve(options.pluginsDir);
		this.registryFile = join(this.pluginsDir, REGISTRY_FILENAME);
		this.onChanged = options.onChanged;
		this.sessionsFactory = options.sessionsFactory ?? (() => options.sessions ?? NOOP_SESSIONS);
		this.projectsFactory = options.projectsFactory ?? (() => NOOP_PROJECTS_FACADE);
		this.terminalsFactory = options.terminalsFactory ?? (() => NOOP_TERMINALS_FACADE);
		this.automationsFactory = options.automationsFactory ?? (() => NOOP_AUTOMATIONS_FACADE);
		this.hostFactory =
			options.hostFactory ??
			((pluginId, permissions) =>
				options.acpRuntime !== undefined
					? createPluginHostUtilityFacade(pluginId, permissions, { acpRuntime: options.acpRuntime })
					: NOOP_HOST_FACADE);
		this.acpRuntime = options.acpRuntime;
		this.onAgentUnregistered = options.onAgentUnregistered;
		this.fetchImpl = options.fetchImpl ?? fetch;

		const bridgeCallbacks: WorkerBridgeCallbacks = {
			getPlugin: (id) => this.plugins.get(id),
			getRuntime: (id) => this.runtimes.get(id),
			sanitizeToolName: sanitizeMcpSegment,
			invokeWorkerMcpTool: (pluginId, toolName, args) =>
				this.worker.request("worker.invokeMcpTool", { pluginId, name: toolName, args }),
			registerAgentProvider: (pluginId, meta) => this.registerWorkerAgentProvider(pluginId, meta),
			unregisterAgentProvider: (pluginId, agentId) => this.unregisterWorkerAgentProvider(pluginId, agentId),
			emitSessionFrame: (subId, frame) => this.worker.emit("session.frame", { subId, frame }),
			onChanged: () => this.onChanged(),
		};

		this.worker = new PluginWorkerSupervisor({
			...options.workerOptions,
			onHostRequest: (method, params) => dispatchWorkerHostRequest(method, params, bridgeCallbacks),
			onHostEvent: (event, payload) => dispatchWorkerHostEvent(event, payload, bridgeCallbacks),
			onCrashed: () => {
				for (const [id, state] of this.plugins.entries()) {
					if (!state.active) {
						continue;
					}
					this.cleanupPluginRuntime(id, state);
					state.active = false;
				}
				this.onChanged();
			},
			onRestarted: async () => {
				for (const [id, state] of this.plugins.entries()) {
					if (state.entry.enabled && state.manifest?.entry !== undefined) {
						await this.loadEntry(id, state.entry, state);
					}
				}
				this.onChanged();
			},
			onCircuitTripped: (reason) => {
				for (const [id, state] of this.plugins.entries()) {
					if (state.entry.enabled && state.manifest?.entry !== undefined) {
						this.cleanupPluginRuntime(id, state);
						state.active = false;
						state.error = reason;
					}
				}
				this.onChanged();
			},
		});
	}

	/** 返回 Plugin Host 子进程的健康与状态快照。 */
	getWorkerStatus(): PluginWorkerStatus {
		return this.worker.getStatus();
	}

	/** 启动：加载注册表、自动发现托管目录中的插件并激活已启用项。 */
	async start(): Promise<void> {
		if (this.started) {
			return;
		}
		this.started = true;
		await mkdir(this.pluginsDir, { recursive: true });
		const registry = await loadRegistryFile(this.registryFile);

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

	/** 关闭：依次停用所有已激活的插件后端并优雅退出 Plugin Host 子进程。 */
	async close(): Promise<void> {
		for (const [id, state] of this.plugins) {
			await this.deactivateState(id, state);
		}
		await this.worker.close();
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

	/** 从本地目录、GitHub 仓库、归档包 URL 或 Git 地址安装插件并立即激活。 */
	async installPlugin(rawSource: string): Promise<{ plugin: PluginSummary; plugins: PluginSummary[] }> {
		await mkdir(this.pluginsDir, { recursive: true });
		const staged = await installPluginFromSource(this.installCallbacks(), rawSource);
		const installedCommit = staged.normalizedSource.startsWith("git:")
			? await readGitHeadCommit(staged.installPath)
			: undefined;
		const manifest = await readManifestFromDir(staged.installPath);
		const entry: RegistryEntry = {
			source: staged.normalizedSource,
			installPath: staged.installPath,
			managed: staged.managed,
			...(installedCommit === undefined ? {} : { commit: installedCommit }),
			...(staged.releaseTag === undefined ? {} : { releaseTag: staged.releaseTag }),
			enabled: true,
			pinned: manifest.pages.some((page) => page.sidebarDefault === true),
			installedAt: Date.now(),
		};
		await this.loadEntry(staged.pluginId, entry);
		await this.saveRegistry();
		this.onChanged();
		const loaded = this.requirePlugin(staged.pluginId);
		return { plugin: toSummary(staged.pluginId, loaded), plugins: this.listPlugins() };
	}

	/**
	 * 并发检测全部 GitHub Release 与 Git 托管插件是否存在远端新版本。
	 *
	 * 单条探测失败或超时安静跳过，不影响其他插件与主机运行。
	 */
	async checkPluginUpdates(): Promise<PluginSummary[]> {
		const changed = await checkRemotePluginUpdates(this.installCallbacks());
		if (changed) {
			await this.saveRegistry();
			this.onChanged();
		}
		return this.listPlugins();
	}

	/** 更新指定插件或批量更新全部存在新版本的 GitHub Release / Git 托管插件。 */
	async updatePlugin(
		pluginId?: string,
	): Promise<{ plugin?: PluginSummary; plugins: PluginSummary[]; updatedIds: string[] }> {
		const callbacks = this.installCallbacks();
		if (pluginId !== undefined) {
			const updated = await updateSinglePlugin(callbacks, pluginId);
			return { plugin: updated, plugins: this.listPlugins(), updatedIds: [pluginId] };
		}
		await this.checkPluginUpdates();
		const updatedIds = await updateAllOutdatedPlugins(callbacks);
		return { plugins: this.listPlugins(), updatedIds };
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

	/** 调用已启用插件在子进程中注册的 RPC 处理器。 */
	async invokePluginRpc(pluginId: string, method: string, params: unknown): Promise<unknown> {
		const state = this.requirePlugin(pluginId);
		if (!state.entry.enabled || state.error !== undefined || !state.active) {
			throw new PluginHostError(`Plugin '${pluginId}' is not active`);
		}
		try {
			return await this.worker.request("worker.invokeRpc", { pluginId, method, params });
		} catch (error) {
			throw new PluginHostError(errorText(error));
		}
	}

	private installCallbacks(): PluginInstallCallbacks {
		return {
			pluginsDir: this.pluginsDir,
			plugins: this.plugins,
			fetchImpl: this.fetchImpl,
			deactivateState: (id, state) => this.deactivateState(id, state),
			loadEntry: (id, entry, preserveMetaFrom) => this.loadEntry(id, entry, preserveMetaFrom),
			saveRegistry: () => this.saveRegistry(),
			onChanged: this.onChanged,
			requirePlugin: (id) => this.requirePlugin(id),
		};
	}

	/** 列出全部活跃且至少注册了一个 MCP 工具的插件独立 MCP 服务器描述。 */
	listMcpServers(): PluginMcpServerDescriptor[] {
		const servers: PluginMcpServerDescriptor[] = [];
		for (const [pluginId, state] of this.plugins.entries()) {
			if (!state.active || state.mcpTools.size === 0) {
				continue;
			}
			servers.push({
				pluginId,
				version: state.manifest?.version ?? "0.0.0",
				description:
					state.manifest?.description && state.manifest.description.length > 0
						? state.manifest.description
						: `MCP tools provided by plugin "${pluginId}".`,
				tools: [...state.mcpTools.values()],
			});
		}
		return servers;
	}

	/** 按插件 ID 获取单个活跃插件的独立 MCP 服务器描述。 */
	getPluginMcpServer(pluginId: string): PluginMcpServerDescriptor | undefined {
		const state = this.plugins.get(pluginId);
		if (state === undefined || !state.active || state.mcpTools.size === 0) {
			return undefined;
		}
		return {
			pluginId,
			version: state.manifest?.version ?? "0.0.0",
			description:
				state.manifest?.description && state.manifest.description.length > 0
					? state.manifest.description
					: `MCP tools provided by plugin "${pluginId}".`,
			tools: [...state.mcpTools.values()],
		};
	}

	/** 列出指定插件当前已注册的 MCP 工具名列表。 */
	listPluginMcpToolNames(pluginId: string): string[] {
		const state = this.plugins.get(pluginId);
		if (state === undefined || !state.active) {
			return [];
		}
		return [...state.mcpTools.keys()];
	}

	private requirePlugin(pluginId: string): LoadedPlugin {
		const state = this.plugins.get(pluginId);
		if (state === undefined) {
			throw new PluginHostError(`Plugin not found: ${pluginId}`);
		}
		return state;
	}

	private async loadEntry(id: string, entry: RegistryEntry, preserveMetaFrom?: LoadedPlugin): Promise<void> {
		const state: LoadedPlugin = {
			entry,
			...(preserveMetaFrom?.badge === undefined ? {} : { badge: preserveMetaFrom.badge }),
			...(preserveMetaFrom?.latestCommit === undefined
				? {}
				: { latestCommit: preserveMetaFrom.latestCommit }),
			...(preserveMetaFrom?.latestVersion === undefined
				? {}
				: { latestVersion: preserveMetaFrom.latestVersion }),
			...(preserveMetaFrom?.updateAvailable === undefined
				? {}
				: { updateAvailable: preserveMetaFrom.updateAvailable }),
			active: false,
			rpcHandlers: new Map(),
			mcpTools: new Map(),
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
			// 包一层托管清理：插件停用、卸载或子进程崩溃时自动退订未手动释放的会话监听与租约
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
			const permissions = new Set(manifest.permissions);
			const runtime: PluginMainThreadRuntime = {
				secrets: createSecretStore(secretsPath),
				sessions: trackedSessions,
				acp: createPluginAcpFacade(id, state, {
					acpRuntime: this.acpRuntime,
					agentOwners: this.agentOwners,
					loginOwners: this.loginOwners,
					onAgentUnregistered: this.onAgentUnregistered,
					onChanged: this.onChanged,
				}),
				projects: this.projectsFactory(id, permissions),
				terminals: this.terminalsFactory(id, permissions),
				automations: this.automationsFactory(id, permissions),
				host: this.hostFactory(id, permissions),
				subscriptions: new Map(),
				holds: new Map(),
				acpDisposers: new Map(),
				agentSessionListeners: new Map(),
			};
			this.runtimes.set(id, runtime);
			await this.worker.request("worker.loadPlugin", {
				pluginId: id,
				entryPath,
				dataDir,
				loadSeq: ++this.loadSeq,
			});
			state.active = true;
		} catch (error) {
			state.active = false;
			this.cleanupPluginRuntime(id, state);
			state.error = errorText(error);
			errorLog("plugins", `Failed to load plugin '${id}'`, error);
		}
	}

	private cleanupPluginRuntime(id: string, state: LoadedPlugin): void {
		const rt = this.runtimes.get(id);
		this.runtimes.delete(id);
		if (rt !== undefined) {
			for (const unsub of rt.subscriptions.values()) {
				try {
					unsub();
				} catch {
					// 忽略退订清理异常
				}
			}
			rt.subscriptions.clear();
			for (const release of rt.holds.values()) {
				try {
					release();
				} catch {
					// 忽略租约释放异常
				}
			}
			rt.holds.clear();
			rt.acpDisposers.clear();
			rt.agentSessionListeners.clear();
		}
		state.rpcHandlers.clear();
		state.mcpTools.clear();
		this.runCleanups(id, state);
	}

	private runCleanups(id: string, state: LoadedPlugin): void {
		// 兜底释放插件未主动归还的订阅、会话租约、登录会话与动态注册的 ACP 后端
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
		const wasActive = state.active;
		state.active = false;
		if (wasActive && this.worker.getStatus().state === "ready") {
			try {
				await this.worker.request("worker.deactivatePlugin", { pluginId: id }, 5_000);
			} catch (error) {
				warnLog("plugins", `Plugin '${id}' worker deactivate failed`, { error });
			}
		}
		this.cleanupPluginRuntime(id, state);
	}

	private registerWorkerAgentProvider(pluginId: string, meta: ExternalAgentProviderMeta): () => void {
		const runtime = this.acpRuntime;
		const state = this.plugins.get(pluginId);
		if (runtime === undefined || state === undefined) {
			throw new PluginHostError("Agent runtime is not configured on this host");
		}
		const agentId = typeof meta.id === "string" ? meta.id.trim() : "";
		if (agentId.length === 0 || agentId === PI_AGENT_ID) {
			throw new PluginHostError(`Invalid external agent id: ${String(meta.id)}`);
		}
		if (typeof meta.icon !== "string" || !isValidAgentIcon(meta.icon)) {
			throw new PluginHostError(`External agent '${agentId}' requires a valid 'icon'`);
		}
		const existingOwner = this.agentOwners.get(agentId);
		if (existingOwner !== undefined && existingOwner !== pluginId) {
			throw new PluginHostError(`Agent '${agentId}' is already registered by plugin '${existingOwner}'`);
		}

		const provider: ExternalAgentProvider = {
			meta: { ...meta, id: agentId, icon: meta.icon.trim() },
			probe: () => this.worker.request<ExternalAgentProbeResult>("worker.agent.probe", { pluginId, agentId }),
			getDraftConfig: (opts) =>
				this.worker.request<{ mode?: AcpModeState; configOptions: AcpConfigOption[] }>(
					"worker.agent.getDraftConfig",
					{ pluginId, agentId, ...opts },
				),
			loginStart: () =>
				this.worker.request<{ loginId: string; authUrl?: string }>("worker.agent.loginStart", {
					pluginId,
					agentId,
				}),
			loginSubmit: (loginId, code) =>
				this.worker.request<ExternalAgentProbeResult>("worker.agent.loginSubmit", {
					pluginId,
					agentId,
					loginId,
					code,
				}),
			loginCancel: async (loginId) => {
				await this.worker.request("worker.agent.loginCancel", { pluginId, agentId, loginId });
			},
			startSession: async (opts) => {
				const rt = this.runtimes.get(pluginId);
				if (rt === undefined) {
					throw new PluginHostError(`Plugin '${pluginId}' is not active`);
				}
				rt.agentSessionListeners.set(opts.sessionId, opts.onEvent);
				try {
					const started = await this.worker.request<{ externalSessionId?: string }>(
						"worker.agent.startSession",
						{
							pluginId,
							agentId,
							sessionId: opts.sessionId,
							externalSessionId: opts.externalSessionId,
							cwd: opts.cwd,
							name: opts.name,
							automation: opts.automation,
							mcpServers: opts.mcpServers,
						},
					);
					return {
						externalSessionId: started?.externalSessionId,
						prompt: (text, promptOpts) =>
							this.worker.request<PromptDisposition>("worker.agent.prompt", {
								sessionId: opts.sessionId,
								text,
								options: promptOpts,
							}),
						abort: async () => {
							await this.worker.request("worker.agent.abort", { sessionId: opts.sessionId });
						},
						respondUi: (requestId, response) =>
							this.worker.request<boolean>("worker.agent.respondUi", {
								sessionId: opts.sessionId,
								requestId,
								response,
							}),
						setMode: async (modeId) => {
							await this.worker.request("worker.agent.setMode", {
								sessionId: opts.sessionId,
								modeId,
							});
						},
						setConfigOption: async (configId, value) => {
							await this.worker.request("worker.agent.setConfigOption", {
								sessionId: opts.sessionId,
								configId,
								value,
							});
						},
						setModel: (ref, modelOpts) =>
							this.worker.request<ModelInfo>("worker.agent.setModel", {
								sessionId: opts.sessionId,
								ref,
								options: modelOpts,
							}),
						setThinkingLevel: async (level, levelOpts) => {
							await this.worker.request("worker.agent.setThinkingLevel", {
								sessionId: opts.sessionId,
								level,
								options: levelOpts,
							});
						},
						dispose: async () => {
							rt.agentSessionListeners.delete(opts.sessionId);
							if (this.worker.getStatus().state === "ready") {
								await this.worker
									.request("worker.agent.disposeSession", { sessionId: opts.sessionId }, 5_000)
									.catch(() => undefined);
							}
						},
					};
				} catch (error) {
					rt.agentSessionListeners.delete(opts.sessionId);
					throw error;
				}
			},
		};

		const unregister = runtime.registerProvider(provider);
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
			unregister();
			this.onChanged();
		};
		state.cleanups.add(dispose);
		this.onChanged();
		return dispose;
	}

	private unregisterWorkerAgentProvider(pluginId: string, agentId: string): void {
		if (this.agentOwners.get(agentId) !== pluginId) {
			return;
		}
		this.agentOwners.delete(agentId);
		try {
			this.onAgentUnregistered?.(agentId);
		} catch (error) {
			warnLog("plugins", `onAgentUnregistered failed for '${agentId}'`, { error });
		}
		this.onChanged();
	}

	private async saveRegistry(): Promise<void> {
		await saveRegistryFile(this.registryFile, this.plugins);
	}
}
