/**
 * 对话视图的读取状态。
 *
 * 屏幕上的对话由主区域的投影得到；这一层管滚动位置、自动双向续载历史窗口、
 * 轻量大纲索引与已读标记。
 */
import type { ChatSessionHandle, SessionClient } from "@facet/client-core";
import { createTranscriptCache, toTranscript } from "@facet/client-core";
import type { SessionOutlineTurn } from "@facet/protocol";
import type { ScrollEdges, ScrollRestore } from "@facet/ui";
import { useStickToBottom } from "@facet/ui";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

/** 距顶部或底部多少像素时自动触发双向续载。 */
const AUTO_PAGE_THRESHOLD_PX = 120;

export interface TranscriptOptions {
	/** 会话客户端 */
	client: ChatSessionHandle;
	/** 当前对话视图 */
	chat: ReturnType<ChatSessionHandle["chatView"]>;
	/** 当前会话文件，滚动位置按它保存 */
	activeFile: string | undefined;
	/** 当前会话标识，换会话时重置补历史的闸门 */
	openedSessionId: string | undefined;
}

export interface Transcript {
	/** 投影后的对话条目 */
	items: ReturnType<typeof toTranscript>;
	/** 服务端返回的轻量全量大纲索引 */
	outlineTurns: readonly SessionOutlineTurn[];
	/** 滚动容器的引用与元素 */
	scrollRef: (element: HTMLDivElement | null) => void;
	scrollElement: HTMLDivElement | null;
	/** 是否贴着底部（处于历史跳段窗口时恒为 `false`） */
	isPinned: boolean;
	/** 两侧是否还有可滚内容：对话视口据此淡入边缘渐隐 */
	edges: ScrollEdges;
	/** 滚到底部 */
	scrollToBottom: (behavior?: ScrollBehavior) => void;
	/** 忘掉某个会话的滚动位置 */
	forgetScroll: (file: string) => void;
	/** 还有没有更早的历史可补 */
	hasMore: boolean;
	/** 是否处于历史跳段窗口（底部还有更新的历史未回到实时流） */
	hasNewer: boolean;
	/** 是否正在补更早的历史 */
	isLoadingOlder: boolean;
	/** 是否正在补更新的历史 */
	isLoadingNewer: boolean;
	/** 补一页更早的历史 */
	loadOlderNow: () => void;
	/** 补一页更新的历史 */
	loadNewerNow: () => void;
	/** 跳转到指定条目所在的双向历史窗口 */
	jumpToEntry: (entryId: string) => Promise<boolean>;
	/** 退出历史跳段窗口回到实时流 */
	returnToLive: () => Promise<void>;
}

