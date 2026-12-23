/**
 * 内置 MCP 的自动化管理工具集。
 *
 * 直接复用 `AutomationService` 与协议层日程解析器，确保校验、落盘、通道推送与界面一致。
 */
import {
	type AutomationDraft,
	type AutomationEventTrigger,
	type ModelRef,
	parseScheduleExpression,
	type ThinkingLevel,
} from "@facet/protocol";
import { resolveProjectDirectory } from "../rpc/helpers.ts";
import {
	type BuiltinMcpTool,
	errText,
	okJson,
	optionalBoolean,
	optionalNonEmptyString,
	optionalNumber,
} from "./types.ts";

const THINKING_LEVELS = new Set<ThinkingLevel>(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);

function parseEventTrigger(raw: unknown): AutomationEventTrigger | undefined {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		return undefined;
	}
	const obj = raw as Record<string, unknown>;
	if (obj.kind === "git-commit") {
		return { kind: "git-commit" };
	}
	if (obj.kind === "file-change") {
		const path = typeof obj.path === "string" && obj.path.trim().length > 0 ? obj.path.trim() : undefined;
		return path === undefined ? { kind: "file-change" } : { kind: "file-change", path };
	}
	if (obj.kind === "command-failed" && typeof obj.command === "string" && obj.command.trim().length > 0) {
		return { kind: "command-failed", command: obj.command.trim() };
	}
	return undefined;
}

function parseModelRef(raw: unknown): ModelRef | undefined {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		return undefined;
	}
	const obj = raw as Record<string, unknown>;
	if (typeof obj.provider === "string" && typeof obj.id === "string") {
		const provider = obj.provider.trim();
		const id = obj.id.trim();
		if (provider.length > 0 && id.length > 0) {
			return { provider, id };
		}
	}
	return undefined;
}

