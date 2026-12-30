/**
 * 内置 MCP 的跨会话记忆与检索工具集。
 *
 * 提供本机会话清单检索（覆盖 Pi 与 ACP）、会话历史精简读取、重命名与归档能力；
 * 归档复用 `archiveSessionRecord` 保证与 RPC 路径一致的护栏与驱逐语义。
 */
import { normalizeProjectPath } from "@facet/agent";
import { type ContentBlock, type Entry, isAcpLocator, PI_AGENT_ID } from "@facet/protocol";
import { archiveSessionRecord } from "../session-archive.ts";
import { normalizeFile } from "../session-hub/types.ts";
import type { SessionRecord } from "../session-store.ts";
import {
	type BuiltinMcpTool,
	type BuiltinMcpToolDeps,
	errText,
	okJson,
	optionalBoolean,
	optionalNonEmptyString,
	optionalNumber,
} from "./types.ts";

const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 100;
const DEFAULT_HISTORY_LIMIT = 20;
const MAX_HISTORY_LIMIT = 50;
const DEFAULT_MAX_ENTRY_CHARS = 2000;
const MAX_ENTRY_CHARS = 12_000;

interface SessionListRow {
	file: string;
	id: string;
	agentId: string;
	name?: string;
	firstMessage?: string;
	cwd: string;
	projectPath?: string;
	createdAt: number;
	modifiedAt: number;
	status: string;
	archived: boolean;
	hidden: boolean;
	owner?: string;
}

function truncateText(text: string, maxChars: number): string {
	if (text.length <= maxChars) {
		return text;
	}
	return `${text.slice(0, maxChars)}\n…(truncated, total ${String(text.length)} chars)`;
}

function extractBlockText(blocks: readonly ContentBlock[], includeToolOutput: boolean): string {
	const parts: string[] = [];
	for (const block of blocks) {
		if (block.type === "text" && block.text.trim().length > 0) {
			parts.push(block.text.trim());
		} else if (block.type === "toolCall") {
			parts.push(`[toolCall: ${block.name}]`);
		} else if (block.type === "image") {
			parts.push(`[image: ${block.mimeType}]`);
		} else if (includeToolOutput && block.type === "thinking" && block.thinking.trim().length > 0) {
			parts.push(`[thinking] ${block.thinking.trim()}`);
		}
	}
	return parts.join("\n");
}

function summarizeEntry(
	entry: Entry,
	maxChars: number,
	includeToolOutput: boolean,
): Record<string, unknown> | null {
	if (entry.kind === "message" && entry.message !== undefined) {
		const message = entry.message;
		const role = message.role;
		if (role === "toolResult" && !includeToolOutput) {
			return null;
		}
		let text = "";
		if (role === "bashExecution") {
			text = includeToolOutput
				? `$ ${message.command}\n${message.output}`.trim()
				: `$ ${message.command}`.trim();
		} else if ("content" in message) {
			const content = message.content;
			text =
				typeof content === "string"
					? content.trim()
					: Array.isArray(content)
						? extractBlockText(content, includeToolOutput)
						: "";
		}
		if (text.length === 0) {
			return null;
		}
		return {
			id: entry.id,
			kind: "message",
			role,
			timestamp: entry.timestamp,
			text: truncateText(text, maxChars),
		};
	}
	if (entry.kind === "compaction" && entry.summary !== undefined) {
		return {
			id: entry.id,
			kind: "compaction",
			timestamp: entry.timestamp,
			text: truncateText(entry.summary, maxChars),
		};
	}
	if (entry.kind === "branch_summary" && entry.summary !== undefined) {
		return {
			id: entry.id,
			kind: "branch_summary",
			timestamp: entry.timestamp,
			text: truncateText(entry.summary, maxChars),
		};
	}
	return null;
}

