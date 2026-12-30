/**
 * 构建期契约：请求参数与派发动作的 Schema。
 *
 * 这张表只在构建期使用：`typebox` 是本包的 devDependency，任何运行时产物里都不能出现它。
 * `scripts/gen-checks.mjs` 读这张表，用 TypeBox 的代码生成器把每个 Schema 编译成自包含的
 * 校验函数，写进 `src/generated/checks.ts`；运行时的网关只看生成物与 `contract.ts` 的类型。
 *
 * 约定：
 *
 * - 不写 `pattern` 与 `format`：TypeBox 会把它们编译成外部变量（`External[i].test`），摘不掉，
 *   通道格式这类约束交给处理器用 `parseChannel` 这一类函数判断。
 * - 不关 `additionalProperties`：端点历来忽略多余字段，收紧会拒掉老端点发来的未知键。
 * - 深层的领域结构用 `Unsafe<T>` 包住：这些类型本身由产出方保证，端点只做浅层形状检查，
 *   与重构前的手工校验一致。
 */

import type { TSchema } from "typebox";
import { Type, Unsafe } from "typebox";
import {
	AUTOMATION_MAX_CONCURRENT_LIMIT,
	AUTOMATION_MIN_CONCURRENT,
	type AutomationDraft,
} from "../automation.ts";
import type { Channel } from "../channel.ts";
import type { AuthTier } from "../contract.ts";
import type { McpOverridePatch, McpServerConfig } from "../mcp.ts";
import type { FacetSettings } from "../settings.ts";

/** 一条请求方法的构建期描述。 */
export interface RequestSchemaEntry {
	/** 调用这个方法需要的权限档 */
	readonly auth: AuthTier;
	/** 参数的 Schema */
	readonly params: TSchema;
	/** 这些顶层字段必须是非空字符串；重构前由 `requiredString` 把关 */
	readonly nonEmpty?: readonly string[];
}

/** 一条客户端可派发动作的构建期描述。 */
export interface DispatchSchemaEntry {
	/** 需要的权限档 */
	readonly auth: AuthTier;
	/** 整条动作的 Schema，含 `type` 字段 */
	readonly action: TSchema;
	/** 这些顶层字段必须是非空字符串 */
	readonly nonEmpty?: readonly string[];
	/** TypeBox 校验之后追加的具名守卫（从 `../context.ts` 导入） */
	readonly extraGuard?: string;
}

/** 标识类字段：重构前的 `requiredString` 拒绝空串，这里保持一致。 */
const Id = Type.String();
const SessionFile = Id;
const SessionId = Id;
const Cwd = Id;
const Path = Id;

/** 思考档位，与 `ThinkingLevel` 同一组取值。 */
const ThinkingLevel = Type.Union([
	Type.Literal("off"),
	Type.Literal("minimal"),
	Type.Literal("low"),
	Type.Literal("medium"),
	Type.Literal("high"),
	Type.Literal("xhigh"),
	Type.Literal("max"),
]);

/** 变更比较基准，与 `GitDiffScope` 同一组取值。 */
const GitDiffScopeSchema = Type.Optional(Type.Union([Type.Literal("uncommitted"), Type.Literal("branch")]));

const McpScopeSchema = Type.Union([Type.Literal("global"), Type.Literal("project")]);
const McpExposureSchema = Type.Union([
	Type.Literal("codemode"),
	Type.Literal("deferred"),
	Type.Literal("direct"),
	Type.Literal("hidden"),
]);
const McpServerConfigSchema = Unsafe<McpServerConfig>(
	Type.Object({
		type: Type.Optional(
			Type.Union([Type.Literal("stdio"), Type.Literal("http"), Type.Literal("streamable-http")]),
		),
		command: Type.Optional(Type.String()),
		args: Type.Optional(Type.Array(Type.String())),
		env: Type.Optional(Type.Object({})),
		cwd: Type.Optional(Type.String()),
		url: Type.Optional(Type.String()),
		headers: Type.Optional(Type.Object({})),
		oauth: Type.Optional(Type.Object({})),
		auth: Type.Optional(Type.Object({})),
		enabled: Type.Optional(Type.Boolean()),
		timeout: Type.Optional(Type.Number()),
		description: Type.Optional(Type.String()),
		exposure: Type.Optional(McpExposureSchema),
		toolExposure: Type.Optional(Type.Object({})),
	}),
);
const McpOverridePatchSchema = Unsafe<McpOverridePatch>(
	Type.Object({
		enabled: Type.Optional(Type.Boolean()),
		exposure: Type.Optional(McpExposureSchema),
		toolExposure: Type.Optional(Type.Object({})),
	}),
);

/** 输入模态，与 `InputModality` 同一组取值。 */
const InputModality = Type.Union([Type.Literal("text"), Type.Literal("image")]);