/** 构造自动化领域的全部内置 MCP 工具。 */
export function createAutomationTools(): readonly BuiltinMcpTool[] {
	return [
		{
			name: "list_automations",
			description: "List all scheduled automations on this Facet host with their latest run summary.",
			inputSchema: {
				type: "object",
				properties: {},
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			async execute(_args, deps) {
				if (deps.automations === undefined) {
					return errText("Automations are not available on this host.");
				}
				return okJson({ automations: deps.automations.listSummaries() });
			},
		},
		{
			name: "get_automation_runs",
			description: "Get recent run history for a specific automation by its id.",
			inputSchema: {
				type: "object",
				properties: {
					automationId: { type: "string", description: "Automation id." },
					limit: { type: "number", description: "Maximum number of runs to return (default 20)." },
				},
				required: ["automationId"],
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			async execute(args, deps) {
				if (deps.automations === undefined) {
					return errText("Automations are not available on this host.");
				}
				const automationId = optionalNonEmptyString(args, "automationId");
				if (automationId === undefined) {
					return errText("automationId is required.");
				}
				const limit = optionalNumber(args, "limit");
				return okJson({ runs: deps.automations.listRuns(automationId, limit) });
			},
		},
		{
			name: "save_automation",
			description:
				"Create a new scheduled automation or update an existing one (pass id to update). " +
				"Schedule accepts 5-field cron (e.g. '0 9 * * 1-5') or RRULE subset. " +
				"For multiple distinct times with different minutes (e.g. 09:10 and 13:30), pass `schedules: ['10 9 * * 1-5', '30 13 * * 1-5']` or newline-separated lines in `schedule`.",
			inputSchema: {
				type: "object",
				properties: {
					id: { type: "string", description: "Existing automation id to update; omit to create new." },
					name: { type: "string", description: "Display name of the automation." },
					prompt: { type: "string", description: "Prompt sent to the agent on each run." },
					schedule: {
						type: "string",
						description: "5-field cron expression, RRULE subset, or newline-separated compound schedule.",
					},
					schedules: {
						type: "array",
						items: { type: "string" },
						description:
							"Optional list of cron/RRULE expressions merged into one compound schedule (e.g. ['10 9 * * 1-5', '30 13 * * 1-5']).",
					},
					cwd: { type: "string", description: "Absolute target directory path on this host." },
					enabled: { type: "boolean", description: "Whether scheduled runs are enabled (default true)." },
					precheckCommand: {
						type: "string",
						description: "Optional shell command run before each turn; non-zero exit skips the run.",
					},
					reuseSession: {
						type: "boolean",
						description: "Reuse the previous run's session instead of creating a new one.",
					},
					worktree: {
						type: "boolean",
						description: "Create a detached git worktree per new run.",
					},
					event: {
						type: "object",
						description:
							"Optional local event trigger: { kind: 'git-commit' } | { kind: 'file-change', path?: string } | { kind: 'command-failed', command: string }.",
					},
					agentId: { type: "string", description: "Optional ACP agent id; omit for built-in Pi." },
					model: {
						type: "object",
						properties: {
							provider: { type: "string" },
							id: { type: "string" },
						},
						required: ["provider", "id"],
						description: "Optional model override for Pi sessions.",
					},
					thinkingLevel: {
						type: "string",
						enum: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
						description: "Optional thinking level override for Pi sessions.",
					},
				},
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
			async execute(args, deps) {
				if (deps.automations === undefined) {
					return errText("Automations are not available on this host.");
				}
				const id = optionalNonEmptyString(args, "id");
				// 更新已有任务时允许只传变动字段，其余沿用原定义
				const existing =
					id === undefined
						? undefined
						: deps.automations.listSummaries().find((item) => item.automation.id === id)?.automation;
				if (id !== undefined && existing === undefined) {
					return errText(`Unknown automation: ${id}`);
				}
				const name = optionalNonEmptyString(args, "name") ?? existing?.name;
				const prompt = optionalNonEmptyString(args, "prompt") ?? existing?.prompt;
				const schedulesArg = Array.isArray(args.schedules)
					? args.schedules.filter(
							(item): item is string => typeof item === "string" && item.trim().length > 0,
						)
					: undefined;
				const rawSchedule =
					schedulesArg !== undefined && schedulesArg.length > 0
						? schedulesArg.join("\n")
						: (optionalNonEmptyString(args, "schedule") ?? existing?.schedule.rrule);
				const rawCwd = optionalNonEmptyString(args, "cwd") ?? existing?.cwd;
				if (name === undefined || prompt === undefined || rawSchedule === undefined || rawCwd === undefined) {
					return errText("name, prompt, schedule, and cwd are required when creating an automation.");
				}
				const parsedSchedule = parseScheduleExpression(rawSchedule);
				if (!parsedSchedule.ok) {
					return errText(`Invalid schedule (${parsedSchedule.reason}).`);
				}
				let cwd: string;
				try {
					cwd = await resolveProjectDirectory(rawCwd);
				} catch (error) {
					return errText(error instanceof Error ? error.message : String(error));
				}
				const enabled = optionalBoolean(args, "enabled") ?? existing?.enabled ?? true;
				const precheckCommand =
					"precheckCommand" in args
						? optionalNonEmptyString(args, "precheckCommand")
						: existing?.precheckCommand;
				const reuseSession =
					"reuseSession" in args ? optionalBoolean(args, "reuseSession") : existing?.reuseSession;
				const worktree = "worktree" in args ? optionalBoolean(args, "worktree") : existing?.worktree;
				const event = "event" in args ? parseEventTrigger(args.event) : existing?.event;
				const agentId = "agentId" in args ? optionalNonEmptyString(args, "agentId") : existing?.agentId;
				const model = "model" in args ? parseModelRef(args.model) : existing?.model;
				const rawThinking = optionalNonEmptyString(args, "thinkingLevel");
				const thinkingLevel =
					"thinkingLevel" in args
						? rawThinking !== undefined && THINKING_LEVELS.has(rawThinking as ThinkingLevel)
							? (rawThinking as ThinkingLevel)
							: undefined
						: existing?.thinkingLevel;

				const draft: AutomationDraft = {
					...(id === undefined ? {} : { id }),
					name,
					prompt,
					rrule: parsedSchedule.rrule,
					dtstart: existing?.schedule.dtstart ?? 0,
					enabled,
					cwd,
					...(precheckCommand === undefined ? {} : { precheckCommand }),
					...(reuseSession === true ? { reuseSession: true } : {}),
					...(worktree === true ? { worktree: true } : {}),
					...(event === undefined ? {} : { event }),
					...(agentId === undefined ? {} : { agentId }),
					...(model === undefined ? {} : { model }),
					...(thinkingLevel === undefined ? {} : { thinkingLevel }),
				};
				try {
					const automation = deps.automations.save(draft);
					return okJson({ automation });
				} catch (error) {
					return errText(error instanceof Error ? error.message : String(error));
				}
			},
		},
		{
			name: "delete_automation",
			description: "Permanently delete a scheduled automation, its run history, and owned sessions.",
			inputSchema: {
				type: "object",
				properties: {
					id: { type: "string", description: "Automation id to delete." },
				},
				required: ["id"],
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: false,
				destructiveHint: true,
				idempotentHint: true,
				openWorldHint: false,
			},
			async execute(args, deps) {
				if (deps.automations === undefined) {
					return errText("Automations are not available on this host.");
				}
				const id = optionalNonEmptyString(args, "id");
				if (id === undefined) {
					return errText("id is required.");
				}
				try {
					await deps.automations.remove(id);
					return okJson({ deleted: id });
				} catch (error) {
					return errText(error instanceof Error ? error.message : String(error));
				}
			},
		},
		{
			name: "run_automation_now",
			description: "Trigger an immediate manual run for an automation.",
			inputSchema: {
				type: "object",
				properties: {
					id: { type: "string", description: "Automation id to run now." },
				},
				required: ["id"],
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
			async execute(args, deps) {
				if (deps.automations === undefined) {
					return errText("Automations are not available on this host.");
				}
				const id = optionalNonEmptyString(args, "id");
				if (id === undefined) {
					return errText("id is required.");
				}
				try {
					const run = deps.automations.runNow(id);
					return okJson({ run });
				} catch (error) {
					return errText(error instanceof Error ? error.message : String(error));
				}
			},
		},
		{
			name: "cancel_automation_run",
			description: "Cancel a pending or running automation run by its runId.",
			inputSchema: {
				type: "object",
				properties: {
					runId: { type: "string", description: "Run id to cancel." },
				},
				required: ["runId"],
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			async execute(args, deps) {
				if (deps.automations === undefined) {
					return errText("Automations are not available on this host.");
				}
				const runId = optionalNonEmptyString(args, "runId");
				if (runId === undefined) {
					return errText("runId is required.");
				}
				return okJson({ cancelled: deps.automations.cancelRun(runId) });
			},
		},
	];
}
