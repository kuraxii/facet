/**
 * 声明式 ACP 后端适配器契约与纯函数编译器。
 *
 * 将跨进程可序列化的纯 JSON 适配器规则编译为运行时 `AcpAgentAdapter`，
 * 使运行在独立子进程中的 ACP 插件无需传递同步 JS 函数即可完整定制后端行为。
 */
import { expandPath } from "../paths.ts";
import type {
	AcpAgentAdapter,
	AcpAuthConfig,
	AcpFullAccessConfig,
	AcpToolUpdateNormalization,
} from "./acp-events.ts";

/** 单条声明式工具字段归一化规则。 */
export interface AcpDeclarativeToolRule {
	/** 匹配的原始 `kind`（填 `"*"` 表示匹配任意 kind） */
	readonly kind: string;
	/** 可选的归一化后工具名 */
	readonly toolName?: string;
	/** `rawInput` 对象字段重命名映射：`旧键 -> 新键` */
	readonly inputKeyAliases?: Readonly<Record<string, string>>;
	/** `rawOutput` 对象字段重命名映射：`旧键 -> 新键` */
	readonly outputKeyAliases?: Readonly<Record<string, string>>;
}

/** 可序列化的声明式 ACP 认证配置。 */
export interface AcpDeclarativeAuthConfig {
	/** `authenticate` 请求使用的 `methodId`（如 `"oauth-personal"`） */
	readonly methodId: string;
	/** 发起交互式登录的子命令参数 */
	readonly loginArgs?: readonly string[];
	/** 启动登录子进程前需要清理的环境变量名列表 */
	readonly unsetEnv?: readonly string[];
	/** 启动登录子进程前需要附加或覆盖的环境变量 */
	readonly setEnv?: Readonly<Record<string, string>>;
	/** 从输出行提取 OAuth 授权链接的正则字符串（有捕获组 1 时取组 1，否则取整体匹配） */
	readonly authUrlPattern?: string;
}

/** 纯 JSON 可序列化的声明式 ACP 后端适配器描述。 */
export interface AcpDeclarativeAdapter {
	/** 可选的全放行模式配置 */
	readonly fullAccess?: AcpFullAccessConfig;
	/** 识别交互式提问的 `toolCallId` 前缀列表（如 `["interaction_"]`） */
	readonly interactiveToolCallIdPrefixes?: readonly string[];
	/** 从 `request.toolCall.rawInput` 提取高危告警文案的字段路径列表（支持点分路径，如 `"security.warning"`） */
	readonly permissionWarningPaths?: readonly string[];
	/** 需要从 `available_commands_update` 屏蔽的斜杠命令名列表 */
	readonly withheldCommands?: readonly string[];
	/** 工具更新字段归一化规则列表（按顺序命中第一条） */
	readonly toolNormalization?: readonly AcpDeclarativeToolRule[];
	/** PATH 未命中时的候选可执行文件路径列表（支持 `~/` 展开） */
	readonly fallbackPaths?: readonly string[];
	/** 可选的声明式认证配置 */
	readonly auth?: AcpDeclarativeAuthConfig;
}

function readNestedString(source: unknown, dotPath: string): string | undefined {
	let cursor: unknown = source;
	for (const segment of dotPath.split(".")) {
		if (typeof cursor !== "object" || cursor === null || Array.isArray(cursor)) {
			return undefined;
		}
		cursor = (cursor as Record<string, unknown>)[segment];
	}
	if (typeof cursor === "string") {
		const trimmed = cursor.trim();
		return trimmed.length > 0 ? trimmed : undefined;
	}
	return undefined;
}

function applyKeyAliases(value: unknown, aliases: Readonly<Record<string, string>> | undefined): unknown {
	if (aliases === undefined || typeof value !== "object" || value === null || Array.isArray(value)) {
		return value;
	}
	const src = value as Record<string, unknown>;
	const out: Record<string, unknown> = { ...src };
	for (const [fromKey, toKey] of Object.entries(aliases)) {
		if (fromKey in out && !(toKey in out)) {
			out[toKey] = out[fromKey];
			delete out[fromKey];
		}
	}
	return out;
}