/** 运行中投递方式，与 `StreamingBehavior` 同一组取值。 */
const StreamingBehaviorSchema = Type.Union([Type.Literal("steer"), Type.Literal("followUp")]);

/** 模型定位键。 */
const ModelRef = Type.Object({ provider: Id, id: Id });

/** 自动化任务草稿的本地事件触发源。 */
const AutomationEventTriggerSchema = Type.Union([
	Type.Object({ kind: Type.Literal("git-commit") }),
	Type.Object({ kind: Type.Literal("file-change"), path: Type.Optional(Type.String()) }),
	Type.Object({ kind: Type.Literal("command-failed"), command: Type.String() }),
]);

/** 自动化任务草稿：日程的 rrule 与 dtstart 由处理器再做语义校验（表达式子集、cwd 是否存在）。 */
const AutomationDraftSchema = Unsafe<AutomationDraft>(
	Type.Object({
		id: Type.Optional(Id),
		name: Type.String(),
		prompt: Type.String(),
		rrule: Type.String(),
		dtstart: Type.Number(),
		enabled: Type.Boolean(),
		cwd: Type.String(),
		precheckCommand: Type.Optional(Type.String()),
		reuseSession: Type.Optional(Type.Boolean()),
		worktree: Type.Optional(Type.Boolean()),
		event: Type.Optional(AutomationEventTriggerSchema),
		agentId: Type.Optional(Id),
		model: Type.Optional(ModelRef),
		thinkingLevel: Type.Optional(ThinkingLevel),
	}),
);

/**
 * 结构化上下文引用的 Schema，与 `../context.ts` 的 `ContextRef` 一一对应。
 *
 * 每种 `kind` 一个成员，字段与对应的接口逐项对齐：这些条目来自客户端，是入站数据，所以要
 * 逐项校验形状，不能像 `in` 方向的领域结构那样整块 `Unsafe`。
 * 跨引用（`imageId` 指向哪张图、`quote` 指向哪条引文）不在这里查，留给处理器。
 */
const ContextRefPlacementSchema = Type.Optional(Type.Union([Type.Literal("chip"), Type.Literal("inline")]));

const ContextRefSchema = Type.Union([
	Type.Object({
		kind: Type.Literal("file"),
		id: Type.Optional(Id),
		placement: ContextRefPlacementSchema,
		path: Path,
		start: Type.Optional(Type.Number()),
		end: Type.Optional(Type.Number()),
		symbol: Type.Optional(Type.String()),
	}),
	Type.Object({
		kind: Type.Literal("file-comment"),
		id: Type.Optional(Id),
		placement: ContextRefPlacementSchema,
		path: Path,
		start: Type.Optional(Type.Number()),
		end: Type.Optional(Type.Number()),
		body: Type.String(),
	}),
	Type.Object({
		kind: Type.Literal("quote"),
		id: Id,
		placement: ContextRefPlacementSchema,
		source: Type.Union([
			Type.Literal("message"),
			Type.Literal("terminal"),
			Type.Literal("file"),
			Type.Literal("browser"),
		]),
		ref: Type.Optional(Type.String()),
		label: Type.Optional(Type.String()),
		text: Type.String(),
		body: Type.Optional(Type.String()),
	}),
	Type.Object({
		kind: Type.Literal("note"),
		id: Type.Optional(Id),
		placement: ContextRefPlacementSchema,
		origin: Type.String(),
		label: Type.String(),
		subject: Type.String(),
		href: Type.Optional(Type.String()),
		body: Type.Optional(Type.String()),
	}),
]);

/** 随一条消息发送的结构化上下文引用。条数上限是入站保护，模型的预算由主机侧控制。 */
const ContextRefsSchema = Type.Optional(Type.Array(ContextRefSchema, { maxItems: 64 }));

/** 正文字符串里的内联引用偏移表。精确边界和单调不重叠约束交由 `hasValidContextIdentities` 校验。 */
const TextMentionSchema = Type.Object({
	start: Type.Number(),
	end: Type.Number(),
	refId: Id,
});

const TextMentionsSchema = Type.Optional(Type.Array(TextMentionSchema, { maxItems: 256 }));

/** 会话里的定位参数，五个会话命令共用同一组字段。 */
/**
 * 没有参数的方法。
 *
 * `Type.Record(String, Never)` 会编译成外部变量，`Type.Object({})` 的静态类型又不是
 * `Record<string, never>`，所以用 `Unsafe` 把两者对齐：运行时只认「是个对象」。
 */
const NoParams = Unsafe<Record<string, never>>(Type.Object({}));

/**
 * 方法名到参数 Schema 与权限档的表。
 *
 * 权限档沿用端点一直以来的三档：`public` 谁都能调，`write` 只读连接不能调，`admin` 只有能改
 * 主机配置的连接能调。这里不再另设一层「浏览器入口」判断，那一条由网关按 `canManage` 决定。
 */
