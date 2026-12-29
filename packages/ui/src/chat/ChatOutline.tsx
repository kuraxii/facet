/**
 * Antigravity 风格对话导航竖轨（贴在主区左侧）。
 *
 * 最近 20 轮以等距小圆点呈现（当前轮实心高亮），更早轮次按每 20 轮折成竖向胶囊。
 * 悬浮圆点弹出含助手摘要与时间戳的富预览卡，悬浮竖胶囊弹出可滚动时段目录。
 * 追踪当前轮次复用 Antigravity 的 `IntersectionObserver` 模型：监听整轮 `.row` 区块而非单条气泡顶边，
 * 贴底切最新轮，点选后以 `pinnedKeyRef` 锁定直至用户滚动解锁，避免滚动与高度微调导致的闪烁。
 */
import type { TranscriptItem } from "@facet/client-core";
import type { SessionOutlineTurn } from "@facet/protocol";
import {
	type MutableRefObject,
	memo,
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { PressButton } from "../common/PressButton.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { prefersReducedMotion } from "../styles/reduced-motion.ts";
import { VISUAL_SCALE } from "../styles/visual-contract.ts";
import { measureStaleRows } from "../transcript/row-measure.ts";
import { isScrollSettling, markScrollJumpAway, markScrollSettling } from "../transcript/scroll-settle.ts";
import {
	activeOutlineIndex,
	groupOutlineTurns,
	mergeOutlineTurns,
	OUTLINE_ACTIVE_HYSTERESIS_PX,
	type OutlineRailNode,
	type OutlineTurn,
	outlineIsActive,
	selectVisibleOutlineIndex,
} from "./chat-outline.ts";
import { OutlinePopover } from "./OutlinePopover.tsx";

/** 跳转后目标消息距视口上沿的留白（避开顶部渐隐）。 */
const JUMP_OFFSET = VISUAL_SCALE.control.lg + VISUAL_SCALE.space.s2;

/** 指针离开竖轨后的短暂宽限，方便滑入右侧弹层点击目录项。 */
const POPOVER_CLOSE_DELAY_MS = 120;

export interface ChatOutlineProps {
	/** 当前内存中的渲染条目 */
	items: readonly TranscriptItem[];
	/** 服务端返回的轻量全量大纲索引（可选） */
	outlineTurns?: readonly SessionOutlineTurn[];
	/** 正文所在的滚动容器 */
	container: HTMLElement | null;
	/** 跳转尚未加载到内存的早期轮次 */
	onJumpToEntry?: (entryId: string) => Promise<boolean> | undefined;
}

function offsetInContainer(element: Element, container: HTMLElement): number {
	return element.getBoundingClientRect().top - container.getBoundingClientRect().top;
}

function findOutlineElement(container: HTMLElement, key: string): Element | null {
	const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(key) : key;
	return container.querySelector(`[data-outline-key="${escaped}"]`);
}

function scrollContainerToKey(
	container: HTMLElement,
	key: string,
	pulseAnimRef: MutableRefObject<Animation | null>,
): number | null {
	measureStaleRows(container);
	const target = findOutlineElement(container, key);
	if (target === null) {
		return null;
	}
	const top = offsetInContainer(target, container);
	markScrollJumpAway(container);
	// 短暂标记程序化跳转窗口，避免落点触发的 scroll 事件立刻拉起自动续载造成二次跳动
	markScrollSettling(container, 400);
	container.scrollTop = Math.max(0, container.scrollTop + top - JUMP_OFFSET);
	pulseAnimRef.current?.cancel();
	pulseAnimRef.current =
		!prefersReducedMotion() && typeof target.animate === "function"
			? target.animate([{ opacity: 1 }, { opacity: 0.35 }, { opacity: 1 }], {
					duration: 700,
					easing: "ease-in-out",
				})
			: null;
	return offsetInContainer(target, container);
}

export const ChatOutline = memo(function ChatOutline({
	items,
	outlineTurns,
	container,
	onJumpToEntry,
}: ChatOutlineProps): ReactNode {
	const { t } = useI18n();
	const railRef = useRef<HTMLElement | null>(null);
	const closeTimerRef = useRef<number | null>(null);
	const pendingJumpRef = useRef<string | null>(null);
	const activeLoadedHintRef = useRef<number | null>(null);
	const pinnedKeyRef = useRef<string | null>(null);
	const pinnedAnchorTopRef = useRef(0);
	const pulseAnimRef = useRef<Animation | null>(null);

	const turns = useMemo(
		() => mergeOutlineTurns(outlineTurns, items, (index) => t("outline.fallback", { index })),
		[items, outlineTurns, t],
	);
	const nodes = useMemo(() => groupOutlineTurns(turns), [turns]);
	const loadedTurns = useMemo(() => turns.filter((turn) => turn.loaded), [turns]);
	const loadedTurnsRef = useRef(loadedTurns);
	loadedTurnsRef.current = loadedTurns;
	const loadedKeyFingerprint = useMemo(() => loadedTurns.map((turn) => turn.key).join("\0"), [loadedTurns]);

	const [activeKey, setActiveKey] = useState<string | null>(null);
	const [hovered, setHovered] = useState<{ id: string; anchorLeft: number; anchorTop: number } | null>(null);

	const clearCloseTimer = useCallback(() => {
		if (closeTimerRef.current !== null) {
			window.clearTimeout(closeTimerRef.current);
			closeTimerRef.current = null;
		}
	}, []);

	const scheduleClose = useCallback(() => {
		clearCloseTimer();
		closeTimerRef.current = window.setTimeout(() => {
			closeTimerRef.current = null;
			setHovered(null);
		}, POPOVER_CLOSE_DELAY_MS);
	}, [clearCloseTimer]);

	useEffect(
		() => () => {
			clearCloseTimer();
			pulseAnimRef.current?.cancel();
		},
		[clearCloseTimer],
	);

	// 追踪当前视口所在轮次：支持 IntersectionObserver 时监听整轮区块（零滚动布局读取），
	// 不支持（如 jsdom）时退回 rAF + activeOutlineIndex 判定。
	useEffect(() => {
		if (container === null || loadedKeyFingerprint.length === 0) {
			return;
		}
		activeLoadedHintRef.current = null;
		const indexByKey = new Map<string, number>();
		const currentKeys = loadedTurnsRef.current;
		for (let i = 0; i < currentKeys.length; i += 1) {
			const turn = currentKeys[i];
			if (turn !== undefined) {
				indexByKey.set(turn.key, i);
			}
		}

		if (typeof IntersectionObserver === "function") {
			const visibleElements = new Set<Element>();
			const observedElements = new Set<Element>();
			const turnIndexByElement = new WeakMap<Element, number>();
			const elementByKey = new Map<string, Element>();
			const isAtBottom = (): boolean =>
				container.clientHeight > 0 &&
				container.scrollHeight - container.scrollTop - container.clientHeight <= 2;
			let lastAtBottom = isAtBottom();

			const recompute = (): void => {
				if (pendingJumpRef.current !== null) return;
				const currentLoaded = loadedTurnsRef.current;
				if (currentLoaded.length === 0) return;
				lastAtBottom = isAtBottom();
				const visibleIndices: number[] = [];
				for (const el of visibleElements) {
					if (!el.isConnected) {
						visibleElements.delete(el);
						continue;
					}
					const idx = turnIndexByElement.get(el);
					if (idx !== undefined) {
						visibleIndices.push(idx);
					}
				}
				const pinnedIndex =
					pinnedKeyRef.current !== null ? (indexByKey.get(pinnedKeyRef.current) ?? null) : null;
				const nextIndex = selectVisibleOutlineIndex(visibleIndices, {
					isAtBottom: lastAtBottom,
					pinnedIndex,
				});
				if (pinnedKeyRef.current !== null && nextIndex !== pinnedIndex) {
					pinnedKeyRef.current = null;
				}
				const matched = nextIndex === null ? undefined : currentLoaded[nextIndex];
				if (matched !== undefined) {
					setActiveKey((current) => (current === matched.key ? current : matched.key));
				}
			};

			const observer = new IntersectionObserver(
				(entries) => {
					for (const entry of entries) {
						if (entry.isIntersecting) {
							visibleElements.add(entry.target);
						} else {
							visibleElements.delete(entry.target);
						}
					}
					recompute();
				},
				{ root: container, rootMargin: `-${JUMP_OFFSET}px 0px 0px 0px` },
			);

			const syncObservedRows = (): void => {
				const rows = container.querySelectorAll<HTMLElement>(".row");
				const nextSet = new Set<Element>();
				let currentTurnIndex: number | undefined;
				for (const row of rows) {
					const key = row.getAttribute("data-outline-key");
					if (key !== null) {
						const mapped = indexByKey.get(key);
						if (mapped !== undefined) {
							currentTurnIndex = mapped;
							elementByKey.set(key, row);
						}
					}
					if (currentTurnIndex === undefined) {
						continue;
					}
					nextSet.add(row);
					turnIndexByElement.set(row, currentTurnIndex);
					if (!observedElements.has(row)) {
						observedElements.add(row);
						observer.observe(row);
					}
				}
				for (const prev of observedElements) {
					if (!nextSet.has(prev)) {
						observedElements.delete(prev);
						visibleElements.delete(prev);
						observer.unobserve(prev);
					}
				}
			};

			syncObservedRows();
			const column = container.querySelector(".column") ?? container;
			const mutationObserver =
				typeof MutationObserver === "function" ? new MutationObserver(syncObservedRows) : null;
			mutationObserver?.observe(column, { childList: true });

			const releasePin = (): void => {
				if (pinnedKeyRef.current !== null) {
					pinnedKeyRef.current = null;
					recompute();
				}
			};
			const onScroll = (): void => {
				const pinnedKey = pinnedKeyRef.current;
				if (pinnedKey !== null) {
					if (!isScrollSettling(container)) {
						const el = elementByKey.get(pinnedKey) ?? findOutlineElement(container, pinnedKey);
						if (el === null || Math.abs(offsetInContainer(el, container) - pinnedAnchorTopRef.current) > 2) {
							releasePin();
						}
					}
					return;
				}
				if (isAtBottom() !== lastAtBottom) {
					recompute();
				}
			};

			container.addEventListener("wheel", releasePin, { passive: true });
			container.addEventListener("touchstart", releasePin, { passive: true });
			container.addEventListener("scroll", onScroll, { passive: true });
			return () => {
				container.removeEventListener("wheel", releasePin);
				container.removeEventListener("touchstart", releasePin);
				container.removeEventListener("scroll", onScroll);
				mutationObserver?.disconnect();
				observer.disconnect();
				visibleElements.clear();
				observedElements.clear();
			};
		}

		// 回退路径：无 IntersectionObserver 的环境（如 jsdom）沿用 rAF 测量
		const elementByKey = new Map<string, Element>();
		for (const node of container.querySelectorAll("[data-outline-key]")) {
			const key = node.getAttribute("data-outline-key");
			if (key !== null) {
				elementByKey.set(key, node);
			}
		}
		const resolveElement = (key: string): Element | null => {
			const cached = elementByKey.get(key);
			if (cached?.isConnected) {
				return cached;
			}
			const found = findOutlineElement(container, key);
			if (found !== null) {
				elementByKey.set(key, found);
			} else {
				elementByKey.delete(key);
			}
			return found;
		};
		let frame = 0;
		const measure = (): void => {
			frame = 0;
			if (pendingJumpRef.current !== null || isScrollSettling(container)) return;
			const currentLoaded = loadedTurnsRef.current;
			if (currentLoaded.length === 0) return;
			const containerTop = container.getBoundingClientRect().top;
			const index = activeOutlineIndex(
				currentLoaded.length,
				(i) => {
					const turn = currentLoaded[i];
					if (turn === undefined) return undefined;
					const el = resolveElement(turn.key);
					return el === null ? undefined : el.getBoundingClientRect().top - containerTop;
				},
				JUMP_OFFSET + 2,
				activeLoadedHintRef.current,
				OUTLINE_ACTIVE_HYSTERESIS_PX,
			);
			activeLoadedHintRef.current = index;
			const matched = index === null ? undefined : currentLoaded[index];
			if (matched !== undefined) {
				setActiveKey((current) => (current === matched.key ? current : matched.key));
			}
		};
		const schedule = (): void => {
			if (frame !== 0) return;
			frame = requestAnimationFrame(measure);
		};
		measure();
		container.addEventListener("scroll", schedule, { passive: true });
		return () => {
			if (frame !== 0) cancelAnimationFrame(frame);
			container.removeEventListener("scroll", schedule);
		};
	}, [container, loadedKeyFingerprint]);

	// 跨段跳转加载完成后在绘制前瞬时定位到目标条目，避免先以旧 scrollTop 闪一帧
	// biome-ignore lint/correctness/useExhaustiveDependencies: 依赖 `items` 在目标行挂载后重新尝试定位
	useLayoutEffect(() => {
		const targetKey = pendingJumpRef.current;
		if (targetKey === null || container === null) {
			return;
		}
		const landedTop = scrollContainerToKey(container, targetKey, pulseAnimRef);
		if (landedTop !== null) {
			pendingJumpRef.current = null;
			pinnedKeyRef.current = targetKey;
			pinnedAnchorTopRef.current = landedTop;
			setActiveKey(targetKey);
		}
	}, [container, items]);

	const handleSelectTurn = useCallback(
		(turn: OutlineTurn) => {
			clearCloseTimer();
			setHovered(null);
			activeLoadedHintRef.current = null;
			pinnedKeyRef.current = turn.key;
			setActiveKey(turn.key);
			if (container !== null) {
				const landedTop = scrollContainerToKey(container, turn.key, pulseAnimRef);
				if (landedTop !== null) {
					pendingJumpRef.current = null;
					pinnedAnchorTopRef.current = landedTop;
					return;
				}
			}
			if (onJumpToEntry !== undefined) {
				pendingJumpRef.current = turn.key;
				void onJumpToEntry(turn.key);
			}
		},
		[clearCloseTimer, container, onJumpToEntry],
	);

	const openHover = useCallback(
		(id: string, element: HTMLElement | null) => {
			clearCloseTimer();
			const rail = railRef.current;
			if (rail === null || element === null) {
				setHovered({ id, anchorLeft: 0, anchorTop: 0 });
				return;
			}
			const railRect = rail.getBoundingClientRect();
			const elRect = element.getBoundingClientRect();
			const anchorLeft = railRect.right + VISUAL_SCALE.space.s2;
			const rawTop = elRect.top + elRect.height / 2;
			const anchorTop = Math.max(
				VISUAL_SCALE.space.s8,
				Math.min(rawTop, window.innerHeight - VISUAL_SCALE.space.s8),
			);
			setHovered({ id, anchorLeft, anchorTop });
		},
		[clearCloseTimer],
	);

	if (!outlineIsActive(turns)) {
		return null;
	}

	const hoveredNode: OutlineRailNode | undefined =
		hovered === null
			? undefined
			: nodes.find((node) => (node.kind === "dot" ? node.turn.key : node.id) === hovered.id);

	return (
		<nav ref={railRef} className="outline" aria-label={t("outline.nav")} onPointerLeave={scheduleClose}>
			<div className="outline-rail">
				{nodes.map((node) => {
					if (node.kind === "group") {
						const isGroupActive = node.turns.some((turn) => turn.key === activeKey);
						const isHovered = hovered?.id === node.id;
						return (
							<div key={node.id} className="outline-slot is-group">
								<PressButton
									className="outline-tick"
									aria-label={t("outline.turnsCount", { count: node.turns.length })}
									onPointerEnter={(event) => openHover(node.id, event.currentTarget)}
									onFocus={(event) => openHover(node.id, event.currentTarget)}
									onClick={() => {
										const first = node.turns[0];
										if (first !== undefined) handleSelectTurn(first);
									}}
								>
									<i
										className={
											isHovered
												? "outline-group-pill is-attention"
												: isGroupActive
													? "outline-group-pill is-active"
													: "outline-group-pill"
										}
									/>
								</PressButton>
							</div>
						);
					}

					const { turn } = node;
					const isActive = turn.key === activeKey;
					const isHovered = hovered?.id === turn.key;
					return (
						<div key={turn.key} className="outline-slot">
							<PressButton
								className="outline-tick"
								aria-label={t("outline.item", {
									index: turn.index,
									count: turns.length,
									preview: turn.prompt,
								})}
								onPointerEnter={(event) => openHover(turn.key, event.currentTarget)}
								onFocus={(event) => openHover(turn.key, event.currentTarget)}
								onClick={() => handleSelectTurn(turn)}
							>
								<i
									className={
										isHovered
											? "outline-dot is-attention"
											: isActive
												? "outline-dot is-active"
												: "outline-dot"
									}
								/>
							</PressButton>
						</div>
					);
				})}
			</div>

			{hoveredNode === undefined || hovered === null ? null : (
				<OutlinePopover
					node={hoveredNode}
					totalTurns={turns.length}
					activeKey={activeKey}
					anchorLeft={hovered.anchorLeft}
					anchorTop={hovered.anchorTop}
					onSelectTurn={handleSelectTurn}
					onPointerEnter={clearCloseTimer}
					onPointerLeave={scheduleClose}
				/>
			)}
		</nav>
	);
});
