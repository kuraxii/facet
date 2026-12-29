/**
 * 自动化任务的导出 / 导入（JSON 交换格式）。
 *
 * 导出只带可复用的定义字段，去掉 id、日程起算时刻、下次 / 上次运行时刻与创建 / 修改时刻；
 * 导入时按本机当前时刻重新起算日程，由主机再校验目标目录是否存在。整份文件先整体校验，
 * 任一条不合法就整份拒绝，不做半截导入。导出的 JSON 同时可当模板改动后再导入。
 */
import type { AutomationDefinition, AutomationEventTrigger } from "./automation.ts";
import { parseScheduleExpression } from "./automation.ts";
import type { ModelRef, ThinkingLevel } from "./model.ts";

/** 交换格式的版本号。 */
export const AUTOMATION_TRANSFER_VERSION = 1;

/** 导出文件里的一条任务定义（不含运行时字段）。 */
export interface AutomationTransferItem {
	/** 展示名 */
	name: string;
	/** 提示词 */
	prompt: string;
	/** 规范化后的 RRULE 表达式 */
	rrule: string;
	/** 是否启用 */
	enabled: boolean;
	/** 目标目录 */
	cwd: string;
	/** 运行前校验命令 */
	precheckCommand?: string;
	/** 是否复用上次会话 */
	reuseSession?: boolean;
	/** 是否每 run 新建 worktree */
	worktree?: boolean;
	/** 本地事件触发源 */
	event?: AutomationEventTrigger;
	/** 代理后端标识 */
	agentId?: string;
	/** 模型 */
	model?: ModelRef;
	/** 思考档位 */
	thinkingLevel?: ThinkingLevel;
}

/** 导出 / 导入的文件内容。 */
export interface AutomationTransfer {
	/** 交换格式版本 */
	version: number;
	/** 任务定义清单 */
	automations: AutomationTransferItem[];
}

/** 导入被拒绝的原因码。 */
export type AutomationTransferRefusalCode =
	/** 不是合法 JSON */
	| "invalid-json"
	/** 版本号不是 1 */
	| "unsupported-version"
	/** 顶层或某一条的字段形状不对（缺必填、类型不对、空串） */
	| "invalid-shape"
	/** 某一条的日程表达式非法 */
	| "invalid-schedule";

/** 导入解析结果。 */
export type AutomationTransferParseResult =
	| { ok: true; transfer: AutomationTransfer }
	| { ok: false; reason: AutomationTransferRefusalCode; index?: number };