export function useTranscript(options: TranscriptOptions): Transcript {
	const { client, chat, activeFile, openedSessionId } = options;
	const scrollPositions = useRef(new Map<string, ScrollRestore>());
	const transcriptCache = useRef(createTranscriptCache());
	const items = useMemo(() => (chat ? toTranscript(chat, transcriptCache.current) : []), [chat]);

	const restoreScroll = useCallback(
		(key: unknown): ScrollRestore | undefined =>
			typeof key === "string" ? scrollPositions.current.get(key) : undefined,
		[],
	);
	const {
		scrollRef,
		element: scrollElement,
		isPinned: rawIsPinned,
		edges,
		scrollToBottom,
	} = useStickToBottom(items, activeFile, {
		restore: restoreScroll,
	});

	const branchEpoch = chat?.branchEpoch ?? 0;
	const lastBranch = useRef<{ file: string | undefined; epoch: number }>({
		file: activeFile,
		epoch: branchEpoch,
	});
	useLayoutEffect(() => {
		const previous = lastBranch.current;
		lastBranch.current = { file: activeFile, epoch: branchEpoch };
		if (previous.file !== activeFile || previous.epoch === branchEpoch) {
			return;
		}
		scrollToBottom("auto");
	}, [activeFile, branchEpoch, scrollToBottom]);

	const loadingOlder = useRef(false);
	const loadingNewer = useRef(false);
	const prependAnchorRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
	const [isLoadingOlder, setIsLoadingOlder] = useState(false);
	const [isLoadingNewer, setIsLoadingNewer] = useState(false);
	const [hasMore, setHasMore] = useState(() => client.hasMore);
	const [hasNewer, setHasNewer] = useState(() => client.hasNewer === true);
	const [outlineTurns, setOutlineTurns] = useState<readonly SessionOutlineTurn[]>([]);

	useEffect(() => {
		const nextMore = client.hasMore;
		const nextNewer = client.hasNewer === true;
		if (hasMore !== nextMore) {
			setHasMore(nextMore);
		}
		if (hasNewer !== nextNewer) {
			setHasNewer(nextNewer);
		}
	});

	useEffect(() => {
		if (openedSessionId === undefined) {
			setOutlineTurns([]);
			return;
		}
		loadingOlder.current = false;
		loadingNewer.current = false;
		prependAnchorRef.current = null;
	}, [openedSessionId]);

	// 轻量大纲：打开会话或用户消息轮次变化时刷新索引
	const userTurnCount = useMemo(
		() => items.filter((item) => item.kind === "message" && item.role === "user").length,
		[items],
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: 轮次变化或分支切换时重新拉取大纲索引
	useEffect(() => {
		const loadOutline = client.loadOutline;
		if (openedSessionId === undefined || loadOutline === undefined) {
			setOutlineTurns([]);
			return;
		}
		let cancelled = false;
		void loadOutline.call(client).then(
			(turns) => {
				if (!cancelled) {
					setOutlineTurns(turns);
				}
			},
			() => undefined,
		);
		return () => {
			cancelled = true;
		};
	}, [client, openedSessionId, userTurnCount, branchEpoch]);

	// 顶部续载完成插入更早历史后按 scrollHeight 差值补偿 scrollTop，防止视口跳动
	// biome-ignore lint/correctness/useExhaustiveDependencies: 依赖 `items` 在前插条目渲染后执行滚动补偿
	useLayoutEffect(() => {
		const anchor = prependAnchorRef.current;
		if (anchor === null || scrollElement === null) {
			return;
		}
		const delta = scrollElement.scrollHeight - anchor.scrollHeight;
		if (delta !== 0) {
			scrollElement.scrollTop = anchor.scrollTop + delta;
			prependAnchorRef.current = null;
		}
	}, [items, scrollElement]);

	const loadOlderNow = useCallback((): void => {
		if (loadingOlder.current || !client.hasMore) return;
		loadingOlder.current = true;
		if (scrollElement !== null) {
			prependAnchorRef.current = {
				scrollHeight: scrollElement.scrollHeight,
				scrollTop: scrollElement.scrollTop,
			};
		}
		setIsLoadingOlder(true);
		void client.loadOlder().then(
			(result) => {
				loadingOlder.current = false;
				setIsLoadingOlder(false);
				setHasMore(result.hasMore);
				if (result.loaded === 0) {
					prependAnchorRef.current = null;
				}
			},
			() => {
				loadingOlder.current = false;
				prependAnchorRef.current = null;
				setIsLoadingOlder(false);
			},
		);
	}, [client, scrollElement]);

	const loadNewerNow = useCallback((): void => {
		const loader = client.loadNewer;
		if (loadingNewer.current || client.hasNewer !== true || loader === undefined) return;
		loadingNewer.current = true;
		setIsLoadingNewer(true);
		void loader.call(client).then(
			(result) => {
				loadingNewer.current = false;
				setIsLoadingNewer(false);
				setHasNewer(result.hasMore);
			},
			() => {
				loadingNewer.current = false;
				setIsLoadingNewer(false);
			},
		);
	}, [client]);

	const jumpToEntry = useCallback(
		async (entryId: string): Promise<boolean> => {
			const jumper = client.jumpToEntry;
			if (jumper === undefined) {
				return false;
			}
			prependAnchorRef.current = null;
			const ok = await jumper.call(client, entryId);
			setHasMore(client.hasMore);
			setHasNewer(client.hasNewer === true);
			return ok;
		},
		[client],
	);

	const returnToLive = useCallback(async (): Promise<void> => {
		const back = client.returnToLive;
		if (back === undefined) {
			return;
		}
		prependAnchorRef.current = null;
		await back.call(client);
		setHasMore(client.hasMore);
		setHasNewer(client.hasNewer === true);
	}, [client]);

	// 记住滚动位置，并在接近顶/底边界时自动无缝双向续载
	useEffect(() => {
		const element = scrollElement;
		if (element === null || activeFile === undefined) return;
		const onScroll = (): void => {
			const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
			scrollPositions.current.set(activeFile, {
				top: element.scrollTop,
				atBottom: !hasNewer && distance <= 24,
			});
			if (element.scrollTop <= AUTO_PAGE_THRESHOLD_PX && client.hasMore && !loadingOlder.current) {
				loadOlderNow();
			}
			if (distance <= AUTO_PAGE_THRESHOLD_PX && client.hasNewer === true && !loadingNewer.current) {
				loadNewerNow();
			}
		};
		const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
		scrollPositions.current.set(activeFile, {
			top: element.scrollTop,
			atBottom: !hasNewer && distance <= 24,
		});
		element.addEventListener("scroll", onScroll, { passive: true });
		return () => element.removeEventListener("scroll", onScroll);
	}, [activeFile, client, hasNewer, loadNewerNow, loadOlderNow, scrollElement]);

	const forgetScroll = useCallback((file: string) => {
		scrollPositions.current.delete(file);
	}, []);

	return {
		items,
		outlineTurns,
		scrollRef,
		scrollElement,
		isPinned: hasNewer ? false : rawIsPinned,
		edges,
		scrollToBottom,
		forgetScroll,
		hasMore,
		hasNewer,
		isLoadingOlder,
		isLoadingNewer,
		loadOlderNow,
		loadNewerNow,
		jumpToEntry,
		returnToLive,
	};
}

export interface ReadMarkerOptions {
	/** 会话客户端 */
	client: SessionClient;
	/** 当前会话文件 */
	activeFile: string | undefined;
	/** 对话此刻的状态 */
	activity: "idle" | "running" | "compacting" | "stopping";
	/** 一轮结束时要不要顺带重取变更页 */
	refreshChanges: () => void;
	/** 变更页是否正在显示 */
	isChangesVisible: boolean;
}

/**
 * 已读标记与一轮结束后的刷新。
 *
 * 一轮在前台结束时立刻记已读，侧栏不会先闪一下未读再变回去；窗口在后台时留着未读，
 * 等用户切回来再由聚焦事件清掉。
 */
export function useReadMarker(options: ReadMarkerOptions): void {
	const { client, activeFile, activity, refreshChanges, isChangesVisible } = options;
	const lastActivity = useRef(activity);
	useEffect(() => {
		if (lastActivity.current !== "idle" && activity === "idle") {
			if (activeFile !== undefined && document.hasFocus()) {
				void client.markSessionsSeen([activeFile]).catch(() => undefined);
			}
			if (isChangesVisible) {
				void refreshChanges();
			}
		}
		lastActivity.current = activity;
	}, [activeFile, activity, client, isChangesVisible, refreshChanges]);

	// 从后台切回来时把当前会话记为已读：离开期间跑完的那一轮，回来后不该还挂着未读
	useEffect(() => {
		const onFocus = (): void => {
			if (activeFile !== undefined) {
				void client.markSessionsSeen([activeFile]).catch(() => undefined);
			}
		};
		window.addEventListener("focus", onFocus);
		return () => window.removeEventListener("focus", onFocus);
	}, [activeFile, client]);
}
