/**
 * Antigravity 风格对话导航竖轨（贴在主区左侧）。
 *
 * 最近 20 轮以等距小圆点呈现（当前轮实心高亮），更早轮次按每 20 轮折成竖向胶囊。
 * 悬浮圆点弹出含助手摘要与时间戳的富预览卡，悬浮竖胶囊弹出可滚动时段目录。
 * 所有跳转均为瞬时定位，不播放平滑滚动动画。
 */
import type { TranscriptItem } from "@facet/client-core";
import type { SessionOutlineTurn } from "@facet/protocol";
import {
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
import { VISUAL_SCALE } from "../styles/visual-contract.ts";
import { measureStaleRows } from "../transcript/row-measure.ts";
import { markScrollJumpAway, markScrollSettling } from "../transcript/scroll-settle.ts";
import {
	activeOutlineIndex,
	groupOutlineTurns,
	mergeOutlineTurns,
	type OutlineRailNode,
	type OutlineTurn,
	outlineIsActive,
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

function scrollContainerToKey(container: HTMLElement, key: string): boolean {
	measureStaleRows(container);
	const target = findOutlineElement(container, key);
	if (target === null) {
		return false;
	}
	const top = offsetInContainer(target, container);
	markScrollJumpAway(container);
	// 短暂标记程序化跳转窗口，避免落点触发的 scroll 事件立刻拉起自动续载造成二次跳动
	markScrollSettling(container, 400);
	container.scrollTop = Math.max(0, container.scrollTop + top - JUMP_OFFSET);
	return true;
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

	useEffect(() => () => clearCloseTimer(), [clearCloseTimer]);

	// 追踪当前视口所在的轮次（仅在已加载轮次键集合变化时重绑监听并测量，避免流式每 token 触发强制布局）
	useEffect(() => {
		if (container === null || loadedKeyFingerprint.length === 0) {
			return;
		}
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
			// 跨段跳转尚未落位期间不覆盖 activeKey，避免先闪成窗口首轮再跳回目标轮
			if (pendingJumpRef.current !== null) return;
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
				// 留 2px 容差：scrollTop 落盘后存在亚像素舍入，避免点击第 N 轮却高亮到第 N-1 轮
				JUMP_OFFSET + 2,
				activeLoadedHintRef.current,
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
		if (scrollContainerToKey(container, targetKey)) {
			pendingJumpRef.current = null;
			setActiveKey(targetKey);
		}
	}, [container, items]);

	const handleSelectTurn = useCallback(
		(turn: OutlineTurn) => {
			clearCloseTimer();
			setHovered(null);
			setActiveKey(turn.key);
			if (container !== null && scrollContainerToKey(container, turn.key)) {
				pendingJumpRef.current = null;
				return;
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
