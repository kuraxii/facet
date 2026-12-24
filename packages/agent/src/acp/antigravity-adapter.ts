/**
 * Antigravity ACP 后端适配器实现。
 *
 * - 原生模式（`default` / `accept-edits` / `auto` / `plan`）原样透传，不做重命名也不替后端做二次拦截。
 * - `full-access` 采用「启动参数 `--dangerously-skip-permissions` + 客户端自动回复 `allow_once`」双保险，
 *   但明确排除 `interaction_*` 提问请求，避免误自动批准用户选择题。
 * - 归一化 `agy` 帕斯卡命名的工具参数、过滤 `/logout`、提取权限安全警告与禁用自动更新。
 */
import type { RequestPermissionRequest } from "@agentclientprotocol/sdk";
import type { AcpAgentAdapter, AcpToolUpdateNormalization } from "./acp-events.ts";
import { extractAntigravityAuthUrl, prepareAntigravityAuthEnv } from "./antigravity-auth.ts";

/** 传给 `agy acp` 的进程级免审批参数。 */
export const AGY_SKIP_PERMISSIONS_FLAG = "--dangerously-skip-permissions";

/** 屏蔽会清掉整机共享登录态的斜杠命令。 */
const WITHHELD_COMMANDS: ReadonlySet<string> = new Set(["logout"]);

/** 安全警告最大截断长度。 */
const MAX_WARNING_CHARS = 512;

/** `agy` 顶层工具参数名 -> 通用小写参数名映射。 */
const TOOL_INPUT_KEY_ALIASES: Readonly<Record<string, string>> = {
	Path: "file_path",
	AbsolutePath: "file_path",
	TargetFile: "file_path",
	Content: "content",
	CodeContent: "content",
	Url: "url",
	Query: "query",
	Pattern: "pattern",
	SearchDirectory: "directory",
	DirectoryPath: "directory",
	Edits: "edits",
	TargetContent: "old_string",
	ReplacementContent: "new_string",
	ReplacementChunks: "edits",
};

/** `Edits` / `ReplacementChunks` 数组项内的参数名映射。 */
const EDIT_ENTRY_KEY_ALIASES: Readonly<Record<string, string>> = {
	Target: "old_string",
	Replacement: "new_string",
	TargetContent: "old_string",
	ReplacementContent: "new_string",
};

/** 带 `Replacement` 的编辑工具同时合并 `Target`/`Replacement` 映射。 */
const EDIT_TOOL_INPUT_KEY_ALIASES: Readonly<Record<string, string>> = {
	...TOOL_INPUT_KEY_ALIASES,
	...EDIT_ENTRY_KEY_ALIASES,
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readStringField(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
	for (const key of keys) {
		const value = record[key];
		if (typeof value === "string") {
			return value;
		}
	}
	return undefined;
}

function aliasRecordKeys(
	source: Record<string, unknown>,
	aliases: Readonly<Record<string, string>>,
): Record<string, unknown> {
	let changed = false;
	const aliased: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(source)) {
		const mapped = Object.hasOwn(aliases, key) ? aliases[key] : undefined;
		const alreadyHasTarget =
			mapped !== undefined &&
			(Object.hasOwn(source, mapped) || (mapped === "file_path" && Object.hasOwn(source, "path")));
		if (mapped === undefined || alreadyHasTarget) {
			aliased[key] = value;
			continue;
		}
		changed = true;
		aliased[mapped] =
			mapped === "edits" && Array.isArray(value)
				? value.map((entry) => (isRecord(entry) ? aliasRecordKeys(entry, EDIT_ENTRY_KEY_ALIASES) : entry))
				: value;
	}
	return changed ? aliased : source;
}

/** 归一化 `agy acp` 工具调用的名称、入参和输出字段。 */
export function normalizeAntigravityToolUpdate(input: {
	kind?: string | null;
	rawInput?: unknown;
	rawOutput?: unknown;
}): AcpToolUpdateNormalization {
	const result: { toolName?: string; rawInput?: unknown; rawOutput?: unknown } = {};
	if (input.kind === "execute") {
		result.toolName = "execute";
	}
	if (isRecord(input.rawInput)) {
		const command = readStringField(input.rawInput, ["CommandLine", "command_line", "commandLine"]);
		if (command !== undefined) {
			const cwd = readStringField(input.rawInput, [
				"Cwd",
				"WorkingDirectory",
				"working_dir",
				"workingDir",
				"cwd",
			]);
			result.rawInput = cwd === undefined ? { command } : { command, cwd };
		} else {
			const aliases = Object.hasOwn(input.rawInput, "Replacement")
				? EDIT_TOOL_INPUT_KEY_ALIASES
				: TOOL_INPUT_KEY_ALIASES;
			const aliased = aliasRecordKeys(input.rawInput, aliases);
			if (aliased !== input.rawInput) {
				result.rawInput = aliased;
			}
		}
	}
	if (isRecord(input.rawOutput)) {
		const stdout = readStringField(input.rawOutput, ["combinedOutput", "combined_output"]);
		const rawExit = input.rawOutput.exitCode ?? input.rawOutput.exit_code;
		const exitCode = typeof rawExit === "number" && Number.isInteger(rawExit) ? rawExit : undefined;
		if (stdout !== undefined || exitCode !== undefined) {
			result.rawOutput = {
				...(stdout === undefined ? {} : { stdout }),
				...(exitCode === undefined ? {} : { exitCode }),
			};
		}
	}
	return result;
}

/** 判断一条 `session/request_permission` 是否为 `agy` 借用权限通道发出的交互式提问。 */
export function isAntigravityInteractiveRequest(request: RequestPermissionRequest): boolean {
	return request.toolCall.toolCallId.startsWith("interaction_");
}

/** 从 `agy` 权限选项的 `_meta["agy.security.warning"]` 中提取高危安全提示。 */
export function extractAntigravityPermissionWarning(request: RequestPermissionRequest): string | undefined {
	for (const option of request.options) {
		const meta = option._meta;
		if (!isRecord(meta)) {
			continue;
		}
		const warning = meta["agy.security.warning"];
		if (!isRecord(warning)) {
			continue;
		}
		const text =
			(typeof warning.message === "string" && warning.message.trim().length > 0
				? warning.message.trim()
				: undefined) ??
			(typeof warning.title === "string" && warning.title.trim().length > 0
				? warning.title.trim()
				: undefined);
		if (text !== undefined) {
			return text.slice(0, MAX_WARNING_CHARS);
		}
	}
	return undefined;
}

/** Antigravity 后端适配器。 */
export const ANTIGRAVITY_ACP_ADAPTER: AcpAgentAdapter = {
	fullAccess: {
		label: "Full access",
		description: "Auto-approve all tool permission requests.",
		wireModeId: "default",
		launchArgs: [AGY_SKIP_PERMISSIONS_FLAG],
		autoApproveRequests: true,
	},
	isInteractiveRequest: isAntigravityInteractiveRequest,
	extractPermissionWarning: extractAntigravityPermissionWarning,
	withheldCommands: WITHHELD_COMMANDS,
	normalizeToolUpdate: normalizeAntigravityToolUpdate,
	auth: {
		methodId: "oauth-personal",
		prepareEnv: prepareAntigravityAuthEnv,
		extractAuthUrl: extractAntigravityAuthUrl,
	},
};

/** 按后端标识获取可选的 ACP 后端适配器。 */
export function getAcpAgentAdapter(agentId: string): AcpAgentAdapter | undefined {
	return agentId === "antigravity" ? ANTIGRAVITY_ACP_ADAPTER : undefined;
}