/** 允许的思考档位取值。 */
const THINKING_LEVELS: readonly ThinkingLevel[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | undefined {
	return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function parseModel(value: unknown): ModelRef | undefined | null {
	if (value === undefined) {
		return undefined;
	}
	if (!isRecord(value)) {
		return null;
	}
	const provider = value.provider;
	const id = value.id;
	if (typeof provider !== "string" || provider.length === 0 || typeof id !== "string" || id.length === 0) {
		return null;
	}
	return { provider, id };
}

function parseEvent(value: unknown): AutomationEventTrigger | undefined | null {
	if (value === undefined) {
		return undefined;
	}
	if (!isRecord(value)) {
		return null;
	}
	if (value.kind === "git-commit") {
		return { kind: "git-commit" };
	}
	if (value.kind === "file-change") {
		if (value.path !== undefined && typeof value.path !== "string") {
			return null;
		}
		const path = optionalString(value.path);
		return path === undefined ? { kind: "file-change" } : { kind: "file-change", path };
	}
	if (value.kind === "command-failed") {
		const command = typeof value.command === "string" ? value.command.trim() : "";
		return command.length === 0 ? null : { kind: "command-failed", command };
	}
	return null;
}

function parseThinkingLevel(value: unknown): ThinkingLevel | undefined | null {
	if (value === undefined) {
		return undefined;
	}
	if (typeof value !== "string" || !(THINKING_LEVELS as readonly string[]).includes(value)) {
		return null;
	}
	return value as ThinkingLevel;
}

/** 把任务定义收成导出格式。 */
export function exportAutomationTransfer(definitions: readonly AutomationDefinition[]): AutomationTransfer {
	return {
		version: AUTOMATION_TRANSFER_VERSION,
		automations: definitions.map((definition) => ({
			name: definition.name,
			prompt: definition.prompt,
			rrule: definition.schedule.rrule,
			enabled: definition.enabled,
			cwd: definition.cwd,
			...(definition.precheckCommand === undefined ? {} : { precheckCommand: definition.precheckCommand }),
			...(definition.reuseSession === true ? { reuseSession: true } : {}),
			...(definition.worktree === true ? { worktree: true } : {}),
			...(definition.event === undefined ? {} : { event: definition.event }),
			...(definition.agentId === undefined ? {} : { agentId: definition.agentId }),
			...(definition.model === undefined ? {} : { model: definition.model }),
			...(definition.thinkingLevel === undefined ? {} : { thinkingLevel: definition.thinkingLevel }),
		})),
	};
}

/** 序列化成带缩进的 JSON 文本，导出文件直接写它。 */
export function serializeAutomationTransfer(definitions: readonly AutomationDefinition[]): string {
	return `${JSON.stringify(exportAutomationTransfer(definitions), null, 2)}\n`;
}

/** 解析并整体校验一份导入 JSON；日程会被规范化，任一条不合法即整份拒绝。 */
export function parseAutomationTransfer(text: string): AutomationTransferParseResult {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		return { ok: false, reason: "invalid-json" };
	}
	if (!isRecord(value)) {
		return { ok: false, reason: "invalid-shape" };
	}
	if (value.version !== AUTOMATION_TRANSFER_VERSION) {
		return { ok: false, reason: "unsupported-version" };
	}
	if (!Array.isArray(value.automations)) {
		return { ok: false, reason: "invalid-shape" };
	}
	const items: AutomationTransferItem[] = [];
	for (let index = 0; index < value.automations.length; index += 1) {
		const raw: unknown = value.automations[index];
		if (!isRecord(raw)) {
			return { ok: false, reason: "invalid-shape", index };
		}
		const name = typeof raw.name === "string" ? raw.name.trim() : "";
		const prompt = typeof raw.prompt === "string" ? raw.prompt.trim() : "";
		if (raw.cwd !== undefined && typeof raw.cwd !== "string") {
			return { ok: false, reason: "invalid-shape", index };
		}
		const cwd = typeof raw.cwd === "string" ? raw.cwd.trim() : "";
		const rruleInput = typeof raw.rrule === "string" ? raw.rrule : "";
		if (name.length === 0 || prompt.length === 0 || rruleInput.trim().length === 0) {
			return { ok: false, reason: "invalid-shape", index };
		}
		if (typeof raw.enabled !== "boolean") {
			return { ok: false, reason: "invalid-shape", index };
		}
		if (
			(raw.precheckCommand !== undefined && typeof raw.precheckCommand !== "string") ||
			(raw.reuseSession !== undefined && typeof raw.reuseSession !== "boolean") ||
			(raw.worktree !== undefined && typeof raw.worktree !== "boolean")
		) {
			return { ok: false, reason: "invalid-shape", index };
		}
		const model = parseModel(raw.model);
		const thinkingLevel = parseThinkingLevel(raw.thinkingLevel);
		const event = parseEvent(raw.event);
		if (model === null || thinkingLevel === null || event === null) {
			return { ok: false, reason: "invalid-shape", index };
		}
		const parsed = parseScheduleExpression(rruleInput);
		if (!parsed.ok) {
			return { ok: false, reason: "invalid-schedule", index };
		}
		if (raw.agentId !== undefined && (typeof raw.agentId !== "string" || raw.agentId.trim().length === 0)) {
			return { ok: false, reason: "invalid-shape", index };
		}
		const agentId = optionalString(raw.agentId);
		const precheckCommand = optionalString(raw.precheckCommand);
		items.push({
			name,
			prompt,
			rrule: parsed.rrule,
			enabled: raw.enabled,
			cwd,
			...(precheckCommand === undefined ? {} : { precheckCommand }),
			...(raw.reuseSession === true ? { reuseSession: true } : {}),
			...(raw.worktree === true ? { worktree: true } : {}),
			...(event === undefined ? {} : { event }),
			...(agentId === undefined ? {} : { agentId }),
			...(model === undefined ? {} : { model }),
			...(thinkingLevel === undefined ? {} : { thinkingLevel }),
		});
	}
	return { ok: true, transfer: { version: AUTOMATION_TRANSFER_VERSION, automations: items } };
}