export const REQUEST_SCHEMAS = {
	respondUi: {
		auth: "write",
		params: Type.Object({
			sessionId: SessionId,
			requestId: Id,
			response: Type.Union([
				Type.Object({ kind: Type.Literal("cancel") }),
				Type.Object({ kind: Type.Literal("select"), value: Type.String() }),
				Type.Object({ kind: Type.Literal("confirm"), confirmed: Type.Boolean() }),
				Type.Object({ kind: Type.Literal("input"), value: Type.String() }),
				Type.Object({ kind: Type.Literal("editor"), value: Type.String() }),
				Type.Object({
					kind: Type.Literal("form"),
					answers: Type.Array(
						Type.Object({
							id: Id,
							selections: Type.Array(Type.String()),
							custom: Type.Optional(Type.String()),
							comment: Type.Optional(Type.String()),
						}),
					),
				}),
			]),
		}),
		nonEmpty: ["sessionId", "requestId"],
	},
	listSessions: {
		auth: "public",
		params: Type.Object({
			cwd: Type.Optional(Cwd),
			agentId: Type.Optional(Id),
			scope: Type.Optional(Type.Union([Type.Literal("workspace"), Type.Literal("archived")])),
		}),
	},
	listCommands: {
		auth: "public",
		params: Type.Object({ sessionId: SessionId }),
		nonEmpty: ["sessionId"],
	},
	busySessions: { auth: "public", params: NoParams },
	createSession: {
		auth: "write",
		params: Type.Object({
			cwd: Type.Optional(Cwd),
			worktree: Type.Optional(Type.Object({ baseRef: Type.Optional(Type.String()) })),
			agentId: Type.Optional(Id),
			model: Type.Optional(ModelRef),
			thinkingLevel: Type.Optional(ThinkingLevel),
			tools: Type.Optional(Type.Array(Type.String())),
			excludeTools: Type.Optional(Type.Array(Type.String())),
			name: Type.Optional(Type.String()),
		}),
	},
	openSession: {
		auth: "public",
		params: Type.Object({ sessionFile: SessionFile, cwd: Type.Optional(Cwd) }),
		nonEmpty: ["sessionFile"],
	},
	forkSession: {
		auth: "write",
		params: Type.Object({
			sessionFile: SessionFile,
			beforeEntryId: Type.Optional(Type.String()),
			cwd: Type.Optional(Cwd),
		}),
		nonEmpty: ["sessionFile"],
	},
	createSideSession: {
		auth: "write",
		params: Type.Object({
			fromSessionId: SessionId,
			model: Type.Optional(ModelRef),
			thinkingLevel: Type.Optional(ThinkingLevel),
			forceNew: Type.Optional(Type.Boolean()),
		}),
		nonEmpty: ["fromSessionId"],
	},
	releaseSession: {
		auth: "write",
		params: Type.Object({ sessionId: SessionId }),
		nonEmpty: ["sessionId"],
	},
	reloadSession: {
		auth: "write",
		params: Type.Object({ sessionId: SessionId }),
		nonEmpty: ["sessionId"],
	},
	snapshot: {
		auth: "public",
		params: Type.Object({ sessionId: SessionId }),
		nonEmpty: ["sessionId"],
	},
	contextDetails: {
		auth: "public",
		params: Type.Object({ sessionId: SessionId }),
		nonEmpty: ["sessionId"],
	},
	entries: {
		auth: "public",
		params: Type.Object({
			sessionId: SessionId,
			cursor: Type.Optional(Type.String()),
			limit: Type.Optional(Type.Number()),
			direction: Type.Optional(Type.Union([Type.Literal("older"), Type.Literal("newer")])),
		}),
		nonEmpty: ["sessionId"],
	},
	entriesWindow: {
		auth: "public",
		params: Type.Object({
			sessionId: SessionId,
			anchorEntryId: Id,
			before: Type.Optional(Type.Number()),
			after: Type.Optional(Type.Number()),
		}),
		nonEmpty: ["sessionId", "anchorEntryId"],
	},
	sessionOutline: {
		auth: "public",
		params: Type.Object({ sessionId: SessionId }),
		nonEmpty: ["sessionId"],
	},
	entriesAfter: {
		auth: "public",
		params: Type.Object({ sessionId: SessionId, afterEntryId: Type.Optional(Type.String()) }),
		nonEmpty: ["sessionId"],
	},
	subscribe: {
		auth: "public",
		params: Type.Object({ channel: Unsafe<Channel>(Type.String()), since: Type.Optional(Type.Number()) }),
	},
	unsubscribe: {
		auth: "public",
		params: Type.Object({ channel: Unsafe<Channel>(Type.String()) }),
	},
	models: {
		auth: "public",
		params: Type.Object({ providerId: Type.Optional(Type.String()) }),
	},
	availableModels: { auth: "public", params: NoParams },
	providers: { auth: "public", params: NoParams },
	listDirectory: {
		auth: "public",
		params: Type.Object({ cwd: Cwd, path: Path }),
		nonEmpty: ["cwd"],
	},
	readFile: {
		auth: "public",
		params: Type.Object({ cwd: Cwd, path: Path }),
		nonEmpty: ["cwd", "path"],
	},
	writeFile: {
		auth: "write",
		params: Type.Object({
			cwd: Cwd,
			path: Path,
			content: Type.String(),
			expectedRevision: Id,
		}),
		nonEmpty: ["cwd", "path", "expectedRevision"],
	},
	gitStatus: {
		auth: "public",
		// force 跳过主机侧的冷却窗口：界面重新聚焦或用户明说要刷新时才用
		params: Type.Object({ cwd: Cwd, force: Type.Optional(Type.Boolean()), scope: GitDiffScopeSchema }),
		nonEmpty: ["cwd"],
	},
	gitDiff: {
		auth: "public",
		params: Type.Object({
			cwd: Cwd,
			path: Path,
			untracked: Type.Optional(Type.Boolean()),
			scope: GitDiffScopeSchema,
		}),
		nonEmpty: ["cwd", "path"],
	},
	gitCreateCommit: {
		auth: "write",
		params: Type.Object({ cwd: Cwd, message: Type.String(), includeUnstaged: Type.Boolean() }),
		nonEmpty: ["cwd", "message"],
	},
	gitAmendCommit: {
		auth: "write",
		params: Type.Object({ cwd: Cwd }),
		nonEmpty: ["cwd"],
	},
	gitPush: {
		auth: "write",
		params: Type.Object({ cwd: Cwd }),
		nonEmpty: ["cwd"],
	},
	gitBranches: {
		auth: "public",
		params: Type.Object({ cwd: Cwd }),
		nonEmpty: ["cwd"],
	},
	gitCheckout: {
		auth: "write",
		params: Type.Object({ cwd: Cwd, branch: Id }),
		nonEmpty: ["cwd", "branch"],
	},
	gitCommits: {
		auth: "public",
		// force 与 gitStatus 一致：跳过主机侧的冷却窗口；limit / skip 是图谱的分页参数
		params: Type.Object({
			cwd: Cwd,
			force: Type.Optional(Type.Boolean()),
			limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 500 })),
			skip: Type.Optional(Type.Integer({ minimum: 0 })),
		}),
		nonEmpty: ["cwd"],
	},
	gitCommit: { auth: "public", params: Type.Object({ cwd: Cwd, sha: Id }), nonEmpty: ["cwd", "sha"] },
	gitCommitDiff: {
		auth: "public",
		params: Type.Object({ cwd: Cwd, sha: Id, path: Path, oldPath: Type.Optional(Path) }),
		nonEmpty: ["cwd", "sha", "path"],
	},
	revealPath: {
		auth: "admin",
		params: Type.Object({ path: Path }),
		nonEmpty: ["path"],
	},
	pinSession: {
		auth: "write",
		params: Type.Object({ sessionFile: SessionFile, pinned: Type.Boolean() }),
		nonEmpty: ["sessionFile"],
	},
	settleSession: {
		auth: "write",
		params: Type.Object({ sessionFile: SessionFile }),
		nonEmpty: ["sessionFile"],
	},
	unsettleSession: {
		auth: "write",
		params: Type.Object({ sessionFile: SessionFile }),
		nonEmpty: ["sessionFile"],
	},
	archiveSession: {
		auth: "write",
		params: Type.Object({ sessionFile: SessionFile }),
		nonEmpty: ["sessionFile"],
	},
	unarchiveSession: {
		auth: "write",
		params: Type.Object({ sessionFile: SessionFile }),
		nonEmpty: ["sessionFile"],
	},
	renameSession: {
		auth: "write",
		params: Type.Object({ sessionFile: SessionFile, name: Type.Optional(Type.String()) }),
		nonEmpty: ["sessionFile"],
	},
	autoRenameSession: {
		auth: "write",
		params: Type.Object({ sessionFile: SessionFile }),
		nonEmpty: ["sessionFile"],
	},
	deleteSession: {
		auth: "write",
		params: Type.Object({ sessionFile: SessionFile }),
		nonEmpty: ["sessionFile"],
	},
	markSessionsSeen: {
		auth: "public",
		params: Type.Object({ sessionFiles: Type.Array(SessionFile) }),
	},
	listProjects: { auth: "public", params: NoParams },
	addProject: {
		auth: "write",
		params: Type.Object({ cwd: Cwd, name: Type.Optional(Type.String()) }),
		nonEmpty: ["cwd"],
	},
	renameProject: {
		auth: "write",
		params: Type.Object({ path: Path, name: Type.Optional(Type.String()) }),
		nonEmpty: ["path"],
	},
	removeProject: {
		auth: "write",
		params: Type.Object({ path: Path }),
		nonEmpty: ["path"],
	},
	listWorktrees: {
		auth: "public",
		params: Type.Object({ projectPath: Type.Optional(Path) }),
	},
	removeWorktree: {
		auth: "write",
		params: Type.Object({
			path: Path,
			force: Type.Optional(Type.Boolean()),
			deleteBranch: Type.Optional(Type.Boolean()),
		}),
		nonEmpty: ["path"],
	},
	getSettings: { auth: "public", params: NoParams },
	updateSettings: {
		auth: "admin",
		params: Unsafe<{ settings: FacetSettings }>(Type.Object({ settings: Type.Object({}) })),
	},
	getAgentsPrompt: { auth: "public", params: NoParams },
	setAgentsPrompt: {
		auth: "admin",
		params: Type.Object({ content: Type.String() }),
	},
	syncAgentsPromptToPi: {
		auth: "admin",
		params: Type.Object({ content: Type.String() }),
	},
	getAppendPrompt: { auth: "public", params: NoParams },
	setAppendPrompt: {
		auth: "admin",
		params: Type.Object({ content: Type.String() }),
	},
	getRemoteAccess: { auth: "admin", params: NoParams },
	setRemoteAccess: {
		auth: "admin",
		params: Type.Object({
			enabled: Type.Boolean(),
			port: Type.Optional(Type.Integer({ minimum: 1, maximum: 65_535 })),
		}),
	},
	createPairingCode: { auth: "admin", params: NoParams },
	revokePairedDevice: {
		auth: "admin",
		params: Type.Object({ deviceId: Id }),
		nonEmpty: ["deviceId"],
	},
	getAgentDefaults: { auth: "public", params: NoParams },
	setAgentDefaults: {
		auth: "admin",
		// thinkingLevel 传 null 表示清掉这一项，交回模型自己决定；不传则不动
		params: Type.Object({
			model: Type.Optional(ModelRef),
			thinkingLevel: Type.Optional(Type.Union([ThinkingLevel, Type.Null()])),
			autoCompaction: Type.Optional(Type.Boolean()),
		}),
	},
	saveCredential: {
		auth: "admin",
		params: Type.Object({ providerId: Id, apiKey: Id }),
		nonEmpty: ["providerId", "apiKey"],
	},
	deleteCredential: {
		auth: "admin",
		params: Type.Object({ providerId: Id }),
		nonEmpty: ["providerId"],
	},
	// 登录用宿主进程发起：浏览器回调要监听回环地址，而且凭证与刷新都由 pi 在宿主里管
	providerLoginStart: {
		auth: "admin",
		params: Type.Object({
			providerId: Id,
			// 走账号登录还是填 API key；不给按 API key 处理
			authType: Type.Optional(Type.Union([Type.Literal("oauth"), Type.Literal("api_key")])),
		}),
		nonEmpty: ["providerId"],
	},
	// value 为 null 表示这一步不要了（界面上的取消），会连带把整条登录中止
	providerLoginRespond: {
		auth: "admin",
		params: Type.Object({
			loginId: Id,
			promptId: Id,
			value: Type.Union([Type.String(), Type.Null()]),
		}),
		nonEmpty: ["loginId"],
	},
	providerLoginCancel: {
		auth: "admin",
		params: Type.Object({ loginId: Id }),
		nonEmpty: ["loginId"],
	},
	diagnostics: { auth: "admin", params: NoParams },
	testModel: {
		auth: "admin",
		params: Type.Object({ provider: Id, id: Id }),
		nonEmpty: ["provider", "id"],
	},
	listCustomProviders: { auth: "public", params: NoParams },
	// 从上游的 /v1/models 拉一份模型清单，填自定义提供方的模型表；
	// 没带 apiKey 时用该提供方已经存下的密钥，新建的提供方还没存，就靠界面把输入框里的值带过来
	fetchProviderModels: {
		auth: "admin",
		params: Type.Object({
			baseUrl: Type.String(),
			providerId: Type.Optional(Id),
			apiKey: Type.Optional(Type.String()),
			api: Type.Optional(Id),
		}),
		nonEmpty: ["baseUrl"],
	},
	saveCustomProvider: {
		auth: "admin",
		params: Type.Object({
			provider: Type.Object({
				id: Id,
				name: Id,
				baseUrl: Id,
				api: Id,
				models: Type.Array(
					Type.Object({
						id: Id,
						name: Type.Optional(Type.String()),
						// 勾出来的那一组思考档位；空数组与不传都表示这个模型不会思考
						thinkingLevels: Type.Optional(Type.Array(ThinkingLevel)),
						// 模型支持的输入模态；不传表示只收文字（pi 的缺省）
						input: Type.Optional(Type.Array(InputModality)),
						contextWindow: Type.Optional(Type.Number()),
						maxTokens: Type.Optional(Type.Number()),
					}),
				),
			}),
		}),
	},
	removeCustomProvider: {
		auth: "admin",
		params: Type.Object({ providerId: Id }),
		nonEmpty: ["providerId"],
	},
	listAgents: { auth: "public", params: NoParams },
	probeAgent: {
		auth: "admin",
		params: Type.Object({ agentId: Id }),
		nonEmpty: ["agentId"],
	},
	getAcpDraftConfig: {
		auth: "public",
		params: Type.Object({
			agentId: Id,
			cwd: Type.Optional(Cwd),
			configId: Type.Optional(Type.String()),
			configValue: Type.Optional(Type.String()),
		}),
		nonEmpty: ["agentId"],
	},
	acpLoginStart: {
		auth: "admin",
		params: Type.Object({ agentId: Id }),
		nonEmpty: ["agentId"],
	},
	acpLoginSubmit: {
		auth: "admin",
		params: Type.Object({ loginId: Id, code: Type.String() }),
		nonEmpty: ["loginId", "code"],
	},
	acpLoginCancel: {
		auth: "admin",
		params: Type.Object({ loginId: Id }),
		nonEmpty: ["loginId"],
	},
	getMcpConfig: {
		auth: "public",
		params: Type.Object({ cwd: Type.Optional(Cwd) }),
	},
	saveMcpServer: {
		auth: "admin",
		params: Type.Object({
			name: Id,
			config: McpServerConfigSchema,
			scope: Type.Optional(McpScopeSchema),
			cwd: Type.Optional(Cwd),
			previousName: Type.Optional(Id),
		}),
		nonEmpty: ["name"],
	},
	setMcpProjectOverride: {
		auth: "admin",
		params: Type.Object({
			cwd: Cwd,
			name: Id,
			patch: Type.Union([McpOverridePatchSchema, Type.Null()]),
		}),
		nonEmpty: ["cwd", "name"],
	},
	removeMcpServer: {
		auth: "admin",
		params: Type.Object({
			name: Id,
			scope: Type.Optional(McpScopeSchema),
			cwd: Type.Optional(Cwd),
		}),
		nonEmpty: ["name"],
	},
	probeMcpServer: {
		auth: "admin",
		params: Type.Object({ name: Id, cwd: Type.Optional(Cwd) }),
		nonEmpty: ["name"],
	},
	importMcpServers: {
		auth: "admin",
		params: Type.Object({
			jsonText: Type.String(),
			scope: Type.Optional(McpScopeSchema),
			cwd: Type.Optional(Cwd),
			overwrite: Type.Optional(Type.Boolean()),
		}),
		nonEmpty: ["jsonText"],
	},
	mcpOAuthStart: {
		auth: "admin",
		params: Type.Object({ name: Id, cwd: Type.Optional(Cwd) }),
		nonEmpty: ["name"],
	},
	mcpOAuthStatus: {
		auth: "admin",
		params: Type.Object({ loginId: Id }),
		nonEmpty: ["loginId"],
	},
	mcpOAuthSubmitRedirect: {
		auth: "admin",
		params: Type.Object({ loginId: Id, redirectUrl: Type.String() }),
		nonEmpty: ["loginId", "redirectUrl"],
	},
	mcpOAuthCancel: {
		auth: "admin",
		params: Type.Object({ loginId: Id }),
		nonEmpty: ["loginId"],
	},
	mcpOAuthLogout: {
		auth: "admin",
		params: Type.Object({ name: Id, cwd: Type.Optional(Cwd) }),
		nonEmpty: ["name"],
	},
	listAutomations: { auth: "public", params: NoParams },
	getAutomationSettings: { auth: "public", params: NoParams },
	exportAutomations: { auth: "public", params: NoParams },
	importAutomations: {
		auth: "write",
		params: Type.Object({ json: Type.String() }),
	},
	saveAutomationSettings: {
		auth: "write",
		params: Type.Object({
			settings: Type.Object({
				maxConcurrent: Type.Number({
					minimum: AUTOMATION_MIN_CONCURRENT,
					maximum: AUTOMATION_MAX_CONCURRENT_LIMIT,
				}),
			}),
		}),
	},
	listAutomationRuns: {
		auth: "public",
		params: Type.Object({
			automationId: Id,
			limit: Type.Optional(Type.Number({ minimum: 1, maximum: 200 })),
		}),
		nonEmpty: ["automationId"],
	},
	saveAutomation: {
		auth: "write",
		params: Type.Object({ draft: AutomationDraftSchema }),
	},
	removeAutomation: { auth: "write", params: Type.Object({ id: Id }), nonEmpty: ["id"] },
	runAutomationNow: { auth: "write", params: Type.Object({ id: Id }), nonEmpty: ["id"] },
	cancelAutomationRun: { auth: "write", params: Type.Object({ runId: Id }), nonEmpty: ["runId"] },
	listTerminals: { auth: "public", params: NoParams },
	listTerminalProfiles: { auth: "public", params: NoParams },
	listSkills: { auth: "public", params: NoParams },
	listPackages: { auth: "public", params: NoParams },
	installPackage: { auth: "admin", params: Type.Object({ source: Id }), nonEmpty: ["source"] },
	removePackage: { auth: "admin", params: Type.Object({ source: Id }), nonEmpty: ["source"] },
	updatePackages: { auth: "admin", params: Type.Object({ source: Type.Optional(Id) }) },
	listPlugins: { auth: "public", params: NoParams },
	getPluginDetail: {
		auth: "public",
		params: Type.Object({ pluginId: Id }),
		nonEmpty: ["pluginId"],
	},
	installPlugin: {
		auth: "admin",
		params: Type.Object({ source: Type.String() }),
		nonEmpty: ["source"],
	},
	checkPluginUpdates: { auth: "public", params: NoParams },
	updatePlugin: {
		auth: "admin",
		params: Type.Object({ pluginId: Type.Optional(Id) }),
	},
	removePlugin: {
		auth: "admin",
		params: Type.Object({ pluginId: Id }),
		nonEmpty: ["pluginId"],
	},
	setPluginEnabled: {
		auth: "admin",
		params: Type.Object({ pluginId: Id, enabled: Type.Boolean() }),
		nonEmpty: ["pluginId"],
	},
	setPluginPinned: {
		auth: "write",
		params: Type.Object({ pluginId: Id, pinned: Type.Boolean() }),
		nonEmpty: ["pluginId"],
	},
	getPluginPageHtml: {
		auth: "public",
		params: Type.Object({ pluginId: Id, pageId: Id }),
		nonEmpty: ["pluginId", "pageId"],
	},
	invokePluginRpc: {
		auth: "write",
		params: Type.Object({
			pluginId: Id,
			method: Id,
			params: Type.Optional(Type.Unknown()),
		}),
		nonEmpty: ["pluginId", "method"],
	},
	createTerminal: {
		auth: "write",
		params: Type.Object({
			cwd: Cwd,
			cols: Type.Number({ minimum: 1 }),
			rows: Type.Number({ minimum: 1 }),
			shell: Type.Optional(Type.String()),
		}),
	},
	writeTerminal: {
		auth: "write",
		params: Type.Object({ id: Id, data: Type.String() }),
		nonEmpty: ["id"],
	},
	resizeTerminal: {
		auth: "write",
		params: Type.Object({ id: Id, cols: Type.Number({ minimum: 1 }), rows: Type.Number({ minimum: 1 }) }),
		nonEmpty: ["id"],
	},
	killTerminal: { auth: "write", params: Type.Object({ id: Id }), nonEmpty: ["id"] },
	ackTerminal: {
		auth: "public",
		params: Type.Object({ id: Id, seq: Type.Number() }),
		nonEmpty: ["id"],
	},
	serializeTerminal: { auth: "public", params: Type.Object({ id: Id }), nonEmpty: ["id"] },
} satisfies Readonly<Record<string, RequestSchemaEntry | undefined>>;

