/**
 * 权限档与参数校验，由 `packages/protocol/scripts/gen-checks.mjs` 生成。
 *
 * 不要手改这个文件：改 `src/schema/contracts.ts` 里的 Schema，再跑
 * `npm run gen:checks -w @facet/protocol`。生成物不引用 typebox，也不做任何运行时编译。
 */
import { hasValidContextIdentities } from "../context.ts";
import type { DispatchContract, RequestContract } from "../contract.ts";
import type {
	ActionFrame,
	AuthRejectedFrame,
	DispatchAckFrame,
	HelloFrame,
	PongFrame,
	RejectedActionFrame,
	ResponseFrame,
} from "../wire.ts";

/**
 * respondUi 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestRespondUi(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ((("sessionId" in value && "requestId" in value) && "response" in value) && ((typeof value.sessionId === "string" && typeof value.requestId === "string") && (((((((typeof value.response === "object" && value.response !== null && !(Array.isArray(value.response))) && ("kind" in value.response && (typeof value.response.kind === "string" && value.response.kind === "cancel"))) || ((typeof value.response === "object" && value.response !== null && !(Array.isArray(value.response))) && (("kind" in value.response && "value" in value.response) && ((typeof value.response.kind === "string" && value.response.kind === "select") && typeof value.response.value === "string")))) || ((typeof value.response === "object" && value.response !== null && !(Array.isArray(value.response))) && (("kind" in value.response && "confirmed" in value.response) && ((typeof value.response.kind === "string" && value.response.kind === "confirm") && typeof value.response.confirmed === "boolean")))) || ((typeof value.response === "object" && value.response !== null && !(Array.isArray(value.response))) && (("kind" in value.response && "value" in value.response) && ((typeof value.response.kind === "string" && value.response.kind === "input") && typeof value.response.value === "string")))) || ((typeof value.response === "object" && value.response !== null && !(Array.isArray(value.response))) && (("kind" in value.response && "value" in value.response) && ((typeof value.response.kind === "string" && value.response.kind === "editor") && typeof value.response.value === "string")))) || ((typeof value.response === "object" && value.response !== null && !(Array.isArray(value.response))) && (("kind" in value.response && "answers" in value.response) && ((typeof value.response.kind === "string" && value.response.kind === "form") && (Array.isArray(value.response.answers) && value.response.answers.every((element, index) => (((typeof element === "object" && element !== null && !(Array.isArray(element))) && (("id" in element && "selections" in element) && (((typeof element.id === "string" && (Array.isArray(element.selections) && element.selections.every((element, index) => (typeof element === "string")))) && (element.custom === undefined || (!("custom" in element) || typeof element.custom === "string"))) && (element.comment === undefined || (!("comment" in element) || typeof element.comment === "string"))))))))))))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.sessionId === "string" && source.sessionId.length > 0 &&
			typeof source.requestId === "string" && source.requestId.length > 0
		);
	};
}

const checkRequestRespondUi = buildRequestRespondUi();

/**
 * listSessions 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestListSessions(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (((value.cwd === undefined || (!("cwd" in value) || typeof value.cwd === "string")) && (value.agentId === undefined || (!("agentId" in value) || typeof value.agentId === "string"))) && (value.scope === undefined || (!("scope" in value) || ((typeof value.scope === "string" && value.scope === "workspace") || (typeof value.scope === "string" && value.scope === "archived")))))));
	return check_0;
}

const checkRequestListSessions = buildRequestListSessions();

/**
 * listCommands 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestListCommands(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("sessionId" in value && typeof value.sessionId === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.sessionId === "string" && source.sessionId.length > 0
		);
	};
}

const checkRequestListCommands = buildRequestListCommands();

/**
 * busySessions 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestBusySessions(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && true));
	return check_0;
}

const checkRequestBusySessions = buildRequestBusySessions();

/**
 * createSession 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestCreateSession(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ((((((((value.cwd === undefined || (!("cwd" in value) || typeof value.cwd === "string")) && (value.worktree === undefined || (!("worktree" in value) || ((typeof value.worktree === "object" && value.worktree !== null && !(Array.isArray(value.worktree))) && (value.worktree.baseRef === undefined || (!("baseRef" in value.worktree) || typeof value.worktree.baseRef === "string")))))) && (value.agentId === undefined || (!("agentId" in value) || typeof value.agentId === "string"))) && (value.model === undefined || (!("model" in value) || ((typeof value.model === "object" && value.model !== null && !(Array.isArray(value.model))) && (("provider" in value.model && "id" in value.model) && (typeof value.model.provider === "string" && typeof value.model.id === "string")))))) && (value.thinkingLevel === undefined || (!("thinkingLevel" in value) || (((((((typeof value.thinkingLevel === "string" && value.thinkingLevel === "off") || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "minimal")) || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "low")) || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "medium")) || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "high")) || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "xhigh")) || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "max"))))) && (value.tools === undefined || (!("tools" in value) || (Array.isArray(value.tools) && value.tools.every((element, index) => (typeof element === "string")))))) && (value.excludeTools === undefined || (!("excludeTools" in value) || (Array.isArray(value.excludeTools) && value.excludeTools.every((element, index) => (typeof element === "string")))))) && (value.name === undefined || (!("name" in value) || typeof value.name === "string")))));
	return check_0;
}

const checkRequestCreateSession = buildRequestCreateSession();

/**
 * openSession 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestOpenSession(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("sessionFile" in value && (typeof value.sessionFile === "string" && (value.cwd === undefined || (!("cwd" in value) || typeof value.cwd === "string"))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.sessionFile === "string" && source.sessionFile.length > 0
		);
	};
}

const checkRequestOpenSession = buildRequestOpenSession();

/**
 * forkSession 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestForkSession(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("sessionFile" in value && ((typeof value.sessionFile === "string" && (value.beforeEntryId === undefined || (!("beforeEntryId" in value) || typeof value.beforeEntryId === "string"))) && (value.cwd === undefined || (!("cwd" in value) || typeof value.cwd === "string"))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.sessionFile === "string" && source.sessionFile.length > 0
		);
	};
}

const checkRequestForkSession = buildRequestForkSession();

/**
 * createSideSession 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestCreateSideSession(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("fromSessionId" in value && (((typeof value.fromSessionId === "string" && (value.model === undefined || (!("model" in value) || ((typeof value.model === "object" && value.model !== null && !(Array.isArray(value.model))) && (("provider" in value.model && "id" in value.model) && (typeof value.model.provider === "string" && typeof value.model.id === "string")))))) && (value.thinkingLevel === undefined || (!("thinkingLevel" in value) || (((((((typeof value.thinkingLevel === "string" && value.thinkingLevel === "off") || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "minimal")) || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "low")) || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "medium")) || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "high")) || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "xhigh")) || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "max"))))) && (value.forceNew === undefined || (!("forceNew" in value) || typeof value.forceNew === "boolean"))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.fromSessionId === "string" && source.fromSessionId.length > 0
		);
	};
}

const checkRequestCreateSideSession = buildRequestCreateSideSession();

/**
 * releaseSession 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestReleaseSession(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("sessionId" in value && typeof value.sessionId === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.sessionId === "string" && source.sessionId.length > 0
		);
	};
}

const checkRequestReleaseSession = buildRequestReleaseSession();

/**
 * reloadSession 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestReloadSession(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("sessionId" in value && typeof value.sessionId === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.sessionId === "string" && source.sessionId.length > 0
		);
	};
}

const checkRequestReloadSession = buildRequestReloadSession();

/**
 * snapshot 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestSnapshot(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("sessionId" in value && typeof value.sessionId === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.sessionId === "string" && source.sessionId.length > 0
		);
	};
}

const checkRequestSnapshot = buildRequestSnapshot();

/**
 * contextDetails 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestContextDetails(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("sessionId" in value && typeof value.sessionId === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.sessionId === "string" && source.sessionId.length > 0
		);
	};
}

const checkRequestContextDetails = buildRequestContextDetails();

/**
 * entries 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestEntries(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("sessionId" in value && (((typeof value.sessionId === "string" && (value.cursor === undefined || (!("cursor" in value) || typeof value.cursor === "string"))) && (value.limit === undefined || (!("limit" in value) || Number.isFinite(value.limit)))) && (value.direction === undefined || (!("direction" in value) || ((typeof value.direction === "string" && value.direction === "older") || (typeof value.direction === "string" && value.direction === "newer"))))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.sessionId === "string" && source.sessionId.length > 0
		);
	};
}

const checkRequestEntries = buildRequestEntries();

/**
 * entriesWindow 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestEntriesWindow(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("sessionId" in value && "anchorEntryId" in value) && (((typeof value.sessionId === "string" && typeof value.anchorEntryId === "string") && (value.before === undefined || (!("before" in value) || Number.isFinite(value.before)))) && (value.after === undefined || (!("after" in value) || Number.isFinite(value.after)))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.sessionId === "string" && source.sessionId.length > 0 &&
			typeof source.anchorEntryId === "string" && source.anchorEntryId.length > 0
		);
	};
}

const checkRequestEntriesWindow = buildRequestEntriesWindow();

/**
 * sessionOutline 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestSessionOutline(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("sessionId" in value && typeof value.sessionId === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.sessionId === "string" && source.sessionId.length > 0
		);
	};
}

const checkRequestSessionOutline = buildRequestSessionOutline();

/**
 * entriesAfter 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestEntriesAfter(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("sessionId" in value && (typeof value.sessionId === "string" && (value.afterEntryId === undefined || (!("afterEntryId" in value) || typeof value.afterEntryId === "string"))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.sessionId === "string" && source.sessionId.length > 0
		);
	};
}

const checkRequestEntriesAfter = buildRequestEntriesAfter();

/**
 * subscribe 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestSubscribe(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("channel" in value && (typeof value.channel === "string" && (value.since === undefined || (!("since" in value) || Number.isFinite(value.since)))))));
	return check_0;
}

const checkRequestSubscribe = buildRequestSubscribe();

/**
 * unsubscribe 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestUnsubscribe(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("channel" in value && typeof value.channel === "string")));
	return check_0;
}

const checkRequestUnsubscribe = buildRequestUnsubscribe();

/**
 * models 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestModels(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (value.providerId === undefined || (!("providerId" in value) || typeof value.providerId === "string"))));
	return check_0;
}

const checkRequestModels = buildRequestModels();

/**
 * availableModels 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestAvailableModels(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && true));
	return check_0;
}

const checkRequestAvailableModels = buildRequestAvailableModels();

/**
 * providers 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestProviders(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && true));
	return check_0;
}

const checkRequestProviders = buildRequestProviders();

/**
 * listDirectory 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestListDirectory(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("cwd" in value && "path" in value) && (typeof value.cwd === "string" && typeof value.path === "string"))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.cwd === "string" && source.cwd.length > 0
		);
	};
}

const checkRequestListDirectory = buildRequestListDirectory();

/**
 * readFile 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestReadFile(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("cwd" in value && "path" in value) && (typeof value.cwd === "string" && typeof value.path === "string"))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.cwd === "string" && source.cwd.length > 0 &&
			typeof source.path === "string" && source.path.length > 0
		);
	};
}

const checkRequestReadFile = buildRequestReadFile();

/**
 * writeFile 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestWriteFile(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (((("cwd" in value && "path" in value) && "content" in value) && "expectedRevision" in value) && (((typeof value.cwd === "string" && typeof value.path === "string") && typeof value.content === "string") && typeof value.expectedRevision === "string"))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.cwd === "string" && source.cwd.length > 0 &&
			typeof source.path === "string" && source.path.length > 0 &&
			typeof source.expectedRevision === "string" && source.expectedRevision.length > 0
		);
	};
}

const checkRequestWriteFile = buildRequestWriteFile();

/**
 * gitStatus 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestGitStatus(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("cwd" in value && ((typeof value.cwd === "string" && (value.force === undefined || (!("force" in value) || typeof value.force === "boolean"))) && (value.scope === undefined || (!("scope" in value) || ((typeof value.scope === "string" && value.scope === "uncommitted") || (typeof value.scope === "string" && value.scope === "branch"))))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.cwd === "string" && source.cwd.length > 0
		);
	};
}

const checkRequestGitStatus = buildRequestGitStatus();

/**
 * gitDiff 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestGitDiff(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("cwd" in value && "path" in value) && (((typeof value.cwd === "string" && typeof value.path === "string") && (value.untracked === undefined || (!("untracked" in value) || typeof value.untracked === "boolean"))) && (value.scope === undefined || (!("scope" in value) || ((typeof value.scope === "string" && value.scope === "uncommitted") || (typeof value.scope === "string" && value.scope === "branch"))))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.cwd === "string" && source.cwd.length > 0 &&
			typeof source.path === "string" && source.path.length > 0
		);
	};
}

const checkRequestGitDiff = buildRequestGitDiff();

/**
 * gitCreateCommit 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestGitCreateCommit(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ((("cwd" in value && "message" in value) && "includeUnstaged" in value) && ((typeof value.cwd === "string" && typeof value.message === "string") && typeof value.includeUnstaged === "boolean"))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.cwd === "string" && source.cwd.length > 0 &&
			typeof source.message === "string" && source.message.length > 0
		);
	};
}

const checkRequestGitCreateCommit = buildRequestGitCreateCommit();

/**
 * gitAmendCommit 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestGitAmendCommit(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("cwd" in value && typeof value.cwd === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.cwd === "string" && source.cwd.length > 0
		);
	};
}

const checkRequestGitAmendCommit = buildRequestGitAmendCommit();

/**
 * gitPush 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestGitPush(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("cwd" in value && typeof value.cwd === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.cwd === "string" && source.cwd.length > 0
		);
	};
}

const checkRequestGitPush = buildRequestGitPush();

/**
 * gitBranches 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestGitBranches(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("cwd" in value && typeof value.cwd === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.cwd === "string" && source.cwd.length > 0
		);
	};
}

const checkRequestGitBranches = buildRequestGitBranches();

/**
 * gitCheckout 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestGitCheckout(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("cwd" in value && "branch" in value) && (typeof value.cwd === "string" && typeof value.branch === "string"))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.cwd === "string" && source.cwd.length > 0 &&
			typeof source.branch === "string" && source.branch.length > 0
		);
	};
}

const checkRequestGitCheckout = buildRequestGitCheckout();

/**
 * gitCommits 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestGitCommits(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("cwd" in value && (((typeof value.cwd === "string" && (value.force === undefined || (!("force" in value) || typeof value.force === "boolean"))) && (value.limit === undefined || (!("limit" in value) || (Number.isInteger(value.limit) && (!((Number.isFinite(value.limit) || typeof value.limit === "bigint")) || (value.limit <= 500 && value.limit >= 1)))))) && (value.skip === undefined || (!("skip" in value) || (Number.isInteger(value.skip) && (!((Number.isFinite(value.skip) || typeof value.skip === "bigint")) || value.skip >= 0))))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.cwd === "string" && source.cwd.length > 0
		);
	};
}

const checkRequestGitCommits = buildRequestGitCommits();

/**
 * gitCommit 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestGitCommit(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("cwd" in value && "sha" in value) && (typeof value.cwd === "string" && typeof value.sha === "string"))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.cwd === "string" && source.cwd.length > 0 &&
			typeof source.sha === "string" && source.sha.length > 0
		);
	};
}

const checkRequestGitCommit = buildRequestGitCommit();

/**
 * gitCommitDiff 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestGitCommitDiff(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ((("cwd" in value && "sha" in value) && "path" in value) && (((typeof value.cwd === "string" && typeof value.sha === "string") && typeof value.path === "string") && (value.oldPath === undefined || (!("oldPath" in value) || typeof value.oldPath === "string"))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.cwd === "string" && source.cwd.length > 0 &&
			typeof source.sha === "string" && source.sha.length > 0 &&
			typeof source.path === "string" && source.path.length > 0
		);
	};
}

const checkRequestGitCommitDiff = buildRequestGitCommitDiff();

/**
 * revealPath 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestRevealPath(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("path" in value && typeof value.path === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.path === "string" && source.path.length > 0
		);
	};
}

const checkRequestRevealPath = buildRequestRevealPath();

/**
 * pinSession 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestPinSession(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("sessionFile" in value && "pinned" in value) && (typeof value.sessionFile === "string" && typeof value.pinned === "boolean"))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.sessionFile === "string" && source.sessionFile.length > 0
		);
	};
}

const checkRequestPinSession = buildRequestPinSession();

/**
 * settleSession 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestSettleSession(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("sessionFile" in value && typeof value.sessionFile === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.sessionFile === "string" && source.sessionFile.length > 0
		);
	};
}

const checkRequestSettleSession = buildRequestSettleSession();

/**
 * unsettleSession 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestUnsettleSession(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("sessionFile" in value && typeof value.sessionFile === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.sessionFile === "string" && source.sessionFile.length > 0
		);
	};
}

const checkRequestUnsettleSession = buildRequestUnsettleSession();

/**
 * archiveSession 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestArchiveSession(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("sessionFile" in value && typeof value.sessionFile === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.sessionFile === "string" && source.sessionFile.length > 0
		);
	};
}

const checkRequestArchiveSession = buildRequestArchiveSession();

/**
 * unarchiveSession 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestUnarchiveSession(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("sessionFile" in value && typeof value.sessionFile === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.sessionFile === "string" && source.sessionFile.length > 0
		);
	};
}

const checkRequestUnarchiveSession = buildRequestUnarchiveSession();

/**
 * renameSession 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestRenameSession(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("sessionFile" in value && (typeof value.sessionFile === "string" && (value.name === undefined || (!("name" in value) || typeof value.name === "string"))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.sessionFile === "string" && source.sessionFile.length > 0
		);
	};
}

const checkRequestRenameSession = buildRequestRenameSession();

/**
 * autoRenameSession 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestAutoRenameSession(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("sessionFile" in value && typeof value.sessionFile === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.sessionFile === "string" && source.sessionFile.length > 0
		);
	};
}

const checkRequestAutoRenameSession = buildRequestAutoRenameSession();

/**
 * deleteSession 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestDeleteSession(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("sessionFile" in value && typeof value.sessionFile === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.sessionFile === "string" && source.sessionFile.length > 0
		);
	};
}

const checkRequestDeleteSession = buildRequestDeleteSession();

/**
 * markSessionsSeen 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestMarkSessionsSeen(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("sessionFiles" in value && (Array.isArray(value.sessionFiles) && value.sessionFiles.every((element, index) => (typeof element === "string"))))));
	return check_0;
}

const checkRequestMarkSessionsSeen = buildRequestMarkSessionsSeen();

/**
 * listProjects 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestListProjects(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && true));
	return check_0;
}

const checkRequestListProjects = buildRequestListProjects();

/**
 * addProject 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestAddProject(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("cwd" in value && (typeof value.cwd === "string" && (value.name === undefined || (!("name" in value) || typeof value.name === "string"))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.cwd === "string" && source.cwd.length > 0
		);
	};
}

const checkRequestAddProject = buildRequestAddProject();

/**
 * renameProject 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestRenameProject(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("path" in value && (typeof value.path === "string" && (value.name === undefined || (!("name" in value) || typeof value.name === "string"))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.path === "string" && source.path.length > 0
		);
	};
}

const checkRequestRenameProject = buildRequestRenameProject();

/**
 * removeProject 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestRemoveProject(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("path" in value && typeof value.path === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.path === "string" && source.path.length > 0
		);
	};
}

const checkRequestRemoveProject = buildRequestRemoveProject();

/**
 * listWorktrees 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestListWorktrees(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (value.projectPath === undefined || (!("projectPath" in value) || typeof value.projectPath === "string"))));
	return check_0;
}

const checkRequestListWorktrees = buildRequestListWorktrees();

/**
 * removeWorktree 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestRemoveWorktree(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("path" in value && ((typeof value.path === "string" && (value.force === undefined || (!("force" in value) || typeof value.force === "boolean"))) && (value.deleteBranch === undefined || (!("deleteBranch" in value) || typeof value.deleteBranch === "boolean"))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.path === "string" && source.path.length > 0
		);
	};
}

const checkRequestRemoveWorktree = buildRequestRemoveWorktree();

/**
 * getSettings 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestGetSettings(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && true));
	return check_0;
}

const checkRequestGetSettings = buildRequestGetSettings();

/**
 * updateSettings 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestUpdateSettings(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("settings" in value && ((typeof value.settings === "object" && value.settings !== null && !(Array.isArray(value.settings))) && true))));
	return check_0;
}

const checkRequestUpdateSettings = buildRequestUpdateSettings();

/**
 * getAgentsPrompt 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestGetAgentsPrompt(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && true));
	return check_0;
}

const checkRequestGetAgentsPrompt = buildRequestGetAgentsPrompt();

/**
 * setAgentsPrompt 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestSetAgentsPrompt(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("content" in value && typeof value.content === "string")));
	return check_0;
}

const checkRequestSetAgentsPrompt = buildRequestSetAgentsPrompt();

/**
 * syncAgentsPromptToPi 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestSyncAgentsPromptToPi(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("content" in value && typeof value.content === "string")));
	return check_0;
}

const checkRequestSyncAgentsPromptToPi = buildRequestSyncAgentsPromptToPi();

/**
 * getAppendPrompt 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestGetAppendPrompt(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && true));
	return check_0;
}

const checkRequestGetAppendPrompt = buildRequestGetAppendPrompt();

/**
 * setAppendPrompt 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestSetAppendPrompt(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("content" in value && typeof value.content === "string")));
	return check_0;
}

const checkRequestSetAppendPrompt = buildRequestSetAppendPrompt();

/**
 * getRemoteAccess 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestGetRemoteAccess(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && true));
	return check_0;
}

const checkRequestGetRemoteAccess = buildRequestGetRemoteAccess();

/**
 * setRemoteAccess 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestSetRemoteAccess(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("enabled" in value && (typeof value.enabled === "boolean" && (value.port === undefined || (!("port" in value) || (Number.isInteger(value.port) && (!((Number.isFinite(value.port) || typeof value.port === "bigint")) || (value.port <= 65535 && value.port >= 1)))))))));
	return check_0;
}

const checkRequestSetRemoteAccess = buildRequestSetRemoteAccess();

/**
 * createPairingCode 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestCreatePairingCode(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && true));
	return check_0;
}

const checkRequestCreatePairingCode = buildRequestCreatePairingCode();

/**
 * revokePairedDevice 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestRevokePairedDevice(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("deviceId" in value && typeof value.deviceId === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.deviceId === "string" && source.deviceId.length > 0
		);
	};
}

const checkRequestRevokePairedDevice = buildRequestRevokePairedDevice();

/**
 * getAgentDefaults 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestGetAgentDefaults(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && true));
	return check_0;
}

const checkRequestGetAgentDefaults = buildRequestGetAgentDefaults();

/**
 * setAgentDefaults 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestSetAgentDefaults(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (((value.model === undefined || (!("model" in value) || ((typeof value.model === "object" && value.model !== null && !(Array.isArray(value.model))) && (("provider" in value.model && "id" in value.model) && (typeof value.model.provider === "string" && typeof value.model.id === "string"))))) && (value.thinkingLevel === undefined || (!("thinkingLevel" in value) || ((((((((typeof value.thinkingLevel === "string" && value.thinkingLevel === "off") || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "minimal")) || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "low")) || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "medium")) || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "high")) || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "xhigh")) || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "max")) || value.thinkingLevel === null)))) && (value.autoCompaction === undefined || (!("autoCompaction" in value) || typeof value.autoCompaction === "boolean")))));
	return check_0;
}

const checkRequestSetAgentDefaults = buildRequestSetAgentDefaults();

/**
 * saveCredential 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestSaveCredential(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("providerId" in value && "apiKey" in value) && (typeof value.providerId === "string" && typeof value.apiKey === "string"))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.providerId === "string" && source.providerId.length > 0 &&
			typeof source.apiKey === "string" && source.apiKey.length > 0
		);
	};
}

const checkRequestSaveCredential = buildRequestSaveCredential();

/**
 * deleteCredential 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestDeleteCredential(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("providerId" in value && typeof value.providerId === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.providerId === "string" && source.providerId.length > 0
		);
	};
}

const checkRequestDeleteCredential = buildRequestDeleteCredential();

/**
 * providerLoginStart 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestProviderLoginStart(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("providerId" in value && (typeof value.providerId === "string" && (value.authType === undefined || (!("authType" in value) || ((typeof value.authType === "string" && value.authType === "oauth") || (typeof value.authType === "string" && value.authType === "api_key"))))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.providerId === "string" && source.providerId.length > 0
		);
	};
}

const checkRequestProviderLoginStart = buildRequestProviderLoginStart();

/**
 * providerLoginRespond 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestProviderLoginRespond(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ((("loginId" in value && "promptId" in value) && "value" in value) && ((typeof value.loginId === "string" && typeof value.promptId === "string") && (typeof value.value === "string" || value.value === null)))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.loginId === "string" && source.loginId.length > 0
		);
	};
}

const checkRequestProviderLoginRespond = buildRequestProviderLoginRespond();

/**
 * providerLoginCancel 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestProviderLoginCancel(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("loginId" in value && typeof value.loginId === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.loginId === "string" && source.loginId.length > 0
		);
	};
}

const checkRequestProviderLoginCancel = buildRequestProviderLoginCancel();

/**
 * diagnostics 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestDiagnostics(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && true));
	return check_0;
}

const checkRequestDiagnostics = buildRequestDiagnostics();

/**
 * testModel 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestTestModel(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("provider" in value && "id" in value) && (typeof value.provider === "string" && typeof value.id === "string"))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.provider === "string" && source.provider.length > 0 &&
			typeof source.id === "string" && source.id.length > 0
		);
	};
}

const checkRequestTestModel = buildRequestTestModel();

/**
 * listCustomProviders 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestListCustomProviders(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && true));
	return check_0;
}

const checkRequestListCustomProviders = buildRequestListCustomProviders();

/**
 * fetchProviderModels 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestFetchProviderModels(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("baseUrl" in value && (((typeof value.baseUrl === "string" && (value.providerId === undefined || (!("providerId" in value) || typeof value.providerId === "string"))) && (value.apiKey === undefined || (!("apiKey" in value) || typeof value.apiKey === "string"))) && (value.api === undefined || (!("api" in value) || typeof value.api === "string"))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.baseUrl === "string" && source.baseUrl.length > 0
		);
	};
}

const checkRequestFetchProviderModels = buildRequestFetchProviderModels();

/**
 * saveCustomProvider 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestSaveCustomProvider(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("provider" in value && ((typeof value.provider === "object" && value.provider !== null && !(Array.isArray(value.provider))) && ((((("id" in value.provider && "name" in value.provider) && "baseUrl" in value.provider) && "api" in value.provider) && "models" in value.provider) && ((((typeof value.provider.id === "string" && typeof value.provider.name === "string") && typeof value.provider.baseUrl === "string") && typeof value.provider.api === "string") && (Array.isArray(value.provider.models) && value.provider.models.every((element, index) => (((typeof element === "object" && element !== null && !(Array.isArray(element))) && ("id" in element && (((((typeof element.id === "string" && (element.name === undefined || (!("name" in element) || typeof element.name === "string"))) && (element.thinkingLevels === undefined || (!("thinkingLevels" in element) || (Array.isArray(element.thinkingLevels) && element.thinkingLevels.every((element, index) => ((((((((typeof element === "string" && element === "off") || (typeof element === "string" && element === "minimal")) || (typeof element === "string" && element === "low")) || (typeof element === "string" && element === "medium")) || (typeof element === "string" && element === "high")) || (typeof element === "string" && element === "xhigh")) || (typeof element === "string" && element === "max")))))))) && (element.input === undefined || (!("input" in element) || (Array.isArray(element.input) && element.input.every((element, index) => (((typeof element === "string" && element === "text") || (typeof element === "string" && element === "image")))))))) && (element.contextWindow === undefined || (!("contextWindow" in element) || Number.isFinite(element.contextWindow)))) && (element.maxTokens === undefined || (!("maxTokens" in element) || Number.isFinite(element.maxTokens)))))))))))))));
	return check_0;
}

const checkRequestSaveCustomProvider = buildRequestSaveCustomProvider();

/**
 * removeCustomProvider 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestRemoveCustomProvider(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("providerId" in value && typeof value.providerId === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.providerId === "string" && source.providerId.length > 0
		);
	};
}

const checkRequestRemoveCustomProvider = buildRequestRemoveCustomProvider();

/**
 * listAgents 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestListAgents(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && true));
	return check_0;
}

const checkRequestListAgents = buildRequestListAgents();

/**
 * probeAgent 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestProbeAgent(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("agentId" in value && typeof value.agentId === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.agentId === "string" && source.agentId.length > 0
		);
	};
}

const checkRequestProbeAgent = buildRequestProbeAgent();

/**
 * getAcpDraftConfig 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestGetAcpDraftConfig(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("agentId" in value && (((typeof value.agentId === "string" && (value.cwd === undefined || (!("cwd" in value) || typeof value.cwd === "string"))) && (value.configId === undefined || (!("configId" in value) || typeof value.configId === "string"))) && (value.configValue === undefined || (!("configValue" in value) || typeof value.configValue === "string"))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.agentId === "string" && source.agentId.length > 0
		);
	};
}

const checkRequestGetAcpDraftConfig = buildRequestGetAcpDraftConfig();

/**
 * acpLoginStart 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestAcpLoginStart(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("agentId" in value && typeof value.agentId === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.agentId === "string" && source.agentId.length > 0
		);
	};
}

const checkRequestAcpLoginStart = buildRequestAcpLoginStart();

/**
 * acpLoginSubmit 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestAcpLoginSubmit(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("loginId" in value && "code" in value) && (typeof value.loginId === "string" && typeof value.code === "string"))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.loginId === "string" && source.loginId.length > 0 &&
			typeof source.code === "string" && source.code.length > 0
		);
	};
}

const checkRequestAcpLoginSubmit = buildRequestAcpLoginSubmit();

/**
 * acpLoginCancel 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestAcpLoginCancel(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("loginId" in value && typeof value.loginId === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.loginId === "string" && source.loginId.length > 0
		);
	};
}

const checkRequestAcpLoginCancel = buildRequestAcpLoginCancel();

/**
 * getMcpConfig 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestGetMcpConfig(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (value.cwd === undefined || (!("cwd" in value) || typeof value.cwd === "string"))));
	return check_0;
}

const checkRequestGetMcpConfig = buildRequestGetMcpConfig();

/**
 * saveMcpServer 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestSaveMcpServer(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("name" in value && "config" in value) && ((((typeof value.name === "string" && ((typeof value.config === "object" && value.config !== null && !(Array.isArray(value.config))) && ((((((((((((((value.config.type === undefined || (!("type" in value.config) || (((typeof value.config.type === "string" && value.config.type === "stdio") || (typeof value.config.type === "string" && value.config.type === "http")) || (typeof value.config.type === "string" && value.config.type === "streamable-http")))) && (value.config.command === undefined || (!("command" in value.config) || typeof value.config.command === "string"))) && (value.config.args === undefined || (!("args" in value.config) || (Array.isArray(value.config.args) && value.config.args.every((element, index) => (typeof element === "string")))))) && (value.config.env === undefined || (!("env" in value.config) || ((typeof value.config.env === "object" && value.config.env !== null && !(Array.isArray(value.config.env))) && true)))) && (value.config.cwd === undefined || (!("cwd" in value.config) || typeof value.config.cwd === "string"))) && (value.config.url === undefined || (!("url" in value.config) || typeof value.config.url === "string"))) && (value.config.headers === undefined || (!("headers" in value.config) || ((typeof value.config.headers === "object" && value.config.headers !== null && !(Array.isArray(value.config.headers))) && true)))) && (value.config.oauth === undefined || (!("oauth" in value.config) || ((typeof value.config.oauth === "object" && value.config.oauth !== null && !(Array.isArray(value.config.oauth))) && true)))) && (value.config.auth === undefined || (!("auth" in value.config) || ((typeof value.config.auth === "object" && value.config.auth !== null && !(Array.isArray(value.config.auth))) && true)))) && (value.config.enabled === undefined || (!("enabled" in value.config) || typeof value.config.enabled === "boolean"))) && (value.config.timeout === undefined || (!("timeout" in value.config) || Number.isFinite(value.config.timeout)))) && (value.config.description === undefined || (!("description" in value.config) || typeof value.config.description === "string"))) && (value.config.exposure === undefined || (!("exposure" in value.config) || ((((typeof value.config.exposure === "string" && value.config.exposure === "codemode") || (typeof value.config.exposure === "string" && value.config.exposure === "deferred")) || (typeof value.config.exposure === "string" && value.config.exposure === "direct")) || (typeof value.config.exposure === "string" && value.config.exposure === "hidden"))))) && (value.config.toolExposure === undefined || (!("toolExposure" in value.config) || ((typeof value.config.toolExposure === "object" && value.config.toolExposure !== null && !(Array.isArray(value.config.toolExposure))) && true)))))) && (value.scope === undefined || (!("scope" in value) || ((typeof value.scope === "string" && value.scope === "global") || (typeof value.scope === "string" && value.scope === "project"))))) && (value.cwd === undefined || (!("cwd" in value) || typeof value.cwd === "string"))) && (value.previousName === undefined || (!("previousName" in value) || typeof value.previousName === "string"))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.name === "string" && source.name.length > 0
		);
	};
}

const checkRequestSaveMcpServer = buildRequestSaveMcpServer();

/**
 * setMcpProjectOverride 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestSetMcpProjectOverride(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ((("cwd" in value && "name" in value) && "patch" in value) && ((typeof value.cwd === "string" && typeof value.name === "string") && (((typeof value.patch === "object" && value.patch !== null && !(Array.isArray(value.patch))) && (((value.patch.enabled === undefined || (!("enabled" in value.patch) || typeof value.patch.enabled === "boolean")) && (value.patch.exposure === undefined || (!("exposure" in value.patch) || ((((typeof value.patch.exposure === "string" && value.patch.exposure === "codemode") || (typeof value.patch.exposure === "string" && value.patch.exposure === "deferred")) || (typeof value.patch.exposure === "string" && value.patch.exposure === "direct")) || (typeof value.patch.exposure === "string" && value.patch.exposure === "hidden"))))) && (value.patch.toolExposure === undefined || (!("toolExposure" in value.patch) || ((typeof value.patch.toolExposure === "object" && value.patch.toolExposure !== null && !(Array.isArray(value.patch.toolExposure))) && true))))) || value.patch === null)))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.cwd === "string" && source.cwd.length > 0 &&
			typeof source.name === "string" && source.name.length > 0
		);
	};
}

const checkRequestSetMcpProjectOverride = buildRequestSetMcpProjectOverride();

/**
 * removeMcpServer 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestRemoveMcpServer(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("name" in value && ((typeof value.name === "string" && (value.scope === undefined || (!("scope" in value) || ((typeof value.scope === "string" && value.scope === "global") || (typeof value.scope === "string" && value.scope === "project"))))) && (value.cwd === undefined || (!("cwd" in value) || typeof value.cwd === "string"))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.name === "string" && source.name.length > 0
		);
	};
}

const checkRequestRemoveMcpServer = buildRequestRemoveMcpServer();

/**
 * probeMcpServer 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestProbeMcpServer(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("name" in value && (typeof value.name === "string" && (value.cwd === undefined || (!("cwd" in value) || typeof value.cwd === "string"))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.name === "string" && source.name.length > 0
		);
	};
}

const checkRequestProbeMcpServer = buildRequestProbeMcpServer();

/**
 * importMcpServers 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestImportMcpServers(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("jsonText" in value && (((typeof value.jsonText === "string" && (value.scope === undefined || (!("scope" in value) || ((typeof value.scope === "string" && value.scope === "global") || (typeof value.scope === "string" && value.scope === "project"))))) && (value.cwd === undefined || (!("cwd" in value) || typeof value.cwd === "string"))) && (value.overwrite === undefined || (!("overwrite" in value) || typeof value.overwrite === "boolean"))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.jsonText === "string" && source.jsonText.length > 0
		);
	};
}

const checkRequestImportMcpServers = buildRequestImportMcpServers();

/**
 * mcpOAuthStart 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestMcpOAuthStart(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("name" in value && (typeof value.name === "string" && (value.cwd === undefined || (!("cwd" in value) || typeof value.cwd === "string"))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.name === "string" && source.name.length > 0
		);
	};
}

const checkRequestMcpOAuthStart = buildRequestMcpOAuthStart();

/**
 * mcpOAuthStatus 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestMcpOAuthStatus(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("loginId" in value && typeof value.loginId === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.loginId === "string" && source.loginId.length > 0
		);
	};
}

const checkRequestMcpOAuthStatus = buildRequestMcpOAuthStatus();

/**
 * mcpOAuthSubmitRedirect 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestMcpOAuthSubmitRedirect(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("loginId" in value && "redirectUrl" in value) && (typeof value.loginId === "string" && typeof value.redirectUrl === "string"))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.loginId === "string" && source.loginId.length > 0 &&
			typeof source.redirectUrl === "string" && source.redirectUrl.length > 0
		);
	};
}

const checkRequestMcpOAuthSubmitRedirect = buildRequestMcpOAuthSubmitRedirect();

/**
 * mcpOAuthCancel 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestMcpOAuthCancel(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("loginId" in value && typeof value.loginId === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.loginId === "string" && source.loginId.length > 0
		);
	};
}

const checkRequestMcpOAuthCancel = buildRequestMcpOAuthCancel();

/**
 * mcpOAuthLogout 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestMcpOAuthLogout(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("name" in value && (typeof value.name === "string" && (value.cwd === undefined || (!("cwd" in value) || typeof value.cwd === "string"))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.name === "string" && source.name.length > 0
		);
	};
}

const checkRequestMcpOAuthLogout = buildRequestMcpOAuthLogout();

/**
 * listAutomations 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestListAutomations(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && true));
	return check_0;
}

const checkRequestListAutomations = buildRequestListAutomations();

/**
 * getAutomationSettings 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestGetAutomationSettings(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && true));
	return check_0;
}

const checkRequestGetAutomationSettings = buildRequestGetAutomationSettings();

/**
 * exportAutomations 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestExportAutomations(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && true));
	return check_0;
}

const checkRequestExportAutomations = buildRequestExportAutomations();

/**
 * importAutomations 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestImportAutomations(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("json" in value && typeof value.json === "string")));
	return check_0;
}

const checkRequestImportAutomations = buildRequestImportAutomations();

/**
 * saveAutomationSettings 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestSaveAutomationSettings(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("settings" in value && ((typeof value.settings === "object" && value.settings !== null && !(Array.isArray(value.settings))) && ("maxConcurrent" in value.settings && (Number.isFinite(value.settings.maxConcurrent) && (value.settings.maxConcurrent <= 16 && value.settings.maxConcurrent >= 1)))))));
	return check_0;
}

const checkRequestSaveAutomationSettings = buildRequestSaveAutomationSettings();

/**
 * listAutomationRuns 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestListAutomationRuns(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("automationId" in value && (typeof value.automationId === "string" && (value.limit === undefined || (!("limit" in value) || (Number.isFinite(value.limit) && (value.limit <= 200 && value.limit >= 1))))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.automationId === "string" && source.automationId.length > 0
		);
	};
}

const checkRequestListAutomationRuns = buildRequestListAutomationRuns();

/**
 * saveAutomation 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestSaveAutomation(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("draft" in value && ((typeof value.draft === "object" && value.draft !== null && !(Array.isArray(value.draft))) && (((((("name" in value.draft && "prompt" in value.draft) && "rrule" in value.draft) && "dtstart" in value.draft) && "enabled" in value.draft) && "cwd" in value.draft) && ((((((((((((((value.draft.id === undefined || (!("id" in value.draft) || typeof value.draft.id === "string")) && typeof value.draft.name === "string") && typeof value.draft.prompt === "string") && typeof value.draft.rrule === "string") && Number.isFinite(value.draft.dtstart)) && typeof value.draft.enabled === "boolean") && typeof value.draft.cwd === "string") && (value.draft.precheckCommand === undefined || (!("precheckCommand" in value.draft) || typeof value.draft.precheckCommand === "string"))) && (value.draft.reuseSession === undefined || (!("reuseSession" in value.draft) || typeof value.draft.reuseSession === "boolean"))) && (value.draft.worktree === undefined || (!("worktree" in value.draft) || typeof value.draft.worktree === "boolean"))) && (value.draft.event === undefined || (!("event" in value.draft) || ((((typeof value.draft.event === "object" && value.draft.event !== null && !(Array.isArray(value.draft.event))) && ("kind" in value.draft.event && (typeof value.draft.event.kind === "string" && value.draft.event.kind === "git-commit"))) || ((typeof value.draft.event === "object" && value.draft.event !== null && !(Array.isArray(value.draft.event))) && ("kind" in value.draft.event && ((typeof value.draft.event.kind === "string" && value.draft.event.kind === "file-change") && (value.draft.event.path === undefined || (!("path" in value.draft.event) || typeof value.draft.event.path === "string")))))) || ((typeof value.draft.event === "object" && value.draft.event !== null && !(Array.isArray(value.draft.event))) && (("kind" in value.draft.event && "command" in value.draft.event) && ((typeof value.draft.event.kind === "string" && value.draft.event.kind === "command-failed") && typeof value.draft.event.command === "string"))))))) && (value.draft.agentId === undefined || (!("agentId" in value.draft) || typeof value.draft.agentId === "string"))) && (value.draft.model === undefined || (!("model" in value.draft) || ((typeof value.draft.model === "object" && value.draft.model !== null && !(Array.isArray(value.draft.model))) && (("provider" in value.draft.model && "id" in value.draft.model) && (typeof value.draft.model.provider === "string" && typeof value.draft.model.id === "string")))))) && (value.draft.thinkingLevel === undefined || (!("thinkingLevel" in value.draft) || (((((((typeof value.draft.thinkingLevel === "string" && value.draft.thinkingLevel === "off") || (typeof value.draft.thinkingLevel === "string" && value.draft.thinkingLevel === "minimal")) || (typeof value.draft.thinkingLevel === "string" && value.draft.thinkingLevel === "low")) || (typeof value.draft.thinkingLevel === "string" && value.draft.thinkingLevel === "medium")) || (typeof value.draft.thinkingLevel === "string" && value.draft.thinkingLevel === "high")) || (typeof value.draft.thinkingLevel === "string" && value.draft.thinkingLevel === "xhigh")) || (typeof value.draft.thinkingLevel === "string" && value.draft.thinkingLevel === "max"))))))))));
	return check_0;
}

const checkRequestSaveAutomation = buildRequestSaveAutomation();

/**
 * removeAutomation 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestRemoveAutomation(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("id" in value && typeof value.id === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.id === "string" && source.id.length > 0
		);
	};
}

const checkRequestRemoveAutomation = buildRequestRemoveAutomation();

/**
 * runAutomationNow 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestRunAutomationNow(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("id" in value && typeof value.id === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.id === "string" && source.id.length > 0
		);
	};
}

const checkRequestRunAutomationNow = buildRequestRunAutomationNow();

/**
 * cancelAutomationRun 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestCancelAutomationRun(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("runId" in value && typeof value.runId === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.runId === "string" && source.runId.length > 0
		);
	};
}

const checkRequestCancelAutomationRun = buildRequestCancelAutomationRun();

/**
 * listTerminals 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestListTerminals(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && true));
	return check_0;
}

const checkRequestListTerminals = buildRequestListTerminals();

/**
 * listTerminalProfiles 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestListTerminalProfiles(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && true));
	return check_0;
}

const checkRequestListTerminalProfiles = buildRequestListTerminalProfiles();

/**
 * listSkills 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestListSkills(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && true));
	return check_0;
}

const checkRequestListSkills = buildRequestListSkills();

/**
 * listPackages 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestListPackages(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && true));
	return check_0;
}

const checkRequestListPackages = buildRequestListPackages();

/**
 * installPackage 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestInstallPackage(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("source" in value && typeof value.source === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.source === "string" && source.source.length > 0
		);
	};
}

const checkRequestInstallPackage = buildRequestInstallPackage();

/**
 * removePackage 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestRemovePackage(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("source" in value && typeof value.source === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.source === "string" && source.source.length > 0
		);
	};
}

const checkRequestRemovePackage = buildRequestRemovePackage();

/**
 * updatePackages 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestUpdatePackages(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (value.source === undefined || (!("source" in value) || typeof value.source === "string"))));
	return check_0;
}

const checkRequestUpdatePackages = buildRequestUpdatePackages();

/**
 * listPlugins 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestListPlugins(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && true));
	return check_0;
}

const checkRequestListPlugins = buildRequestListPlugins();

/**
 * getPluginDetail 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestGetPluginDetail(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("pluginId" in value && typeof value.pluginId === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.pluginId === "string" && source.pluginId.length > 0
		);
	};
}

const checkRequestGetPluginDetail = buildRequestGetPluginDetail();

/**
 * installPlugin 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestInstallPlugin(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("source" in value && typeof value.source === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.source === "string" && source.source.length > 0
		);
	};
}

const checkRequestInstallPlugin = buildRequestInstallPlugin();

/**
 * checkPluginUpdates 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestCheckPluginUpdates(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && true));
	return check_0;
}

const checkRequestCheckPluginUpdates = buildRequestCheckPluginUpdates();

/**
 * updatePlugin 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestUpdatePlugin(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (value.pluginId === undefined || (!("pluginId" in value) || typeof value.pluginId === "string"))));
	return check_0;
}

const checkRequestUpdatePlugin = buildRequestUpdatePlugin();

/**
 * removePlugin 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestRemovePlugin(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("pluginId" in value && typeof value.pluginId === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.pluginId === "string" && source.pluginId.length > 0
		);
	};
}

const checkRequestRemovePlugin = buildRequestRemovePlugin();

/**
 * setPluginEnabled 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestSetPluginEnabled(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("pluginId" in value && "enabled" in value) && (typeof value.pluginId === "string" && typeof value.enabled === "boolean"))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.pluginId === "string" && source.pluginId.length > 0
		);
	};
}

const checkRequestSetPluginEnabled = buildRequestSetPluginEnabled();

/**
 * setPluginPinned 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestSetPluginPinned(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("pluginId" in value && "pinned" in value) && (typeof value.pluginId === "string" && typeof value.pinned === "boolean"))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.pluginId === "string" && source.pluginId.length > 0
		);
	};
}

const checkRequestSetPluginPinned = buildRequestSetPluginPinned();

/**
 * getPluginPageHtml 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestGetPluginPageHtml(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("pluginId" in value && "pageId" in value) && (typeof value.pluginId === "string" && typeof value.pageId === "string"))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.pluginId === "string" && source.pluginId.length > 0 &&
			typeof source.pageId === "string" && source.pageId.length > 0
		);
	};
}

const checkRequestGetPluginPageHtml = buildRequestGetPluginPageHtml();

/**
 * invokePluginRpc 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestInvokePluginRpc(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("pluginId" in value && "method" in value) && ((typeof value.pluginId === "string" && typeof value.method === "string") && (value.params === undefined || (!("params" in value) || true))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.pluginId === "string" && source.pluginId.length > 0 &&
			typeof source.method === "string" && source.method.length > 0
		);
	};
}

const checkRequestInvokePluginRpc = buildRequestInvokePluginRpc();

/**
 * createTerminal 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestCreateTerminal(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ((("cwd" in value && "cols" in value) && "rows" in value) && (((typeof value.cwd === "string" && (Number.isFinite(value.cols) && value.cols >= 1)) && (Number.isFinite(value.rows) && value.rows >= 1)) && (value.shell === undefined || (!("shell" in value) || typeof value.shell === "string"))))));
	return check_0;
}

const checkRequestCreateTerminal = buildRequestCreateTerminal();

/**
 * writeTerminal 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestWriteTerminal(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("id" in value && "data" in value) && (typeof value.id === "string" && typeof value.data === "string"))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.id === "string" && source.id.length > 0
		);
	};
}

const checkRequestWriteTerminal = buildRequestWriteTerminal();

/**
 * resizeTerminal 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestResizeTerminal(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ((("id" in value && "cols" in value) && "rows" in value) && ((typeof value.id === "string" && (Number.isFinite(value.cols) && value.cols >= 1)) && (Number.isFinite(value.rows) && value.rows >= 1)))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.id === "string" && source.id.length > 0
		);
	};
}

const checkRequestResizeTerminal = buildRequestResizeTerminal();

/**
 * killTerminal 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestKillTerminal(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("id" in value && typeof value.id === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.id === "string" && source.id.length > 0
		);
	};
}

const checkRequestKillTerminal = buildRequestKillTerminal();

/**
 * ackTerminal 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestAckTerminal(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("id" in value && "seq" in value) && (typeof value.id === "string" && Number.isFinite(value.seq)))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.id === "string" && source.id.length > 0
		);
	};
}

const checkRequestAckTerminal = buildRequestAckTerminal();

/**
 * serializeTerminal 的参数判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildRequestSerializeTerminal(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("id" in value && typeof value.id === "string")));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.id === "string" && source.id.length > 0
		);
	};
}

const checkRequestSerializeTerminal = buildRequestSerializeTerminal();

/**
 * chat/turnStarted 的动作判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildDispatchChatTurnStarted(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("type" in value && "text" in value) && ((((((typeof value.type === "string" && value.type === "chat/turnStarted") && typeof value.text === "string") && (value.images === undefined || (!("images" in value) || (Array.isArray(value.images) && value.images.every((element, index) => (((typeof element === "object" && element !== null && !(Array.isArray(element))) && ((("type" in element && "data" in element) && "mimeType" in element) && (((((typeof element.type === "string" && element.type === "image") && typeof element.data === "string") && typeof element.mimeType === "string") && (element.id === undefined || (!("id" in element) || typeof element.id === "string"))) && (element.name === undefined || (!("name" in element) || typeof element.name === "string"))))))))))) && (value.refs === undefined || (!("refs" in value) || (Array.isArray(value.refs) && (value.refs.every((element, index) => ((((((typeof element === "object" && element !== null && !(Array.isArray(element))) && (("kind" in element && "path" in element) && (((((((typeof element.kind === "string" && element.kind === "file") && (element.id === undefined || (!("id" in element) || typeof element.id === "string"))) && (element.placement === undefined || (!("placement" in element) || ((typeof element.placement === "string" && element.placement === "chip") || (typeof element.placement === "string" && element.placement === "inline"))))) && typeof element.path === "string") && (element.start === undefined || (!("start" in element) || Number.isFinite(element.start)))) && (element.end === undefined || (!("end" in element) || Number.isFinite(element.end)))) && (element.symbol === undefined || (!("symbol" in element) || typeof element.symbol === "string"))))) || ((typeof element === "object" && element !== null && !(Array.isArray(element))) && ((("kind" in element && "path" in element) && "body" in element) && (((((((typeof element.kind === "string" && element.kind === "file-comment") && (element.id === undefined || (!("id" in element) || typeof element.id === "string"))) && (element.placement === undefined || (!("placement" in element) || ((typeof element.placement === "string" && element.placement === "chip") || (typeof element.placement === "string" && element.placement === "inline"))))) && typeof element.path === "string") && (element.start === undefined || (!("start" in element) || Number.isFinite(element.start)))) && (element.end === undefined || (!("end" in element) || Number.isFinite(element.end)))) && typeof element.body === "string")))) || ((typeof element === "object" && element !== null && !(Array.isArray(element))) && (((("kind" in element && "id" in element) && "source" in element) && "text" in element) && ((((((((typeof element.kind === "string" && element.kind === "quote") && typeof element.id === "string") && (element.placement === undefined || (!("placement" in element) || ((typeof element.placement === "string" && element.placement === "chip") || (typeof element.placement === "string" && element.placement === "inline"))))) && ((((typeof element.source === "string" && element.source === "message") || (typeof element.source === "string" && element.source === "terminal")) || (typeof element.source === "string" && element.source === "file")) || (typeof element.source === "string" && element.source === "browser"))) && (element.ref === undefined || (!("ref" in element) || typeof element.ref === "string"))) && (element.label === undefined || (!("label" in element) || typeof element.label === "string"))) && typeof element.text === "string") && (element.body === undefined || (!("body" in element) || typeof element.body === "string")))))) || ((typeof element === "object" && element !== null && !(Array.isArray(element))) && (((("kind" in element && "origin" in element) && "label" in element) && "subject" in element) && ((((((((typeof element.kind === "string" && element.kind === "note") && (element.id === undefined || (!("id" in element) || typeof element.id === "string"))) && (element.placement === undefined || (!("placement" in element) || ((typeof element.placement === "string" && element.placement === "chip") || (typeof element.placement === "string" && element.placement === "inline"))))) && typeof element.origin === "string") && typeof element.label === "string") && typeof element.subject === "string") && (element.href === undefined || (!("href" in element) || typeof element.href === "string"))) && (element.body === undefined || (!("body" in element) || typeof element.body === "string")))))))) && value.refs.length <= 64))))) && (value.mentions === undefined || (!("mentions" in value) || (Array.isArray(value.mentions) && (value.mentions.every((element, index) => (((typeof element === "object" && element !== null && !(Array.isArray(element))) && ((("start" in element && "end" in element) && "refId" in element) && ((Number.isFinite(element.start) && Number.isFinite(element.end)) && typeof element.refId === "string"))))) && value.mentions.length <= 256))))) && (value.streamingBehavior === undefined || (!("streamingBehavior" in value) || ((typeof value.streamingBehavior === "string" && value.streamingBehavior === "steer") || (typeof value.streamingBehavior === "string" && value.streamingBehavior === "followUp"))))))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		return (
			hasValidContextIdentities(value as never)
		);
	};
}

const checkDispatchChatTurnStarted = buildDispatchChatTurnStarted();

/**
 * chat/turnCancelled 的动作判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildDispatchChatTurnCancelled(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("type" in value && (typeof value.type === "string" && value.type === "chat/turnCancelled"))));
	return check_0;
}

const checkDispatchChatTurnCancelled = buildDispatchChatTurnCancelled();

/**
 * chat/revertTo 的动作判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildDispatchChatRevertTo(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("type" in value && "entryId" in value) && ((typeof value.type === "string" && value.type === "chat/revertTo") && typeof value.entryId === "string"))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.entryId === "string" && source.entryId.length > 0
		);
	};
}

const checkDispatchChatRevertTo = buildDispatchChatRevertTo();

/**
 * session/titleChanged 的动作判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildDispatchSessionTitleChanged(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("type" in value && "title" in value) && ((typeof value.type === "string" && value.type === "session/titleChanged") && typeof value.title === "string"))));
	return check_0;
}

const checkDispatchSessionTitleChanged = buildDispatchSessionTitleChanged();

/**
 * session/pendingMessageSet 的动作判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildDispatchSessionPendingMessageSet(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ((("type" in value && "kind" in value) && "text" in value) && (((typeof value.type === "string" && value.type === "session/pendingMessageSet") && ((typeof value.kind === "string" && value.kind === "steering") || (typeof value.kind === "string" && value.kind === "queued"))) && typeof value.text === "string"))));
	return check_0;
}

const checkDispatchSessionPendingMessageSet = buildDispatchSessionPendingMessageSet();

/**
 * session/queueCleared 的动作判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildDispatchSessionQueueCleared(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("type" in value && (typeof value.type === "string" && value.type === "session/queueCleared"))));
	return check_0;
}

const checkDispatchSessionQueueCleared = buildDispatchSessionQueueCleared();

/**
 * session/followUpPromoted 的动作判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildDispatchSessionFollowUpPromoted(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("type" in value && "index" in value) && ((typeof value.type === "string" && value.type === "session/followUpPromoted") && Number.isFinite(value.index)))));
	return check_0;
}

const checkDispatchSessionFollowUpPromoted = buildDispatchSessionFollowUpPromoted();

/**
 * session/followUpRemoved 的动作判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildDispatchSessionFollowUpRemoved(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("type" in value && "index" in value) && ((typeof value.type === "string" && value.type === "session/followUpRemoved") && Number.isFinite(value.index)))));
	return check_0;
}

const checkDispatchSessionFollowUpRemoved = buildDispatchSessionFollowUpRemoved();

/**
 * session/steeringDemoted 的动作判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildDispatchSessionSteeringDemoted(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("type" in value && (typeof value.type === "string" && value.type === "session/steeringDemoted"))));
	return check_0;
}

const checkDispatchSessionSteeringDemoted = buildDispatchSessionSteeringDemoted();

/**
 * session/compact 的动作判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildDispatchSessionCompact(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("type" in value && (typeof value.type === "string" && value.type === "session/compact"))));
	return check_0;
}

const checkDispatchSessionCompact = buildDispatchSessionCompact();

/**
 * session/configChanged 的动作判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildDispatchSessionConfigChanged(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("type" in value && (((((typeof value.type === "string" && value.type === "session/configChanged") && (value.model === undefined || (!("model" in value) || ((typeof value.model === "object" && value.model !== null && !(Array.isArray(value.model))) && (("provider" in value.model && "id" in value.model) && (typeof value.model.provider === "string" && typeof value.model.id === "string")))))) && (value.thinkingLevel === undefined || (!("thinkingLevel" in value) || (((((((typeof value.thinkingLevel === "string" && value.thinkingLevel === "off") || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "minimal")) || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "low")) || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "medium")) || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "high")) || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "xhigh")) || (typeof value.thinkingLevel === "string" && value.thinkingLevel === "max"))))) && (value.activeToolNames === undefined || (!("activeToolNames" in value) || (Array.isArray(value.activeToolNames) && value.activeToolNames.every((element, index) => (typeof element === "string")))))) && (value.persist === undefined || (!("persist" in value) || typeof value.persist === "boolean"))))));
	return check_0;
}

const checkDispatchSessionConfigChanged = buildDispatchSessionConfigChanged();

/**
 * session/acpModeSet 的动作判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildDispatchSessionAcpModeSet(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (("type" in value && "modeId" in value) && ((typeof value.type === "string" && value.type === "session/acpModeSet") && typeof value.modeId === "string"))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.modeId === "string" && source.modeId.length > 0
		);
	};
}

const checkDispatchSessionAcpModeSet = buildDispatchSessionAcpModeSet();

/**
 * session/acpConfigOptionSet 的动作判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildDispatchSessionAcpConfigOptionSet(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ((("type" in value && "configId" in value) && "value" in value) && (((typeof value.type === "string" && value.type === "session/acpConfigOptionSet") && typeof value.configId === "string") && typeof value.value === "string"))));
	return (value: unknown): boolean => {
		if (!check_0(value)) return false;
		const source = value as Record<string, unknown>;
		return (
			typeof source.configId === "string" && source.configId.length > 0
		);
	};
}

const checkDispatchSessionAcpConfigOptionSet = buildDispatchSessionAcpConfigOptionSet();

/**
 * hello 的信封判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildFrameHello(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ((((((((("type" in value && "protocolVersion" in value) && "hostId" in value) && "hostName" in value) && "clientId" in value) && "role" in value) && "canManage" in value) && "agentDir" in value) && "capabilities" in value) && (((((((((typeof value.type === "string" && value.type === "hello") && Number.isFinite(value.protocolVersion)) && typeof value.hostId === "string") && typeof value.hostName === "string") && typeof value.clientId === "string") && (((typeof value.role === "string" && value.role === "admin") || (typeof value.role === "string" && value.role === "operator")) || (typeof value.role === "string" && value.role === "viewer"))) && typeof value.canManage === "boolean") && typeof value.agentDir === "string") && (Array.isArray(value.capabilities) && value.capabilities.every((element, index) => (typeof element === "string")))))));
	return check_0;
}

const checkFrameHello = buildFrameHello();

/**
 * response 的信封判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildFrameResponse(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => (((typeof value === "object" && value !== null && !(Array.isArray(value))) && (((("type" in value && "id" in value) && "ok" in value) && "data" in value) && ((((typeof value.type === "string" && value.type === "response") && typeof value.id === "string") && (typeof value.ok === "boolean" && value.ok === true)) && true))) || ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (((("type" in value && "id" in value) && "ok" in value) && "error" in value) && ((((typeof value.type === "string" && value.type === "response") && typeof value.id === "string") && (typeof value.ok === "boolean" && value.ok === false)) && ((typeof value.error === "object" && value.error !== null && !(Array.isArray(value.error))) && (("code" in value.error && "message" in value.error) && (typeof value.error.code === "string" && typeof value.error.message === "string"))))))));
	return check_0;
}

const checkFrameResponse = buildFrameResponse();

/**
 * dispatchAck 的信封判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildFrameDispatchAck(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (((("type" in value && "channel" in value) && "actionType" in value) && "origin" in value) && (((((typeof value.type === "string" && value.type === "dispatch_ack") && typeof value.channel === "string") && typeof value.actionType === "string") && ((typeof value.origin === "object" && value.origin !== null && !(Array.isArray(value.origin))) && (("clientId" in value.origin && "clientSeq" in value.origin) && (typeof value.origin.clientId === "string" && Number.isFinite(value.origin.clientSeq))))) && (value.handled === undefined || (!("handled" in value) || typeof value.handled === "boolean"))))));
	return check_0;
}

const checkFrameDispatchAck = buildFrameDispatchAck();

/**
 * actionFrame 的信封判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildFrameActionFrame(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && (((("type" in value && "channel" in value) && "action" in value) && "serverSeq" in value) && (((((((typeof value.type === "string" && value.type === "action") && typeof value.channel === "string") && ((typeof value.action === "object" && value.action !== null && !(Array.isArray(value.action))) && ("type" in value.action && typeof value.action.type === "string"))) && Number.isFinite(value.serverSeq)) && (value.origin === undefined || (!("origin" in value) || (((typeof value.origin === "object" && value.origin !== null && !(Array.isArray(value.origin))) && (("clientId" in value.origin && "clientSeq" in value.origin) && (typeof value.origin.clientId === "string" && Number.isFinite(value.origin.clientSeq)))) || value.origin === null)))) && (value.rejectionReason === undefined || (!("rejectionReason" in value) || typeof value.rejectionReason === "string"))) && (value.rejectionCode === undefined || (!("rejectionCode" in value) || typeof value.rejectionCode === "string"))))));
	return check_0;
}

const checkFrameActionFrame = buildFrameActionFrame();

/**
 * rejected 的信封判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildFrameRejected(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ((((("type" in value && "channel" in value) && "action" in value) && "serverSeq" in value) && "rejectionReason" in value) && (((((((typeof value.type === "string" && value.type === "action") && typeof value.channel === "string") && ((typeof value.action === "object" && value.action !== null && !(Array.isArray(value.action))) && ("type" in value.action && typeof value.action.type === "string"))) && Number.isFinite(value.serverSeq)) && (value.origin === undefined || (!("origin" in value) || (((typeof value.origin === "object" && value.origin !== null && !(Array.isArray(value.origin))) && (("clientId" in value.origin && "clientSeq" in value.origin) && (typeof value.origin.clientId === "string" && Number.isFinite(value.origin.clientSeq)))) || value.origin === null)))) && typeof value.rejectionReason === "string") && (value.rejectionCode === undefined || (!("rejectionCode" in value) || typeof value.rejectionCode === "string"))))));
	return check_0;
}

const checkFrameRejected = buildFrameRejected();

/**
 * authRejected 的信封判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildFrameAuthRejected(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ((("type" in value && "code" in value) && "message" in value) && (((typeof value.type === "string" && value.type === "auth_rejected") && (((typeof value.code === "string" && value.code === "incompatible_protocol") || (typeof value.code === "string" && value.code === "auth_required")) || (typeof value.code === "string" && value.code === "token_mismatch"))) && typeof value.message === "string"))));
	return check_0;
}

const checkFrameAuthRejected = buildFrameAuthRejected();

/**
 * pong 的信封判断。
 *
 * 生成代码，不要手改；改 Schema 之后重新跑 `npm run gen:checks`。
 */