function collectSessions(
	deps: BuiltinMcpToolDeps,
	scope: "workspace" | "archived" | "all",
	includeHidden: boolean,
): SessionListRow[] {
	const store = deps.sessionStore;
	if (store === undefined) {
		return [];
	}
	const scopes: Array<"workspace" | "archived"> = scope === "all" ? ["workspace", "archived"] : [scope];
	const piRecords: SessionRecord[] = scopes.flatMap((item) => store.list(item));
	const rows: SessionListRow[] = [];

	for (const record of piRecords) {
		if (record.path.length === 0 || isAcpLocator(record.path)) {
			continue;
		}
		if (!includeHidden && record.hidden) {
			continue;
		}
		rows.push({
			file: record.path,
			id: record.id,
			agentId: PI_AGENT_ID,
			...(record.name === undefined ? {} : { name: record.name }),
			...(record.firstMessage.length === 0 ? {} : { firstMessage: record.firstMessage }),
			cwd: record.cwd,
			...(record.projectPath === undefined ? {} : { projectPath: record.projectPath }),
			createdAt: record.created,
			modifiedAt: record.lastActivityAt ?? record.mtimeMs ?? record.created,
			status: deps.hub?.statusOf(record.path).activity ?? "idle",
			archived: record.archivedAt !== undefined,
			hidden: record.hidden,
			...(record.owner === undefined ? {} : { owner: record.owner }),
		});
	}

	if (deps.acpRuntime !== undefined) {
		for (const item of deps.acpRuntime.index.list()) {
			const intent = store.findByPath(item.path);
			const archived = intent?.archivedAt !== undefined;
			const hidden = intent?.hidden ?? false;
			if (scope === "workspace" && archived) {
				continue;
			}
			if (scope === "archived" && !archived) {
				continue;
			}
			if (!includeHidden && hidden) {
				continue;
			}
			rows.push({
				file: item.path,
				id: item.id,
				agentId: item.agentId ?? "acp",
				...(intent?.name !== undefined
					? { name: intent.name }
					: item.name === undefined
						? {}
						: { name: item.name }),
				...(item.firstMessage.length === 0 ? {} : { firstMessage: item.firstMessage }),
				cwd: item.cwd,
				...(intent?.projectPath === undefined ? {} : { projectPath: intent.projectPath }),
				createdAt: item.created,
				modifiedAt: Math.max(item.modified, intent?.lastActivityAt ?? intent?.mtimeMs ?? 0),
				status: deps.hub?.statusOf(item.path).activity ?? "idle",
				archived,
				hidden,
				...(intent?.owner === undefined ? {} : { owner: intent.owner }),
			});
		}
	}

	rows.sort((a, b) => b.modifiedAt - a.modifiedAt);
	return rows;
}

