/**
 * 会话相关的操作：收起、展开、归档、置顶、改名、删除与归档页。
 *
 * 这些命令的共同点只有一个：都以「几十毫秒到几秒的一次异步往返」的形式作用在主机上，成功后
 * 界面靠主机推送的清单自己对齐，失败就把原话弹出来。它们与布局、面板、编辑器无关，因此从视图
 * 里搬到这一层：视图只把回调接给侧栏与菜单。
 *
 * 归档页也在这里：它的清单同样是「按需拉一次」的远端数据，页面上唯一的状态就是这一份列表。
 */
import { matchShortcutAction, resolveShortcuts, type ShortcutOverrides } from "@facet/protocol";
import {
	isTypingTarget,
	type SidebarSettledItem,
	type SidebarTaskCard,
	sessionTitle,
	useI18n,
} from "@facet/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "../toast-provider.tsx";
import type { Hosts } from "./useHosts.ts";
import type { MultiHostInbox } from "./useMultiHostInbox.ts";
import type { SessionLifecycle } from "./useSessionLifecycle.ts";

/** 归档页上的一行。 */
export interface ArchivedRow {
	/** 会话文件路径，恢复与删除都用它 */
	path: string;
	/** 标题：会话名，没有名字时是首条消息 */
	title: string;
	/** 所属目录 */
	cwd: string;
}

/** 归档页的数据与操作。 */
export interface ArchivedPage {
	/** 已归档的会话，按归档时刻倒序 */
	sessions: readonly ArchivedRow[];
	/** 还没有拿到第一批 */
	isLoading: boolean;
	/** 读取失败的原话 */
	error: string | undefined;
	/** 重新读取 */
	onRefresh: () => void;
	/** 恢复回活跃区 */
	onRestore: (path: string) => Promise<void>;
	/** 物理删除会话文件 */
	onDelete: (path: string) => Promise<void>;
}

/** 当前打开着的那一条。 */
export interface SessionTarget {
	/** 所在主机 */
	endpoint: string;
	/** 会话文件路径 */
	file: string;
}

export interface SessionActionsOptions {
	/** 多主机登记表，命令都要先拿到对应那台的运行时 */
	hosts: Hosts;
	/** 侧栏投影，收起与展开走它 */
	inbox: MultiHostInbox;
	/** 当前主机的会话生命周期 */
	session: SessionLifecycle;
	/** 侧栏当前选中的联合键 */
	activeKey: string | undefined;
	/** 侧栏当前选中的卡片 */
	activeCard: SidebarTaskCard | undefined;
	/** 当前打开着的会话 */
	activeTarget: SessionTarget | undefined;
	/** 切换或清空当前会话 */
	onActiveTargetChange: (target: SessionTarget | undefined) => void;
	/** 设置页当前选中的主机端点：归档页按它拉清单 */
	settingsEndpoint: string;
	/** 目标主机是否在线；离线时不发归档读取请求 */
	settingsHostOnline: boolean;
	/** 设置页是否正盖在侧栏上（收起快捷键不该改到看不见的卡片） */
	settingsOpen: boolean;
	/** 归档分区是否正显示：只有切到它才按需拉取 */
	archivedOpen: boolean;
	/** 搜索浮窗是否打开：打开时不抢快捷键 */
	searchOpen: boolean;
	/** 本机自定义快捷键覆盖表 */
	shortcuts?: ShortcutOverrides | undefined;
}

export interface SessionActions {
	/** 收起：命令发给主机；运行中的会话会被拒，原话直接弹出来 */
	settleCard: (card: SidebarTaskCard) => void;
	/** 从收起区展开回活跃区 */
	reopenItem: (item: SidebarSettledItem) => void;
	/** 改名 */
	renameSessionFor: (endpoint: string, path: string, name: string | undefined) => Promise<void>;
	autoRenameSessionFor: (endpoint: string, path: string) => Promise<void>;
	/** 删除会话文件 */
	deleteSessionFor: (endpoint: string, path: string) => Promise<void>;
	/** 归档：从侧栏消失，收口到归档页 */
	archiveSessionFor: (endpoint: string, path: string) => Promise<void>;
	/** 置顶或取消置顶 */
	pinSessionFor: (endpoint: string, path: string, pinned: boolean) => Promise<void>;
	/** 在文件管理器里揭示目录 */
	revealSessionFolderFor: (endpoint: string, cwd: string) => Promise<void>;
	/** 归档页 */
	archived: ArchivedPage;
}