function buildFramePong(): (value: unknown) => boolean {
	// @ts-ignore
	const check_0 = ((value) => ((typeof value === "object" && value !== null && !(Array.isArray(value))) && ("type" in value && ((typeof value.type === "string" && value.type === "pong") && (value.ts === undefined || (!("ts" in value) || Number.isFinite(value.ts)))))));
	return check_0;
}

const checkFramePong = buildFramePong();

/** 方法名到契约的表。查不到就是未知方法。 */
export const REQUEST_CONTRACTS: Readonly<Record<string, RequestContract | undefined>> = {
	"respondUi": { auth: "write", check: checkRequestRespondUi },
	"listSessions": { auth: "public", check: checkRequestListSessions },
	"listCommands": { auth: "public", check: checkRequestListCommands },
	"busySessions": { auth: "public", check: checkRequestBusySessions },
	"createSession": { auth: "write", check: checkRequestCreateSession },
	"openSession": { auth: "public", check: checkRequestOpenSession },
	"forkSession": { auth: "write", check: checkRequestForkSession },
	"createSideSession": { auth: "write", check: checkRequestCreateSideSession },
	"releaseSession": { auth: "write", check: checkRequestReleaseSession },
	"reloadSession": { auth: "write", check: checkRequestReloadSession },
	"snapshot": { auth: "public", check: checkRequestSnapshot },
	"contextDetails": { auth: "public", check: checkRequestContextDetails },
	"entries": { auth: "public", check: checkRequestEntries },
	"entriesWindow": { auth: "public", check: checkRequestEntriesWindow },
	"sessionOutline": { auth: "public", check: checkRequestSessionOutline },
	"entriesAfter": { auth: "public", check: checkRequestEntriesAfter },
	"subscribe": { auth: "public", check: checkRequestSubscribe },
	"unsubscribe": { auth: "public", check: checkRequestUnsubscribe },
	"models": { auth: "public", check: checkRequestModels },
	"availableModels": { auth: "public", check: checkRequestAvailableModels },
	"providers": { auth: "public", check: checkRequestProviders },
	"listDirectory": { auth: "public", check: checkRequestListDirectory },
	"readFile": { auth: "public", check: checkRequestReadFile },
	"writeFile": { auth: "write", check: checkRequestWriteFile },
	"gitStatus": { auth: "public", check: checkRequestGitStatus },
	"gitDiff": { auth: "public", check: checkRequestGitDiff },
	"gitCreateCommit": { auth: "write", check: checkRequestGitCreateCommit },
	"gitAmendCommit": { auth: "write", check: checkRequestGitAmendCommit },
	"gitPush": { auth: "write", check: checkRequestGitPush },
	"gitBranches": { auth: "public", check: checkRequestGitBranches },
	"gitCheckout": { auth: "write", check: checkRequestGitCheckout },
	"gitCommits": { auth: "public", check: checkRequestGitCommits },
	"gitCommit": { auth: "public", check: checkRequestGitCommit },
	"gitCommitDiff": { auth: "public", check: checkRequestGitCommitDiff },
	"revealPath": { auth: "admin", check: checkRequestRevealPath },
	"pinSession": { auth: "write", check: checkRequestPinSession },
	"settleSession": { auth: "write", check: checkRequestSettleSession },
	"unsettleSession": { auth: "write", check: checkRequestUnsettleSession },
	"archiveSession": { auth: "write", check: checkRequestArchiveSession },
	"unarchiveSession": { auth: "write", check: checkRequestUnarchiveSession },
	"renameSession": { auth: "write", check: checkRequestRenameSession },
	"autoRenameSession": { auth: "write", check: checkRequestAutoRenameSession },
	"deleteSession": { auth: "write", check: checkRequestDeleteSession },
	"markSessionsSeen": { auth: "public", check: checkRequestMarkSessionsSeen },
	"listProjects": { auth: "public", check: checkRequestListProjects },
	"addProject": { auth: "write", check: checkRequestAddProject },
	"renameProject": { auth: "write", check: checkRequestRenameProject },
	"removeProject": { auth: "write", check: checkRequestRemoveProject },
	"listWorktrees": { auth: "public", check: checkRequestListWorktrees },
	"removeWorktree": { auth: "write", check: checkRequestRemoveWorktree },
	"getSettings": { auth: "public", check: checkRequestGetSettings },
	"updateSettings": { auth: "admin", check: checkRequestUpdateSettings },
	"getAgentsPrompt": { auth: "public", check: checkRequestGetAgentsPrompt },
	"setAgentsPrompt": { auth: "admin", check: checkRequestSetAgentsPrompt },
	"syncAgentsPromptToPi": { auth: "admin", check: checkRequestSyncAgentsPromptToPi },
	"getAppendPrompt": { auth: "public", check: checkRequestGetAppendPrompt },
	"setAppendPrompt": { auth: "admin", check: checkRequestSetAppendPrompt },
	"getRemoteAccess": { auth: "admin", check: checkRequestGetRemoteAccess },
	"setRemoteAccess": { auth: "admin", check: checkRequestSetRemoteAccess },
	"createPairingCode": { auth: "admin", check: checkRequestCreatePairingCode },
	"revokePairedDevice": { auth: "admin", check: checkRequestRevokePairedDevice },
	"getAgentDefaults": { auth: "public", check: checkRequestGetAgentDefaults },
	"setAgentDefaults": { auth: "admin", check: checkRequestSetAgentDefaults },
	"saveCredential": { auth: "admin", check: checkRequestSaveCredential },
	"deleteCredential": { auth: "admin", check: checkRequestDeleteCredential },
	"providerLoginStart": { auth: "admin", check: checkRequestProviderLoginStart },
	"providerLoginRespond": { auth: "admin", check: checkRequestProviderLoginRespond },
	"providerLoginCancel": { auth: "admin", check: checkRequestProviderLoginCancel },
	"diagnostics": { auth: "admin", check: checkRequestDiagnostics },
	"testModel": { auth: "admin", check: checkRequestTestModel },
	"listCustomProviders": { auth: "public", check: checkRequestListCustomProviders },
	"fetchProviderModels": { auth: "admin", check: checkRequestFetchProviderModels },
	"saveCustomProvider": { auth: "admin", check: checkRequestSaveCustomProvider },
	"removeCustomProvider": { auth: "admin", check: checkRequestRemoveCustomProvider },
	"listAgents": { auth: "public", check: checkRequestListAgents },
	"probeAgent": { auth: "admin", check: checkRequestProbeAgent },
	"getAcpDraftConfig": { auth: "public", check: checkRequestGetAcpDraftConfig },
	"acpLoginStart": { auth: "admin", check: checkRequestAcpLoginStart },
	"acpLoginSubmit": { auth: "admin", check: checkRequestAcpLoginSubmit },
	"acpLoginCancel": { auth: "admin", check: checkRequestAcpLoginCancel },
	"getMcpConfig": { auth: "public", check: checkRequestGetMcpConfig },
	"saveMcpServer": { auth: "admin", check: checkRequestSaveMcpServer },
	"setMcpProjectOverride": { auth: "admin", check: checkRequestSetMcpProjectOverride },
	"removeMcpServer": { auth: "admin", check: checkRequestRemoveMcpServer },
	"probeMcpServer": { auth: "admin", check: checkRequestProbeMcpServer },
	"importMcpServers": { auth: "admin", check: checkRequestImportMcpServers },
	"mcpOAuthStart": { auth: "admin", check: checkRequestMcpOAuthStart },
	"mcpOAuthStatus": { auth: "admin", check: checkRequestMcpOAuthStatus },
	"mcpOAuthSubmitRedirect": { auth: "admin", check: checkRequestMcpOAuthSubmitRedirect },
	"mcpOAuthCancel": { auth: "admin", check: checkRequestMcpOAuthCancel },
	"mcpOAuthLogout": { auth: "admin", check: checkRequestMcpOAuthLogout },
	"listAutomations": { auth: "public", check: checkRequestListAutomations },
	"getAutomationSettings": { auth: "public", check: checkRequestGetAutomationSettings },
	"exportAutomations": { auth: "public", check: checkRequestExportAutomations },
	"importAutomations": { auth: "write", check: checkRequestImportAutomations },
	"saveAutomationSettings": { auth: "write", check: checkRequestSaveAutomationSettings },
	"listAutomationRuns": { auth: "public", check: checkRequestListAutomationRuns },
	"saveAutomation": { auth: "write", check: checkRequestSaveAutomation },
	"removeAutomation": { auth: "write", check: checkRequestRemoveAutomation },
	"runAutomationNow": { auth: "write", check: checkRequestRunAutomationNow },
	"cancelAutomationRun": { auth: "write", check: checkRequestCancelAutomationRun },
	"listTerminals": { auth: "public", check: checkRequestListTerminals },
	"listTerminalProfiles": { auth: "public", check: checkRequestListTerminalProfiles },
	"listSkills": { auth: "public", check: checkRequestListSkills },
	"listPackages": { auth: "public", check: checkRequestListPackages },
	"installPackage": { auth: "admin", check: checkRequestInstallPackage },
	"removePackage": { auth: "admin", check: checkRequestRemovePackage },
	"updatePackages": { auth: "admin", check: checkRequestUpdatePackages },
	"listPlugins": { auth: "public", check: checkRequestListPlugins },
	"getPluginDetail": { auth: "public", check: checkRequestGetPluginDetail },
	"installPlugin": { auth: "admin", check: checkRequestInstallPlugin },
	"checkPluginUpdates": { auth: "public", check: checkRequestCheckPluginUpdates },
	"updatePlugin": { auth: "admin", check: checkRequestUpdatePlugin },
	"removePlugin": { auth: "admin", check: checkRequestRemovePlugin },
	"setPluginEnabled": { auth: "admin", check: checkRequestSetPluginEnabled },
	"setPluginPinned": { auth: "write", check: checkRequestSetPluginPinned },
	"getPluginPageHtml": { auth: "public", check: checkRequestGetPluginPageHtml },
	"invokePluginRpc": { auth: "write", check: checkRequestInvokePluginRpc },
	"createTerminal": { auth: "write", check: checkRequestCreateTerminal },
	"writeTerminal": { auth: "write", check: checkRequestWriteTerminal },
	"resizeTerminal": { auth: "write", check: checkRequestResizeTerminal },
	"killTerminal": { auth: "write", check: checkRequestKillTerminal },
	"ackTerminal": { auth: "public", check: checkRequestAckTerminal },
	"serializeTerminal": { auth: "public", check: checkRequestSerializeTerminal },
};

