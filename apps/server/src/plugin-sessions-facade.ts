/**
 * 宿主插件受控会话门面的生产实现。
 *
 * 将会话归属隔离、既有会话保护、`hidden` 缺省保留语义以及频道双订阅清理从 `index.ts` 外置，
 * 便于独立单测覆盖。
 */
import type { PiAgentFactory } from "@facet/agent";
import { type Entry, makeChannel } from "@facet/protocol";
import type { PluginSessionsFacade } from "./plugin-host.ts";
import type { SessionHub } from "./session-hub.ts";
import { isPluginOwnerOf, pluginOwnerOf, type SessionStore, toSessionSummary } from "./session-store.ts";
import type { SessionTiers } from "./session-tier.ts";

/** 构造插件会话门面所需的宿主依赖。 */
export interface PluginSessionsFacadeDeps {
	/** 会话记录库 */
	sessionStore: Pick<SessionStore, "list" | "listByOwner" | "findByPath" | "ownedSessionFiles">;
	/** 会话登记与频道调度中心 */
	hub: Pick<
		SessionHub,
		| "statusOf"
		| "createSession"
		| "openSession"
		| "turnTicket"
		| "withSession"
		| "cancelPendingTurns"
		| "hold"
		| "agent"
		| "subscribe"
		| "unsubscribe"
		| "renameSession"
	>;
	/** 会话层级判定 */
	tiers: Pick<SessionTiers, "of">;
	/** 代理工厂（用于查询可用模型列表） */
	factory: Pick<PiAgentFactory, "availableModels">;
	/** 物理删除会话文件列表并返回删除条数 */
	deleteSessionFiles: (files: string[]) => Promise<number>;
}