function compileAuthConfig(spec: AcpDeclarativeAuthConfig): AcpAuthConfig {
	let regex: RegExp | undefined;
	if (spec.authUrlPattern !== undefined && spec.authUrlPattern.length > 0) {
		try {
			regex = new RegExp(spec.authUrlPattern);
		} catch {
			regex = undefined;
		}
	}
	const hasEnvPatch =
		(spec.unsetEnv !== undefined && spec.unsetEnv.length > 0) ||
		(spec.setEnv !== undefined && Object.keys(spec.setEnv).length > 0);
	return {
		methodId: spec.methodId,
		...(spec.loginArgs === undefined ? {} : { loginArgs: [...spec.loginArgs] }),
		...(hasEnvPatch
			? {
					prepareEnv: (baseEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv => {
						const next: NodeJS.ProcessEnv = { ...baseEnv };
						for (const key of spec.unsetEnv ?? []) {
							delete next[key];
						}
						for (const [key, val] of Object.entries(spec.setEnv ?? {})) {
							next[key] = val;
						}
						return next;
					},
				}
			: {}),
		...(regex === undefined
			? {}
			: {
					extractAuthUrl: (line: string): string | undefined => {
						const match = regex.exec(line);
						if (!match) {
							return undefined;
						}
						const candidate = (match[1] ?? match[0] ?? "").trim();
						return candidate.length > 0 ? candidate : undefined;
					},
				}),
	};
}

/** 将纯 JSON 的 `AcpDeclarativeAdapter` 编译为运行时 `AcpAgentAdapter`。 */
export function compileDeclarativeAcpAdapter(spec: AcpDeclarativeAdapter): AcpAgentAdapter {
	const prefixes = spec.interactiveToolCallIdPrefixes?.filter((item) => item.length > 0);
	const warningPaths = spec.permissionWarningPaths?.filter((item) => item.length > 0);
	const withheld =
		spec.withheldCommands !== undefined && spec.withheldCommands.length > 0
			? new Set(spec.withheldCommands)
			: undefined;
	const rules = spec.toolNormalization?.filter((rule) => rule.kind.length > 0);
	const fallbacks = spec.fallbackPaths?.filter((p) => p.trim().length > 0).map((p) => expandPath(p.trim()));

	return {
		...(spec.fullAccess === undefined ? {} : { fullAccess: { ...spec.fullAccess } }),
		...(prefixes !== undefined && prefixes.length > 0
			? {
					isInteractiveRequest: (request) =>
						prefixes.some((prefix) => request.toolCall.toolCallId.startsWith(prefix)),
				}
			: {}),
		...(warningPaths !== undefined && warningPaths.length > 0
			? {
					extractPermissionWarning: (request) => {
						for (const path of warningPaths) {
							const found = readNestedString(request.toolCall.rawInput, path);
							if (found !== undefined) {
								return found;
							}
						}
						return undefined;
					},
				}
			: {}),
		...(withheld === undefined ? {} : { withheldCommands: withheld }),
		...(rules !== undefined && rules.length > 0
			? {
					normalizeToolUpdate: (input): AcpToolUpdateNormalization => {
						const matched = rules.find((rule) => rule.kind === input.kind || rule.kind === "*");
						if (matched === undefined) {
							return {};
						}
						return {
							...(matched.toolName === undefined ? {} : { toolName: matched.toolName }),
							...(matched.inputKeyAliases === undefined
								? {}
								: { rawInput: applyKeyAliases(input.rawInput, matched.inputKeyAliases) }),
							...(matched.outputKeyAliases === undefined
								? {}
								: { rawOutput: applyKeyAliases(input.rawOutput, matched.outputKeyAliases) }),
						};
					},
				}
			: {}),
		...(fallbacks !== undefined && fallbacks.length > 0
			? {
					resolveCommand: (_command, isExecutable) => {
						for (const candidate of fallbacks) {
							if (isExecutable(candidate)) {
								return candidate;
							}
						}
						return undefined;
					},
				}
			: {}),
		...(spec.auth === undefined ? {} : { auth: compileAuthConfig(spec.auth) }),
	};
}
