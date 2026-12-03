/**
 * 跨主机 Task Inbox 聚合。
 *
 * 监听 `HostRuntimeRegistry` 中所有主机的会话流（不限于当前活跃目标主机），把每台的摘要、
 * 状态与层级合上远端离线快照，产出侧栏的活跃卡片与收起区单行。收起与归档都在主机侧，
 * 这里只转发命令。
 */
import type { SessionStatus, SessionTierInfo } from "@facet/protocol";
import {
	buildInbox,
	type CachedOfflineTask,
	type HostSessionFeed,
	isScratchCwd,
	type SidebarSettledItem,
	type SidebarTaskCard,
	useI18n,
} from "@facet/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LOCAL_TARGET } from "../host-connection.ts";
import type { HostRuntime } from "../host-runtime.ts";
import { activeSummariesOf, feedSignatureOf } from "../inbox-feed.ts";
import {
	purgeOfflineEndpoint,
	readOfflineCache,
	syncOfflineEndpoint,
	writeOfflineCache,
} from "../inbox-store.ts";
import { appStorage } from "../local-storage.ts";
import type { SessionKey } from "../session-target.ts";
import type { Hosts } from "./useHosts.ts";

export interface MultiHostInbox {
	/** 活跃任务卡片（跨主机平铺） */
	activeCards: readonly SidebarTaskCard[];
	/** 收起区的单行会话 */
	settledItems: readonly SidebarSettledItem[];
	/** 全部已连主机的实时 feed（供搜索跨主机检索） */
	feeds: readonly HostSessionFeed[];
	/** 缓存的离线任务快照 */
	offlineTasks: readonly CachedOfflineTask[];
	/** 收起指定任务：写主机的会话记录，失败时把原话抛给调用方 */
	settle: (key: SessionKey) => Promise<void>;
	/** 从收起区恢复 */
	reopen: (key: SessionKey) => Promise<void>;
	/** 置顶或取消置顶：钉在活跃区最前，超期也不归档 */
	pin: (key: SessionKey, pinned: boolean) => Promise<void>;
	/** 显式断开或移除远程主机时清除其离线缓存 */
	clearEndpointOffline: (endpoint: string) => void;
}

function statusesOf(runtime: HostRuntime): ReadonlyMap<string, SessionStatus> {
	return new Map(runtime.client.store.sessionList().map((entry) => [entry.summary.path, entry.status]));
}

/** 各会话的层级与到期时刻，键是会话文件路径。 */
function tiersOf(runtime: HostRuntime): ReadonlyMap<string, SessionTierInfo> {
	return new Map(runtime.client.store.sessionList().map((entry) => [entry.summary.path, entry.tier]));
}

/** 这台主机上置顶的会话文件：活跃区按它排序，卡片上显示钉图标。 */
function pinnedOf(runtime: HostRuntime): ReadonlySet<string> {
	return new Set(
		runtime.client.store
			.sessionList()
			.filter((entry) => entry.pinned)
			.map((entry) => entry.summary.path),
	);
}

function sameOfflineCache(
	left: Readonly<Record<string, CachedOfflineTask>>,
	right: Readonly<Record<string, CachedOfflineTask>>,
): boolean {
	const leftKeys = Object.keys(left);
	const rightKeys = Object.keys(right);
	if (leftKeys.length !== rightKeys.length) {
		return false;
	}
	for (const key of leftKeys) {
		const a = left[key];
		const b = right[key];
		if (
			a === undefined ||
			b === undefined ||
			a.updatedAt !== b.updatedAt ||
			a.title !== b.title ||
			a.projectName !== b.projectName ||
			a.hostLabel !== b.hostLabel ||
			a.agentId !== b.agentId
		) {
			return false;
		}
	}
	return true;
}

/**
 * 聚合多主机的侧栏数据。
 *
 * 档位一律读主机给的结论：收起只能由用户手动触发，归档由用户或主机扫描写入，端侧没有任何
 * 按时间或按焦点推导的空间。
 */
