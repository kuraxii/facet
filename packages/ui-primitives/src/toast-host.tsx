/**
 * 轻提示的渲染层。
 *
 * 只管画：队列、计时、暂停都由调用方处理。整条提示行不抢焦点、不打断输入，`role="status"`
 * 让读屏在空闲时念一遍即可。多条提示默认在右下角叠成卡片组（最新一条在前，旧卡片微微探出），
 * 鼠标移入或键盘聚焦时平滑展开为纵向列表并通知调用方暂停倒计时。
 */

import {
	type CSSProperties,
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { Button } from "./Button.tsx";
import { IconButton } from "./IconButton.tsx";
import { Check, CircleAlert, Info, TriangleAlert, X } from "./icons/index.ts";
import { computeToastStackLayout, type Toast, type ToastLevel } from "./toast.ts";
import { useUiLabels } from "./ui-labels.tsx";
import { ICON_SIZE } from "./visual-contract.ts";

/** 各等级的图标，配色交给 CSS。 */
const ICONS: Record<ToastLevel, typeof Info> = {
	info: Info,
	success: Check,
	warning: TriangleAlert,
	error: CircleAlert,
};

/** 样式表未挂载（如单测或 SSR）时的展开间距与叠层探出量兜底值，单位 px。 */
const DEFAULT_TOAST_GAP = 8;
const DEFAULT_TOAST_STACK_OFFSET = 10;

/** 轻提示区域参数。 */
export interface ToastHostProps {
	/** 当前要显示的提示，旧的在前、最新的在后 */
	toasts: readonly Toast[];
	/** 手动收掉一条 */
	onDismiss: (id: string) => void;
	/** 指针或焦点落在提示上时为真，调用方据此暂停计时 */
	onPauseChange: (paused: boolean) => void;
}

/** 读取宿主节点上的长度类 CSS 变量，解析失败时回落到默认值。 */
function readCssPx(el: HTMLElement | null, name: string, fallback: number): number {
	if (el === null || typeof window === "undefined") {
		return fallback;
	}
	const parsed = Number.parseFloat(window.getComputedStyle(el).getPropertyValue(name));
	return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

/** 右下角的叠层轻提示区。没有提示时不渲染任何东西。 */
export function ToastHost({ toasts, onDismiss, onPauseChange }: ToastHostProps): ReactNode {
	const labels = useUiLabels();
	const hostRef = useRef<HTMLDivElement | null>(null);
	const innerRefs = useRef(new Map<string, HTMLDivElement>());
	const hoveredRef = useRef(false);
	const focusedRef = useRef(false);
	const pausedRef = useRef(false);

	const [expanded, setExpanded] = useState(false);
	const [heights, setHeights] = useState<Record<string, number>>({});
	const [metrics, setMetrics] = useState({ gap: DEFAULT_TOAST_GAP, stackOffset: DEFAULT_TOAST_STACK_OFFSET });

	/** 同步悬停/聚焦汇总态：任一为真即展开并暂停倒计时。 */
	const syncInteraction = useCallback(() => {
		const active = hoveredRef.current || focusedRef.current;
		setExpanded(active);
		if (pausedRef.current !== active) {
			pausedRef.current = active;
			onPauseChange(active);
		}
	}, [onPauseChange]);

	// 队列清空时复位交互态，避免鼠标停留在原位置导致下一条提示初始被误判为暂停
	useEffect(() => {
		if (toasts.length > 0) {
			return;
		}
		hoveredRef.current = false;
		focusedRef.current = false;
		setExpanded(false);
		if (pausedRef.current) {
			pausedRef.current = false;
			onPauseChange(false);
		}
	}, [toasts.length, onPauseChange]);

	const idsKey = toasts.map((toast) => toast.id).join("\0");

	/** 量出每条卡片内层的自然高度（`offsetHeight` 不受父级 `scale` 变换影响）。 */
	const measure = useCallback(() => {
		const hostEl = hostRef.current;
		if (hostEl !== null) {
			const gap = readCssPx(hostEl, "--toast-gap", DEFAULT_TOAST_GAP);
			const stackOffset = readCssPx(hostEl, "--toast-stack-offset", DEFAULT_TOAST_STACK_OFFSET);
			setMetrics((prev) =>
				prev.gap === gap && prev.stackOffset === stackOffset ? prev : { gap, stackOffset },
			);
		}
		setHeights((prev) => {
			let changed = false;
			const next: Record<string, number> = {};
			for (const [id, el] of innerRefs.current) {
				const h = el.offsetHeight;
				next[id] = h;
				if (prev[id] !== h) {
					changed = true;
				}
			}
			if (!changed && Object.keys(prev).length === Object.keys(next).length) {
				return prev;
			}
			return next;
		});
	}, []);

	// 首帧绘制前同步测量，并监听内层尺寸变化（如多行折行、重复次数徽标出现或满额替换条目）
	useLayoutEffect(() => {
		if (idsKey.length === 0) {
			return;
		}
		measure();
		if (typeof ResizeObserver === "undefined") {
			return;
		}
		const observer = new ResizeObserver(measure);
		for (const el of innerRefs.current.values()) {
			observer.observe(el);
		}
		return () => observer.disconnect();
	}, [idsKey, measure]);

	if (toasts.length === 0) {
		return null;
	}

	const isExpanded = expanded && toasts.length > 1;
	const layout = computeToastStackLayout(
		toasts.map((toast) => toast.id),
		heights,
		metrics.gap,
		metrics.stackOffset,
	);
	const hostHeight = isExpanded ? layout.expandedHeight : layout.collapsedHeight;
	const hostStyle = (hostHeight > 0 ? { "--toast-host-height": `${hostHeight}px` } : undefined) as
		| CSSProperties
		| undefined;

	const host = (
		<div
			ref={hostRef}
			className="toast-host"
			data-expanded={isExpanded ? "true" : "false"}
			style={hostStyle}
			role="status"
			aria-live="polite"
			onPointerEnter={() => {
				hoveredRef.current = true;
				syncInteraction();
			}}
			onPointerLeave={() => {
				hoveredRef.current = false;
				syncInteraction();
			}}
			onFocusCapture={() => {
				focusedRef.current = true;
				syncInteraction();
			}}
			onBlurCapture={(event) => {
				if (hostRef.current?.contains(event.relatedTarget as Node | null)) {
					return;
				}
				focusedRef.current = false;
				syncInteraction();
			}}
		>
			{toasts.map((toast, index) => {
				const Icon = ICONS[toast.level];
				const itemLayout = layout.items[index];
				const depth = itemLayout?.depth ?? 0;
				const offsetY = itemLayout?.expandedOffsetY ?? 0;
				const naturalHeight = itemLayout?.naturalHeight ?? 0;
				const cardStyle = {
					"--toast-depth": String(depth),
					"--toast-offset-y": `${offsetY}px`,
					...(naturalHeight > 0 ? { "--toast-natural-height": `${naturalHeight}px` } : {}),
					...(layout.frontHeight > 0 ? { "--toast-front-height": `${layout.frontHeight}px` } : {}),
				} as CSSProperties;
				const hasTitle = toast.title !== undefined && toast.title.length > 0;

				return (
					<div
						key={toast.id}
						className={`toast is-${toast.level}`}
						data-front={depth === 0 ? "true" : "false"}
						style={cardStyle}
					>
						<div
							className="toast-inner"
							ref={(el) => {
								if (el === null) {
									innerRefs.current.delete(toast.id);
								} else {
									innerRefs.current.set(toast.id, el);
								}
							}}
						>
							<div className="toast-head">
								<Icon className="toast-icon" size={ICON_SIZE.md} aria-hidden />
								{hasTitle ? (
									<span className="toast-title">{toast.title}</span>
								) : (
									<span className="toast-text">{toast.message}</span>
								)}
								{toast.count > 1 ? <span className="toast-count mono">{toast.count}</span> : null}
								<IconButton
									size="xs"
									className="toast-close"
									aria-label={labels.dismiss}
									onClick={() => onDismiss(toast.id)}
								>
									<X size={ICON_SIZE.sm} />
								</IconButton>
							</div>
							{hasTitle ? <p className="toast-desc">{toast.message}</p> : null}
							{toast.action === undefined ? null : (
								<div className="toast-actions">
									<Button
										variant="secondary"
										size="xs"
										className="toast-action"
										onClick={() => {
											toast.action?.onClick();
											onDismiss(toast.id);
										}}
									>
										{toast.action.label}
									</Button>
								</div>
							)}
						</div>
					</div>
				);
			})}
		</div>
	);
	// 挂到 body：主区与右栏的 overflow 都裁不到它。服务端渲染没有 body，直接内联渲染
	return typeof document === "undefined" ? host : createPortal(host, document.body);
}
