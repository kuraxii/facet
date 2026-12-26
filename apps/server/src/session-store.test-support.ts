/**
 * 测试用的会话记录桩。
 *
 * 端点、网关与权限的用例只关心请求怎么被路由与拒绝，不关心记录表里有什么；这里给一份
 * 空实现，省掉每个用例都开一个真的 SQLite 文件。
 */
import type { SessionEventPatch, SessionRecord, SessionStore } from "./session-store.ts";
import type { SessionTiers } from "./session-tier.ts";

/** 一份空的会话记录。列表为空，写入全部丢弃。 */
export function testSessionStore(records: readonly SessionRecord[] = []): SessionStore {
	const store = {
		path: ":memory:",
		list: () => [...records],
		get: (id: string) => records.find((record) => record.id === id),
		findByPath: (path: string) => records.find((record) => record.path === path),
		upsertEvent: () => {},
		upsertEvents: () => {},
		noteEvent: (_patch: SessionEventPatch) => {},
		remove: (_id: string) => {},
		claimSessionOwner: () => {},
		claimAutomationSession: () => {},
		ownedSessionFiles: () => [],
		listByOwner: () => [],
		automationSessionFiles: () => [],
		backfillAutomationSessionOwners: () => {},
		flush: async () => {},
		read: () => undefined,
		write: () => {},
		revive: () => {},
		ensureLocator: (locator: string) => ({ id: locator, path: locator }) as SessionRecord,
		reconcile: () => ({ removed: 0, orphaned: 0 }),
		listProjects: () => [],
		getProject: () => undefined,
		upsertProject: (path: string) => ({ path, name: undefined, createdAt: 0, lastUsedAt: 0 }),
		renameProject: () => undefined,
		removeProject: () => false,
		listWorktrees: () => [],
		getWorktreeByPath: () => undefined,
		upsertWorktree: (input: {
			id?: string;
			projectPath: string;
			path: string;
			branch: string;
			createdBranch?: string;
			baseRef: string;
			baseCommit: string;
			managed: boolean;
		}) => ({
			id: input.id ?? "wt-test",
			projectPath: input.projectPath,
			path: input.path,
			branch: input.branch,
			...(input.createdBranch === undefined ? {} : { createdBranch: input.createdBranch }),
			baseRef: input.baseRef,
			baseCommit: input.baseCommit,
			managed: input.managed,
			createdAt: 0,
			lastUsedAt: 0,
		}),
		touchWorktree: () => undefined,
		markWorktreeRemoved: () => false,
		setSessionProject: () => {},
		countNonArchivedSessionsForCwd: () => 0,
		close: async () => {},
	};
	return store as unknown as SessionStore;
}

/** 测试用的层级判定桩：一律算成活跃。 */
export function testSessionTiers(): SessionTiers {
	return {
		of: () => ({ tier: "active", since: null }),
		ofRecord: () => ({ tier: "active", since: null }),
	} as unknown as SessionTiers;
}