/** 为指定插件 ID 构造隔离的会话操作门面。 */
export function createPluginSessionsFacade(
	pluginId: string,
	deps: PluginSessionsFacadeDeps,
): PluginSessionsFacade {
	const { sessionStore, hub, tiers, factory, deleteSessionFiles } = deps;
	return {
		listSessions: async () =>
			sessionStore
				.list("workspace")
				.filter((record) => !record.hidden)
				.map((record) => ({
					summary: toSessionSummary(record),
					status: hub.statusOf(record.path),
					tier: tiers.of(record.path),
					pinned: record.pinnedAt !== undefined,
				})),
		listOwnedSessions: async (scope) =>
			sessionStore
				.listByOwner(pluginOwnerOf(pluginId, scope), { prefix: scope === undefined })
				.map((record) => ({
					summary: toSessionSummary(record),
					status: hub.statusOf(record.path),
					tier: tiers.of(record.path),
					pinned: record.pinnedAt !== undefined,
				})),
		createSession: async (opts) => {
			const { scope, hidden = true, ...launch } = opts ?? {};
			return await hub.createSession({
				...launch,
				ownership: { owner: pluginOwnerOf(pluginId, scope), hidden },
			});
		},
		openSession: async (sessionFile, opts) => {
			const existing = sessionStore.findByPath(sessionFile);
			// 保护既有非本插件会话（如用户普通可见会话、自动化或其他插件会话），禁止插件改写其归属
			const canUpdateOwnership = existing === undefined || isPluginOwnerOf(existing.owner, pluginId);
			const hasOwnershipPatch = opts?.scope !== undefined || opts?.hidden !== undefined;
			const ownershipPatch =
				canUpdateOwnership && hasOwnershipPatch
					? {
							ownership: {
								owner:
									opts?.scope !== undefined
										? pluginOwnerOf(pluginId, opts.scope)
										: (existing?.owner ?? pluginOwnerOf(pluginId)),
								// 未显式指定 hidden 时保持既有可见性；新记录默认可见
								hidden: opts?.hidden ?? existing?.hidden ?? false,
							},
						}
					: {};
			return await hub.openSession(sessionFile, opts?.cwd, ownershipPatch);
		},
		sendMessage: async (sessionId, text, opts) => {
			const ticket = hub.turnTicket(sessionId);
			await hub.withSession(sessionId, async (agent) => {
				if (ticket.cancelled()) {
					return;
				}
				await agent.prompt(text, {
					...(opts?.images !== undefined && opts.images.length > 0 ? { images: opts.images } : {}),
					...(opts?.streamingBehavior === undefined ? {} : { streamingBehavior: opts.streamingBehavior }),
				});
			});
		},
		abortSession: async (sessionId) => {
			hub.cancelPendingTurns(sessionId);
			const lease = hub.hold(sessionId);
			try {
				await hub.agent(sessionId).abort();
			} finally {
				lease.release();
			}
		},
		subscribeSession: async (sessionId, listener) => {
			const chatChannel = makeChannel("chat", sessionId);
			const sessionChannel = makeChannel("session", sessionId);
			const sink = { id: `plugin:${pluginId}`, send: listener };
			await hub.subscribe(chatChannel, undefined, sink);
			try {
				await hub.subscribe(sessionChannel, undefined, sink);
			} catch (error) {
				hub.unsubscribe(chatChannel, sink);
				throw error;
			}
			let disposed = false;
			return () => {
				if (disposed) return;
				disposed = true;
				hub.unsubscribe(chatChannel, sink);
				hub.unsubscribe(sessionChannel, sink);
			};
		},
		holdSession: (sessionId) => {
			const lease = hub.hold(sessionId);
			return () => lease.release();
		},
		listModels: () => factory.availableModels(),
		setModel: async (sessionId, model) => {
			await hub.withSession(sessionId, async (agent) => {
				await agent.setModel(model);
			});
		},
		setThinkingLevel: async (sessionId, level) => {
			await hub.withSession(sessionId, async (agent) => {
				await agent.setThinkingLevel(level);
			});
		},
		compactSession: async (sessionId, customInstructions) => {
			await hub.withSession(sessionId, async (agent) => {
				await agent.compact(customInstructions);
			});
		},
		getSessionHistory: async (sessionId, limit = 10) => {
			const bounded = Math.max(1, Math.min(50, Math.floor(limit)));
			let entries: Entry[] = [];
			await hub.withSession(sessionId, async (agent) => {
				entries = agent.entryPage(undefined, bounded, "older").entries;
			});
			return entries;
		},
		getSessionStatus: async (sessionFile) => hub.statusOf(sessionFile),
		listAllSessions: async (opts) => {
			const scope = opts?.scope ?? "workspace";
			const includeHidden = opts?.includeHidden === true;
			return sessionStore
				.list(scope)
				.filter((record) => includeHidden || !record.hidden)
				.map((record) => ({
					summary: toSessionSummary(record),
					status: hub.statusOf(record.path),
					tier: tiers.of(record.path),
					pinned: record.pinnedAt !== undefined,
				}));
		},
		renameSession: async (sessionFile, name) => {
			await hub.renameSession(sessionFile, name);
		},
		waitForSessionIdle: async (sessionId, sessionFile, timeoutMs = 120_000) => {
			const initial = hub.statusOf(sessionFile);
			if (initial.activity === "idle") {
				return { timedOut: false, status: initial };
			}
			const boundedTimeout = Math.max(100, Math.min(600_000, Math.floor(timeoutMs)));
			const sessionChannel = makeChannel("session", sessionId);
			return await new Promise((resolve) => {
				let settled = false;
				let timer: ReturnType<typeof setTimeout> | undefined;
				const sink = {
					id: `plugin:${pluginId}:wait:${String(Date.now())}`,
					send: () => {
						const current = hub.statusOf(sessionFile);
						if (current.activity === "idle") {
							finish(false, current);
						}
					},
				};
				const finish = (timedOut: boolean, status: ReturnType<typeof hub.statusOf>): void => {
					if (settled) {
						return;
					}
					settled = true;
					if (timer !== undefined) {
						clearTimeout(timer);
					}
					hub.unsubscribe(sessionChannel, sink);
					resolve({ timedOut, status });
				};
				timer = setTimeout(() => {
					finish(true, hub.statusOf(sessionFile));
				}, boundedTimeout);
				void hub
					.subscribe(sessionChannel, undefined, sink)
					.then(() => {
						// 订阅完成瞬间再查一次，防止状态在 subscribe 之前已回到 idle
						const latest = hub.statusOf(sessionFile);
						if (latest.activity === "idle") {
							finish(false, latest);
						}
					})
					.catch(() => {
						finish(false, hub.statusOf(sessionFile));
					});
			});
		},
		deleteOwnedSessions: async (scope) => {
			const files = sessionStore.ownedSessionFiles(pluginOwnerOf(pluginId, scope), {
				prefix: scope === undefined,
			});
			return await deleteSessionFiles(files);
		},
	};
}