/** 构造跨会话检索与管理领域的全部内置 MCP 工具。 */
export function createSessionTools(): readonly BuiltinMcpTool[] {
	return [
		{
			name: "list_sessions",
			description:
				"Search and list recorded sessions on this Facet host (both Pi and ACP). " +
				"Supports filtering by workspace/archived scope, project/working directory (`cwd`), and keyword (`query`).",
			inputSchema: {
				type: "object",
				properties: {
					scope: {
						type: "string",
						enum: ["workspace", "archived", "all"],
						description: "Which lifecycle scope to list (default 'workspace').",
					},
					cwd: {
						type: "string",
						description: "Optional project or working directory path to filter sessions.",
					},
					query: {
						type: "string",
						description:
							"Optional case-insensitive substring matched against name, firstMessage, cwd, or file.",
					},
					includeHidden: {
						type: "boolean",
						description:
							"Include hidden sessions such as automation runs or plugin sessions (default false).",
					},
					limit: {
						type: "number",
						description: "Maximum number of sessions to return (default 20, max 100).",
					},
				},
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			async execute(args, deps) {
				if (deps.sessionStore === undefined) {
					return errText("Sessions are not available on this host.");
				}
				const rawScope = optionalNonEmptyString(args, "scope");
				const scope: "workspace" | "archived" | "all" =
					rawScope === "archived" || rawScope === "all" ? rawScope : "workspace";
				const includeHidden = optionalBoolean(args, "includeHidden") ?? false;
				const rawCwd = optionalNonEmptyString(args, "cwd");
				const wantCwd = rawCwd === undefined ? undefined : normalizeProjectPath(rawCwd);
				const query = optionalNonEmptyString(args, "query")?.toLowerCase();
				const rawLimit = optionalNumber(args, "limit") ?? DEFAULT_LIST_LIMIT;
				const limit = Math.max(1, Math.min(MAX_LIST_LIMIT, Math.floor(rawLimit)));

				let rows = collectSessions(deps, scope, includeHidden);
				if (wantCwd !== undefined) {
					rows = rows.filter(
						(row) =>
							normalizeProjectPath(row.cwd) === wantCwd ||
							(row.projectPath !== undefined && normalizeProjectPath(row.projectPath) === wantCwd),
					);
				}
				if (query !== undefined) {
					rows = rows.filter((row) => {
						const haystack = [row.name, row.firstMessage, row.cwd, row.projectPath, row.file, row.owner]
							.filter((part): part is string => part !== undefined)
							.join("\n")
							.toLowerCase();
						return haystack.includes(query);
					});
				}
				return okJson({
					total: rows.length,
					sessions: rows.slice(0, limit),
				});
			},
		},
		{
			name: "read_session_history",
			description:
				"Read recent conversation entries (user/assistant messages and compaction summaries) from a session by its `sessionFile`. " +
				"Use `nextCursor` to paginate further back into older messages.",
			inputSchema: {
				type: "object",
				properties: {
					sessionFile: {
						type: "string",
						description: "Session file path or ACP locator returned by `list_sessions`.",
					},
					limit: {
						type: "number",
						description: "Maximum raw entries to inspect per page (default 20, max 50).",
					},
					cursor: {
						type: "string",
						description: "Optional pagination cursor returned as `nextCursor` by a previous call.",
					},
					includeToolOutput: {
						type: "boolean",
						description: "Include tool results and thinking blocks (default false to keep output concise).",
					},
					maxEntryChars: {
						type: "number",
						description: "Maximum characters per entry text before truncation (default 2000, max 12000).",
					},
				},
				required: ["sessionFile"],
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			async execute(args, deps) {
				if (deps.hub === undefined) {
					return errText("Session hub is not available on this host.");
				}
				const sessionFile = optionalNonEmptyString(args, "sessionFile");
				if (sessionFile === undefined) {
					return errText("sessionFile is required.");
				}
				const rawLimit = optionalNumber(args, "limit") ?? DEFAULT_HISTORY_LIMIT;
				const limit = Math.max(1, Math.min(MAX_HISTORY_LIMIT, Math.floor(rawLimit)));
				const cursor = optionalNonEmptyString(args, "cursor");
				const includeToolOutput = optionalBoolean(args, "includeToolOutput") ?? false;
				const rawMaxChars = optionalNumber(args, "maxEntryChars") ?? DEFAULT_MAX_ENTRY_CHARS;
				const maxChars = Math.max(200, Math.min(MAX_ENTRY_CHARS, Math.floor(rawMaxChars)));

				try {
					const opened = await deps.hub.openSession(sessionFile);
					const page = await deps.hub.entries(opened.id, cursor, limit, "older");
					const messages = page.entries
						.map((entry) => summarizeEntry(entry, maxChars, includeToolOutput))
						.filter((item): item is Record<string, unknown> => item !== null);
					return okJson({
						sessionFile: opened.file ?? sessionFile,
						sessionId: opened.id,
						...(opened.name === undefined ? {} : { name: opened.name }),
						entries: messages,
						...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
					});
				} catch (error) {
					return errText(error instanceof Error ? error.message : String(error));
				}
			},
		},
		{
			name: "rename_session",
			description: "Rename an existing session by its `sessionFile`.",
			inputSchema: {
				type: "object",
				properties: {
					sessionFile: { type: "string", description: "Session file path or ACP locator." },
					name: { type: "string", description: "New display name for the session." },
				},
				required: ["sessionFile", "name"],
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			async execute(args, deps) {
				if (deps.hub === undefined) {
					return errText("Session hub is not available on this host.");
				}
				const sessionFile = optionalNonEmptyString(args, "sessionFile");
				const name = optionalNonEmptyString(args, "name");
				if (sessionFile === undefined || name === undefined) {
					return errText("sessionFile and name are required.");
				}
				try {
					await deps.hub.renameSession(sessionFile, name);
					return okJson({ sessionFile, name });
				} catch (error) {
					return errText(error instanceof Error ? error.message : String(error));
				}
			},
		},
		{
			name: "archive_session",
			description: "Archive an idle session to freeze and hide it from the active workspace list.",
			inputSchema: {
				type: "object",
				properties: {
					sessionFile: { type: "string", description: "Session file path or ACP locator to archive." },
				},
				required: ["sessionFile"],
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			async execute(args, deps) {
				if (deps.sessionStore === undefined || deps.hub === undefined) {
					return errText("Session archiving is not available on this host.");
				}
				const sessionFile = optionalNonEmptyString(args, "sessionFile");
				if (sessionFile === undefined) {
					return errText("sessionFile is required.");
				}
				const key = normalizeFile(sessionFile);
				let record = deps.sessionStore.findByPath(key);
				if (record === undefined && isAcpLocator(key) && deps.acpRuntime?.index.get(key) !== undefined) {
					record = deps.sessionStore.ensureLocator(key);
				}
				if (record === undefined) {
					return errText(`Session is not recorded: ${sessionFile}`);
				}
				if (record.path.length > 0 && deps.hub.holdsOf(record.path)) {
					return errText("Session is running; stop it before archiving.");
				}
				const hub = deps.hub;
				archiveSessionRecord(
					{
						store: deps.sessionStore,
						evict: (path, recordId) => hub.archiveEvict(path, recordId),
						touched: (file) => deps.touchSession?.(file),
					},
					record,
					Date.now(),
				);
				return okJson({ archived: record.path });
			},
		},
	];
}