export function useSessionActions(options: SessionActionsOptions): SessionActions {
	const { hosts, inbox, session, activeKey, activeCard, activeTarget, onActiveTargetChange } = options;
	const { settingsEndpoint, settingsHostOnline, settingsOpen, archivedOpen, searchOpen, shortcuts } = options;
	const { t } = useI18n();
	const toast = useToast();

	const showErrorToast = useCallback(
		(failure: unknown) => {
			toast.show({
				level: "error",
				message: failure instanceof Error ? failure.message : String(failure),
			});
		},
		[toast],
	);

	/** 这一轮改动过当前会话时清掉它：被收起、归档或删掉的会话不该继续占着主区 */
	const dropActiveIfCurrent = useCallback(
		(endpoint: string, path: string) => {
			if (activeTarget?.endpoint === endpoint && activeTarget.file === path) {
				session.resetActive();
				onActiveTargetChange(undefined);
			}
		},
		[activeTarget, onActiveTargetChange, session],
	);

	/** 命令成功后拉一次清单：排除了推送延迟的窗口，菜单立刻反映新状态 */
	const refreshListOf = useCallback(
		async (endpoint: string) => {
			await hosts
				.getRuntime(endpoint)
				.client.refreshSessionList()
				.catch(() => undefined);
		},
		[hosts],
	);

	const settleCard = useCallback(
		(card: SidebarTaskCard) => {
			void (async () => {
				try {
					await inbox.settle(card.key);
				} catch (failure) {
					showErrorToast(failure);
					return;
				}
				if (activeKey === card.key) {
					session.resetActive();
					onActiveTargetChange(undefined);
				}
				toast.show({
					level: "info",
					message: t("inbox.settledToast", { title: card.title }),
					action: {
						label: t("inbox.undo"),
						onClick: () => void inbox.reopen(card.key).catch(showErrorToast),
					},
				});
			})();
		},
		[activeKey, inbox, onActiveTargetChange, session, showErrorToast, t, toast],
	);

	const reopenItem = useCallback(
		(item: SidebarSettledItem) => {
			void inbox.reopen(item.key).catch(showErrorToast);
		},
		[inbox, showErrorToast],
	);

	// 收起快捷键（默认 Ctrl/⌘+E，支持设置页自定义）：输入框、可编辑区与终端内不抢；
	// 设置页或搜索框盖住侧栏时按它也只会改到看不见的卡片
	const resolvedShortcuts = resolveShortcuts(shortcuts);
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent): void => {
			if (activeCard === undefined || settingsOpen || searchOpen) {
				return;
			}
			if (matchShortcutAction(event, resolvedShortcuts, ["settleSession"]) !== "settleSession") {
				return;
			}
			if (isTypingTarget(event)) {
				return;
			}
			event.preventDefault();
			settleCard(activeCard);
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [activeCard, resolvedShortcuts, searchOpen, settingsOpen, settleCard]);

	const renameSessionFor = useCallback(
		async (endpoint: string, path: string, name: string | undefined) => {
			await hosts.getRuntime(endpoint).client.renameSession(path, name);
			await refreshListOf(endpoint);
		},
		[hosts, refreshListOf],
	);

	const autoRenameSessionFor = useCallback(
		async (endpoint: string, path: string) => {
			await hosts.getRuntime(endpoint).client.autoRenameSession(path);
			await refreshListOf(endpoint);
		},
		[hosts, refreshListOf],
	);

	const deleteSessionFor = useCallback(
		async (endpoint: string, path: string) => {
			await hosts.getRuntime(endpoint).client.deleteSession(path);
			dropActiveIfCurrent(endpoint, path);
			await refreshListOf(endpoint);
		},
		[dropActiveIfCurrent, hosts, refreshListOf],
	);

	const archiveSessionFor = useCallback(
		async (endpoint: string, path: string) => {
			await hosts.getRuntime(endpoint).client.archiveSession(path);
			dropActiveIfCurrent(endpoint, path);
			await refreshListOf(endpoint);
		},
		[dropActiveIfCurrent, hosts, refreshListOf],
	);

	const pinSessionFor = useCallback(
		async (endpoint: string, path: string, pinned: boolean) => {
			await hosts.getRuntime(endpoint).client.pinSession(path, pinned);
			await refreshListOf(endpoint);
		},
		[hosts, refreshListOf],
	);

	const revealSessionFolderFor = useCallback(
		async (endpoint: string, cwd: string) => {
			await hosts.getRuntime(endpoint).client.revealPath(cwd);
		},
		[hosts],
	);

	const [archivedSessions, setArchivedSessions] = useState<readonly ArchivedRow[]>([]);
	const [archivedLoading, setArchivedLoading] = useState(false);
	const [archivedError, setArchivedError] = useState<string | undefined>(undefined);
	/** 请求序号：切主机时旧主机的慢请求后落盘会把新主机的列表冲掉 */
	const loadSeqRef = useRef(0);

	const loadArchived = useCallback(async () => {
		const seq = ++loadSeqRef.current;
		setArchivedLoading(true);
		setArchivedError(undefined);
		try {
			const items = await hosts
				.getRuntime(settingsEndpoint)
				.client.listSessions(undefined, undefined, "archived");
			if (loadSeqRef.current !== seq) {
				return;
			}
			setArchivedSessions(
				items.map((item) => ({
					path: item.summary.path ?? "",
					title: sessionTitle(item.summary.name, item.summary.firstMessage ?? "", t("sidebar.untitled")),
					cwd: item.summary.cwd ?? "",
				})),
			);
		} catch (failure) {
			if (loadSeqRef.current !== seq) {
				return;
			}
			setArchivedError(failure instanceof Error ? failure.message : String(failure));
		} finally {
			if (loadSeqRef.current === seq) {
				setArchivedLoading(false);
			}
		}
	}, [hosts, settingsEndpoint, t]);

	useEffect(() => {
		// 切到另一台主机时清掉上一台的清单，免得切过去一瞬间还显示旧内容
		void settingsEndpoint;
		loadSeqRef.current += 1;
		setArchivedSessions([]);
		setArchivedError(undefined);
		setArchivedLoading(false);
	}, [settingsEndpoint]);

	useEffect(() => {
		if (archivedOpen && settingsHostOnline) {
			void loadArchived();
		}
	}, [archivedOpen, loadArchived, settingsHostOnline]);

	const deleteArchived = useCallback(
		async (path: string) => {
			await deleteSessionFor(settingsEndpoint, path);
			await loadArchived();
		},
		[deleteSessionFor, loadArchived, settingsEndpoint],
	);

	const restoreArchived = useCallback(
		async (path: string) => {
			await hosts.getRuntime(settingsEndpoint).client.unarchiveSession(path);
			await refreshListOf(settingsEndpoint);
			await loadArchived();
		},
		[hosts, loadArchived, refreshListOf, settingsEndpoint],
	);

	return {
		settleCard,
		reopenItem,
		renameSessionFor,
		autoRenameSessionFor,
		deleteSessionFor,
		archiveSessionFor,
		pinSessionFor,
		revealSessionFolderFor,
		archived: {
			sessions: archivedSessions,
			isLoading: archivedLoading,
			error: archivedError,
			onRefresh: () => void loadArchived(),
			onRestore: restoreArchived,
			onDelete: deleteArchived,
		},
	};
}
