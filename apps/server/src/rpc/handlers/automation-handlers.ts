/**
 * 自动化域的请求处理器。
 *
 * 参数形状由生成物校验；这里只做语义：目标目录按主机磁盘核对（与 `createSession` 同一条路），
 * 日程表达式必须落在子集里，服务层的业务错误翻成 `rejected`。
 */
import {
	type AutomationDraft,
	parseAutomationTransfer,
	parseScheduleExpression,
	type RequestResults,
} from "@facet/protocol";
import { type AutomationService, AutomationServiceError } from "../../automation-service.ts";
import { RequestError, type RpcContext } from "../context.ts";
import type { RequestHandlerMap } from "../gateway.ts";
import { resolveProjectDirectory } from "../helpers.ts";

/** 自动化域负责的方法。 */
type AutomationMethod =
	| "listAutomations"
	| "listAutomationRuns"
	| "exportAutomations"
	| "importAutomations"
	| "getAutomationSettings"
	| "saveAutomationSettings"
	| "saveAutomation"
	| "removeAutomation"
	| "runAutomationNow"
	| "cancelAutomationRun";

function serviceOf(context: RpcContext): AutomationService {
	const service = context.automations;
	if (service === undefined) {
		throw new RequestError("rejected", "Automations are not available on this host");
	}
	return service;
}

/** 把服务层的业务错误翻成协议拒绝，其余错误原样上抛。 */
function translate<T>(work: () => T): T {
	try {
		return work();
	} catch (error) {
		if (error instanceof AutomationServiceError) {
			throw new RequestError("rejected", error.message);
		}
		throw error;
	}
}

/** 异步版本的错误翻译。 */
async function translateAsync<T>(work: () => Promise<T>): Promise<T> {
	try {
		return await work();
	} catch (error) {
		if (error instanceof AutomationServiceError) {
			throw new RequestError("rejected", error.message);
		}
		throw error;
	}
}

export const automationHandlers: Pick<RequestHandlerMap, AutomationMethod> = {
	listAutomations: (_params, context): RequestResults["listAutomations"] => ({
		automations: serviceOf(context).listSummaries(),
	}),

	listAutomationRuns: (params, context): RequestResults["listAutomationRuns"] => ({
		runs: serviceOf(context).listRuns(params.automationId, params.limit),
	}),

	getAutomationSettings: (_params, context): RequestResults["getAutomationSettings"] => ({
		settings: serviceOf(context).getSettings(),
	}),

	saveAutomationSettings: (params, context): RequestResults["saveAutomationSettings"] => ({
		settings: translate(() => serviceOf(context).saveSettings(params.settings)),
	}),

	exportAutomations: (_params, context): RequestResults["exportAutomations"] => ({
		json: translate(() => serviceOf(context).exportAutomations()),
	}),

	importAutomations: async (params, context): Promise<RequestResults["importAutomations"]> => {
		const parsed = parseAutomationTransfer(params.json);
		if (!parsed.ok) {
			const where = parsed.index === undefined ? "" : ` at #${String(parsed.index + 1)}`;
			throw new RequestError("rejected", `Invalid automation file (${parsed.reason}${where})`);
		}
		const drafts: AutomationDraft[] = [];
		for (const item of parsed.transfer.automations) {
			const trimmedCwd = item.cwd.trim();
			const cwd = trimmedCwd.length === 0 ? "" : await resolveProjectDirectory(trimmedCwd);
			drafts.push({
				name: item.name,
				prompt: item.prompt,
				rrule: item.rrule,
				dtstart: 0,
				enabled: item.enabled,
				cwd,
				...(item.precheckCommand === undefined ? {} : { precheckCommand: item.precheckCommand }),
				...(item.reuseSession === true ? { reuseSession: true } : {}),
				...(item.worktree === true ? { worktree: true } : {}),
				...(item.event === undefined ? {} : { event: item.event }),
				...(item.agentId === undefined ? {} : { agentId: item.agentId }),
				...(item.model === undefined ? {} : { model: item.model }),
				...(item.thinkingLevel === undefined ? {} : { thinkingLevel: item.thinkingLevel }),
			});
		}
		const automations = translate(() => serviceOf(context).importAutomations(drafts));
		return { automations };
	},

	saveAutomation: async (params, context): Promise<RequestResults["saveAutomation"]> => {
		const draft = params.draft;
		if (draft.name.trim().length === 0 || draft.prompt.trim().length === 0) {
			throw new RequestError("rejected", "Name and prompt are required");
		}
		const parsed = parseScheduleExpression(draft.rrule);
		if (!parsed.ok) {
			throw new RequestError("rejected", `Invalid schedule (${parsed.reason})`);
		}
		const trimmedCwd = draft.cwd.trim();
		const cwd = trimmedCwd.length === 0 ? "" : await resolveProjectDirectory(trimmedCwd);
		const automation = translate(() => serviceOf(context).save({ ...draft, rrule: parsed.rrule, cwd }));
		return { automation };
	},

	removeAutomation: async (params, context): Promise<RequestResults["removeAutomation"]> => {
		await translateAsync(() => serviceOf(context).remove(params.id));
		return {};
	},

	runAutomationNow: (params, context): RequestResults["runAutomationNow"] => ({
		run: translate(() => serviceOf(context).runNow(params.id)),
	}),

	cancelAutomationRun: (params, context): RequestResults["cancelAutomationRun"] => ({
		cancelled: serviceOf(context).cancelRun(params.runId),
	}),
};
