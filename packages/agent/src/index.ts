/**
 * 对外出口。
 *
 * 只放出 PiAgent、PiAgentFactory 与 facet 自有类型，pi SDK 的类型不外露。
 */
export type { AcpAgentOptions, AcpTransportTarget } from "./acp/acp-agent.ts";
export { AcpAgent, formatAcpInitFailure } from "./acp/acp-agent.ts";
export type {
	AcpAgentAdapter,
	AcpAuthConfig,
	AcpFullAccessConfig,
	AcpToolUpdateNormalization,
} from "./acp/acp-events.ts";
export type { AgentHandshakeProbe, CommandPathFallback, CommandProbeEnv } from "./acp/acp-registry.ts";
export {
	ACP_REGISTRY_ENV,
	ACP_REGISTRY_FILENAME,
	AcpRegistryStore,
	BUILTIN_ACP_PROFILES,
	inspectAcpAvailability,
	mergeAcpProfiles,
	normalizeAcpProfile,
	resolveCommandPath,
} from "./acp/acp-registry.ts";
export type { AcpAgentRuntimeOptions } from "./acp/acp-runtime.ts";
export { AcpAgentRuntime } from "./acp/acp-runtime.ts";
export type { AcpSessionRecord } from "./acp/acp-session-index.ts";
export { AcpSessionIndex } from "./acp/acp-session-index.ts";
export type { ManagedAgent } from "./agent-contract.ts";
export { writeFileAtomic } from "./atomic-write.ts";
export type { BuiltinMcpPreferences, BuiltinMcpServerRegistration } from "./builtin-mcp.ts";
export type {
	ExternalAgentEvent,
	ExternalAgentProbeResult,
	ExternalAgentProvider,
	ExternalAgentProviderMeta,
	ExternalAgentSessionBridge,
	RemoteExternalAgentOptions,
} from "./external-agent-provider.ts";
export { RemoteExternalAgent } from "./external-agent-provider.ts";
export type { CustomModelEntry, CustomProviderEntry } from "./model-config-store.ts";
export { InvalidProviderError } from "./model-config-store.ts";
export type { PageWindow } from "./paging.ts";
export { pageOf } from "./paging.ts";
export {
	DEFAULT_AGENT_DIR,
	DEFAULT_FACET_HOME,
	DEV_AGENT_DIR,
	DEV_FACET_HOME,
	expandPath,
	resolveFacetHome,
} from "./paths.ts";
export { cloneAgentBranchEntries, cloneContextEntries, FACET_COMMANDS, PiAgent } from "./pi-agent.ts";
export { listSessionFiles, normalizeProjectPath } from "./projects.ts";
export type {
	ProviderLoginListener,
	ProviderLoginRuntime,
	ProviderLoginStart,
	ProviderLoginUpdate,
} from "./provider-login.ts";
export { ProviderLoginBusyError, ProviderLoginService } from "./provider-login.ts";
export type {
	ForkPiAgentOptions,
	InMemoryPiAgentOptions,
	OpenPiAgentOptions,
	PiAgentFactoryOptions,
	PiAgentLaunchOptions,
} from "./runtime.ts";
export { PiAgentFactory } from "./runtime.ts";
export { SessionCatalog } from "./session-catalog.ts";
export type { SessionNameCompletionInput } from "./session-name.ts";
export { renamePersistedSession } from "./session-rename.ts";
export type { SessionFileHeader, SessionFileStats } from "./session-scan.ts";
export {
	readFirstUserMessage,
	readRecentUserMessages,
	readSessionHeader,
	readSessionName,
	readSessionSummary,
	statSessionFile,
} from "./session-scan.ts";
export type { SystemContextListener, SystemContextScope } from "./system-context.ts";
export { matchesSystemContextScope, sameStringSet } from "./system-context.ts";
export type { ThinkingLevelMap, ThinkingLevelMapValue } from "./thinking-levels.ts";
export {
	DEFAULT_THINKING_LEVEL,
	hasThinking,
	levelsFromMap,
	levelsToMap,
	normalizeLevels,
	THINKING_LEVELS,
} from "./thinking-levels.ts";
export type { CompiledTurn, CompileTurnInput, ImageIdentity, TurnContextBudget } from "./turn-context.ts";
export {
	compileTurnContext,
	DEFAULT_TURN_CONTEXT_BUDGET,
	extractImageIdentities,
	stripImageIdentity,
	stripTurnContextEnvelope,
} from "./turn-context.ts";
export type * from "./types.ts";
export type {
	CatalogIndex,
	CatalogModel,
	FetchUpstreamModelsOptions,
	FetchUpstreamModelsResult,
} from "./upstream-models.ts";
export {
	buildCatalogIndex,
	catalogLookupKeys,
	enrichUpstreamModels,
	fetchUpstreamModels,
	looksLikeModelList,
	modelListCandidates,
	parseUpstreamModels,
} from "./upstream-models.ts";