/** 动作来源，兼容旧端 null / 缺省。 */
const ActionOriginOptionalSchema = Type.Optional(
	Type.Union([Type.Object({ clientId: Type.String(), clientSeq: Type.Number() }), Type.Null()]),
);

/**
 * 主机推给端点的帧信封契约。
 *
 * 覆盖 `hello` / `response` / `dispatch_ack` / `action` / `rejected` / `auth_rejected`，
 * 让传输层无需在入站边界写任何 `as HelloFrame` / `as ResponseFrame` / `as ActionFrame` 硬转。
 */
export const SERVER_FRAME_SCHEMAS = {
	hello: Type.Object({
		type: Type.Literal("hello"),
		protocolVersion: Type.Number(),
		hostId: Type.String(),
		hostName: Type.String(),
		clientId: Type.String(),
		role: Type.Union([Type.Literal("admin"), Type.Literal("operator"), Type.Literal("viewer")]),
		canManage: Type.Boolean(),
		agentDir: Type.String(),
		capabilities: Type.Array(Type.String()),
	}),
	response: Type.Union([
		Type.Object({
			type: Type.Literal("response"),
			id: Type.String(),
			ok: Type.Literal(true),
			data: Type.Unknown(),
		}),
		Type.Object({
			type: Type.Literal("response"),
			id: Type.String(),
			ok: Type.Literal(false),
			error: Type.Object({ code: Type.String(), message: Type.String() }),
		}),
	]),
	dispatchAck: Type.Object({
		type: Type.Literal("dispatch_ack"),
		channel: Type.String(),
		actionType: Type.String(),
		origin: Type.Object({ clientId: Type.String(), clientSeq: Type.Number() }),
		handled: Type.Optional(Type.Boolean()),
	}),
	actionFrame: Type.Object({
		type: Type.Literal("action"),
		channel: Type.String(),
		action: Type.Object({ type: Type.String() }),
		serverSeq: Type.Number(),
		origin: ActionOriginOptionalSchema,
		rejectionReason: Type.Optional(Type.String()),
		rejectionCode: Type.Optional(Type.String()),
	}),
	rejected: Type.Object({
		type: Type.Literal("action"),
		channel: Type.String(),
		action: Type.Object({ type: Type.String() }),
		serverSeq: Type.Number(),
		origin: ActionOriginOptionalSchema,
		rejectionReason: Type.String(),
		rejectionCode: Type.Optional(Type.String()),
	}),
	authRejected: Type.Object({
		type: Type.Literal("auth_rejected"),
		code: Type.Union([
			Type.Literal("incompatible_protocol"),
			Type.Literal("auth_required"),
			Type.Literal("token_mismatch"),
		]),
		message: Type.String(),
	}),
	pong: Type.Object({
		type: Type.Literal("pong"),
		ts: Type.Optional(Type.Number()),
	}),
} satisfies Readonly<Record<string, TSchema>>;