/** 主机推送的帧信封；生成物带类型谓词，调用方拿到的就是对应类型。 */
export const SERVER_FRAME_CONTRACTS = {
	hello: checkFrameHello as (value: unknown) => value is HelloFrame,
	response: checkFrameResponse as (value: unknown) => value is ResponseFrame,
	dispatchAck: checkFrameDispatchAck as (value: unknown) => value is DispatchAckFrame,
	actionFrame: checkFrameActionFrame as (value: unknown) => value is ActionFrame,
	rejected: checkFrameRejected as (value: unknown) => value is RejectedActionFrame,
	authRejected: checkFrameAuthRejected as (value: unknown) => value is AuthRejectedFrame,
	pong: checkFramePong as (value: unknown) => value is PongFrame,
} as const;

/** 客户端可派发动作到契约的表。查不到就是主机内部事件，端点不得接受。 */
export const DISPATCH_CONTRACTS: Readonly<Record<string, DispatchContract | undefined>> = {
	"chat/turnStarted": { auth: "write", check: checkDispatchChatTurnStarted },
	"chat/turnCancelled": { auth: "write", check: checkDispatchChatTurnCancelled },
	"chat/revertTo": { auth: "write", check: checkDispatchChatRevertTo },
	"session/titleChanged": { auth: "write", check: checkDispatchSessionTitleChanged },
	"session/pendingMessageSet": { auth: "write", check: checkDispatchSessionPendingMessageSet },
	"session/queueCleared": { auth: "write", check: checkDispatchSessionQueueCleared },
	"session/followUpPromoted": { auth: "write", check: checkDispatchSessionFollowUpPromoted },
	"session/followUpRemoved": { auth: "write", check: checkDispatchSessionFollowUpRemoved },
	"session/steeringDemoted": { auth: "write", check: checkDispatchSessionSteeringDemoted },
	"session/compact": { auth: "write", check: checkDispatchSessionCompact },
	"session/configChanged": { auth: "write", check: checkDispatchSessionConfigChanged },
	"session/acpModeSet": { auth: "write", check: checkDispatchSessionAcpModeSet },
	"session/acpConfigOptionSet": { auth: "write", check: checkDispatchSessionAcpConfigOptionSet },
};