export function useMultiHostInbox(hosts: Hosts): MultiHostInbox {
	const { t, i18n } = useI18n();
	const [offlineCache, setOfflineCache] = useState<Record<string, CachedOfflineTask>>(() =>
		readOfflineCache(appStorage),
	);
	const [tick, setTick] = useState(0);
	const fetchedEpochRef = useRef(new Map<string, number>());
	const signatureRef = useRef(new Map<string, string>());

	// 订阅全部存活的 HostRuntime 的会话 Store，仅在列表元数据或状态桶变化时刷新 Inbox
	useEffect(() => {
		void hosts.registryVersion;
		const unsubs: Array<() => void> = [];
		for (const runtime of hosts.registry.all()) {
			const sig = (): string =>
				feedSignatureOf(
					runtime.client.store.sessionList(),
					runtime.client.store.projectList(),
					runtime.client.store.worktreeList(),
				);
			signatureRef.current.set(runtime.endpoint, sig());
			const snap = runtime.getSnapshot();
			if (snap.phase === "ready" && fetchedEpochRef.current.get(runtime.endpoint) !== snap.connectEpoch) {
				fetchedEpochRef.current.set(runtime.endpoint, snap.connectEpoch);
				void Promise.allSettled([
					runtime.client.refreshSessionList(),
					runtime.client.refreshProjects(),
					runtime.client.refreshWorktrees(),
				]).finally(() => {
					signatureRef.current.set(runtime.endpoint, sig());
					setTick((c) => c + 1);
				});
			}
			unsubs.push(
				runtime.client.store.subscribe(() => {
					const nextSig = sig();
					if (signatureRef.current.get(runtime.endpoint) === nextSig) {
						return;
					}
					signatureRef.current.set(runtime.endpoint, nextSig);
					setTick((c) => c + 1);
				}),
			);
		}
		return () => {
			for (const unsub of unsubs) {
				unsub();
			}
		};
	}, [hosts.registry, hosts.registryVersion]);

	const hostNameMap = useMemo(() => {
		const map = new Map<string, string>();
		map.set(LOCAL_TARGET, t("app.localHost"));
		for (const item of hosts.hostList.hosts) {
			map.set(item.endpoint, item.name);
		}
		return map;
	}, [hosts.hostList.hosts, t]);

	// 远程在线主机的未解决任务增量同步进离线快照，供意外断线时保留展示
	useEffect(() => {
		void tick;
		void hosts.registryVersion;
		let nextCache = offlineCache;
		let changed = false;
		for (const runtime of hosts.registry.all()) {
			if (runtime.isLocal) {
				continue;
			}
			const snap = runtime.getSnapshot();
			if (snap.phase !== "ready" || snap.link.status !== "ready") {
				continue;
			}
			const sessions = activeSummariesOf(runtime.client.store.sessionList());
			const hostLabel = hostNameMap.get(runtime.endpoint) ?? runtime.endpoint;
			const updated = syncOfflineEndpoint(nextCache, {
				endpoint: runtime.endpoint,
				hostLabel,
				sessions,
				untitled: t("sidebar.untitled"),
				isScratchCwd,
			});
			if (!sameOfflineCache(updated, nextCache)) {
				nextCache = updated;
				changed = true;
			}
		}
		if (changed) {
			setOfflineCache(nextCache);
			writeOfflineCache(appStorage, nextCache);
		}
	}, [hostNameMap, hosts.registry, hosts.registryVersion, offlineCache, t, tick]);

	const feeds = useMemo<readonly HostSessionFeed[]>(() => {
		void tick;
		void hosts.registryVersion;
		return hosts.registry.all().map((runtime) => {
			const snap = runtime.getSnapshot();
			const projectNames = new Map<string, string>();
			for (const project of runtime.client.store.projectList()) {
				if (project.name !== undefined && project.name.length > 0) {
					projectNames.set(project.path, project.name);
				}
			}
			const worktreeProjects = new Map<string, string>();
			for (const worktree of runtime.client.store.worktreeList()) {
				worktreeProjects.set(worktree.path, worktree.projectPath);
			}
			return {
				endpoint: runtime.endpoint,
				hostLabel: hostNameMap.get(runtime.endpoint) ?? runtime.endpoint,
				isLocal: runtime.isLocal,
				isOnline: snap.phase === "ready" && snap.link.status === "ready",
				sessions: runtime.client.store.sessionList().map((entry) => entry.summary),
				statuses: statusesOf(runtime),
				tiers: tiersOf(runtime),
				pinned: pinnedOf(runtime),
				projectNames,
				worktreeProjects,
			};
		});
	}, [hostNameMap, hosts.registry, hosts.registryVersion, tick]);

	const offlineTasks = useMemo(() => Object.values(offlineCache), [offlineCache]);

	const inbox = useMemo(
		() =>
			buildInbox({
				feeds,
				offlineCache: offlineTasks,
				untitled: t("sidebar.untitled"),
				locale: i18n.language as "en" | "zh-CN",
				isScratchCwd,
			}),
		[feeds, i18n.language, offlineTasks, t],
	);

	/** 把联合键拆回端点与文件：命令按主机发。 */
	const send = useCallback(
		async (
			key: SessionKey,
			work: (client: HostRuntime["client"], file: string) => Promise<void>,
		): Promise<void> => {
			const separator = key.indexOf("::");
			if (separator < 0) {
				return;
			}
			const runtime = hosts.registry.get(key.slice(0, separator));
			if (runtime === undefined) {
				return;
			}
			await work(runtime.client, key.slice(separator + 2));
			await runtime.client.refreshSessionList().catch(() => undefined);
		},
		[hosts.registry],
	);

	/** 置顶或取消置顶：命令发给主机，列表随推送重排。 */
	const pin = useCallback(
		async (key: SessionKey, pinned: boolean) =>
			await send(key, async (client, file) => await client.pinSession(file, pinned)),
		[send],
	);

	const settle = useCallback(
		async (key: SessionKey) => await send(key, async (client, file) => await client.settleSession(file)),
		[send],
	);

	const reopen = useCallback(
		async (key: SessionKey) => await send(key, async (client, file) => await client.unsettleSession(file)),
		[send],
	);

	const clearEndpointOffline = useCallback((endpoint: string) => {
		setOfflineCache((current) => {
			const next = purgeOfflineEndpoint(current, endpoint);
			writeOfflineCache(appStorage, next);
			return next;
		});
	}, []);

	return useMemo(
		() => ({
			activeCards: inbox.active,
			settledItems: inbox.settled,
			feeds,
			offlineTasks,
			settle,
			reopen,
			pin,
			clearEndpointOffline,
		}),
		[clearEndpointOffline, feeds, inbox.active, inbox.settled, offlineTasks, pin, reopen, settle],
	);
}