/** 活动通道的 `type` 到动作 Schema 的表。 */
export const DISPATCH_SCHEMAS = {
	"chat/turnStarted": {
		auth: "write",
		extraGuard: "hasValidContextIdentities",
		action: Type.Object({
			type: Type.Literal("chat/turnStarted"),
			text: Type.String(),
			images: Type.Optional(
				Type.Array(
					Type.Object({
						type: Type.Literal("image"),
						data: Type.String(),
						mimeType: Type.String(),
						id: Type.Optional(Id),
						name: Type.Optional(Type.String()),
					}),
				),
			),
			refs: ContextRefsSchema,
			mentions: TextMentionsSchema,
			streamingBehavior: Type.Optional(StreamingBehaviorSchema),
		}),
	},
	"chat/turnCancelled": {
		auth: "write",
		action: Type.Object({ type: Type.Literal("chat/turnCancelled") }),
	},
	"chat/revertTo": {
		auth: "write",
		action: Type.Object({ type: Type.Literal("chat/revertTo"), entryId: Id }),
		nonEmpty: ["entryId"],
	},
	"session/titleChanged": {
		auth: "write",
		action: Type.Object({ type: Type.Literal("session/titleChanged"), title: Type.String() }),
	},
	"session/pendingMessageSet": {
		auth: "write",
		action: Type.Object({
			type: Type.Literal("session/pendingMessageSet"),
			kind: Type.Union([Type.Literal("steering"), Type.Literal("queued")]),
			text: Type.String(),
		}),
	},
	"session/queueCleared": {
		auth: "write",
		action: Type.Object({ type: Type.Literal("session/queueCleared") }),
	},
	"session/followUpPromoted": {
		auth: "write",
		action: Type.Object({ type: Type.Literal("session/followUpPromoted"), index: Type.Number() }),
	},
	"session/followUpRemoved": {
		auth: "write",
		action: Type.Object({ type: Type.Literal("session/followUpRemoved"), index: Type.Number() }),
	},
	"session/steeringDemoted": {
		auth: "write",
		action: Type.Object({ type: Type.Literal("session/steeringDemoted") }),
	},
	"session/compact": {
		auth: "write",
		action: Type.Object({ type: Type.Literal("session/compact") }),
	},
	"session/configChanged": {
		auth: "write",
		action: Type.Object({
			type: Type.Literal("session/configChanged"),
			model: Type.Optional(ModelRef),
			thinkingLevel: Type.Optional(ThinkingLevel),
			activeToolNames: Type.Optional(Type.Array(Type.String())),
			persist: Type.Optional(Type.Boolean()),
		}),
	},
	"session/acpModeSet": {
		auth: "write",
		action: Type.Object({ type: Type.Literal("session/acpModeSet"), modeId: Id }),
		nonEmpty: ["modeId"],
	},
	"session/acpConfigOptionSet": {
		auth: "write",
		action: Type.Object({
			type: Type.Literal("session/acpConfigOptionSet"),
			configId: Id,
			value: Type.String(),
		}),
		nonEmpty: ["configId"],
	},
} satisfies Readonly<Record<string, DispatchSchemaEntry | undefined>>;
