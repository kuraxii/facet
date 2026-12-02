/**
 * 页面级模态弹层。
 *
 * 通过 Portal 挂到 `document.body` 的有序深度槽位 `.modal-slot` 上，纳入全局 `--z-modal` 层级刻度，
 * 不再使用浏览器 Top Layer（`showModal()`）：
 * - 遮罩（`.modal-scrim`）是独立兄弟节点，点遮罩关闭只看命中它自己与层级栈顶判定；
 * - 栈顶协调、背景 `inert` 隔离、`Escape` 与焦点环绕/归还均由页面层级栈统一接管。
 */

import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { ensureModalSlot, focusModalEntry, mountPageLayer, trapModalTab } from "./layer-dom.ts";
import { canCloseOnScrim, pageLayerStack, shouldHandleLayerEscape } from "./layer-stack.ts";
import { MODAL_EXIT_SLACK_MS, modalExitDelayMs } from "./modal-presence.ts";

/** 在浏览器/jsdom 中同步执行以配合 View Transitions 与首帧测距，Node 服务端渲染回退到 `useEffect`。 */
const useIsomorphicLayoutEffect = typeof document !== "undefined" ? useLayoutEffect : useEffect;

const noopSubscribe = (): (() => void) => () => {};

/** 区分客户端挂载与 `renderToStaticMarkup`（后者即便在 jsdom 环境也走 server snapshot）。 */
function useIsClient(): boolean {
	return useSyncExternalStore(
		noopSubscribe,
		() => true,
		() => false,
	);
}

/** 当前所处的模态嵌套深度（顶层页面为 0，每嵌套一层 Modal +1）。 */
const ModalDepthContext = createContext(0);

/** 读取当前组件的模态嵌套深度，供弹层内浮窗接入同一层级栈序。 */
export function useModalDepth(): number {
	return useContext(ModalDepthContext);
}

/** 读取文档根样式上的模态退场时长（`--dur-slow`）。 */
function readModalExitDelayMs(): number {
	if (typeof document === "undefined" || typeof getComputedStyle !== "function") {
		return 0;
	}
	return modalExitDelayMs({
		rawDuration: getComputedStyle(document.documentElement).getPropertyValue("--dur-slow"),
		isWindowResizing: document.documentElement.hasAttribute("data-window-resizing"),
	});
}

/**
 * 模态弹层的挂载生命周期：打开时立即挂载，关闭时保留挂载直到 CSS 退场动画与遮罩
 * 淡出播完再卸载；减弱动效或无样式环境下立即卸载。
 */
export function useModalPresence(open: boolean): boolean {
	const [mounted, setMounted] = useState(open);

	useEffect(() => {
		if (open) {
			setMounted(true);
			return;
		}
		const delay = readModalExitDelayMs();
		if (delay <= 0) {
			setMounted(false);
			return;
		}
		const timer = window.setTimeout(() => {
			setMounted(false);
		}, delay + MODAL_EXIT_SLACK_MS);
		return () => window.clearTimeout(timer);
	}, [open]);

	return open || mounted;
}

/** 弹层的参数。 */
export interface ModalProps {
	/** 是否打开；关掉之后组件整体卸载 */
	open: boolean;
	/** 关闭请求：Esc、点遮罩或关闭按钮都走它 */
	onClose: () => void;
	/** 无障碍名字；有标题时传标题文字 */
	label: string;
	/** 叠在 `.dialog` 上的类名，例如 `is-narrow` */
	className?: string;
	children: ReactNode;
}

/**
 * 页面级模态弹层。
 *
 * 客户端在 `useLayoutEffect` 同步切进 `document.body` 的深度槽位，脱离祖先 `transform` / `overflow`；
 * 服务端静态渲染（`renderToStaticMarkup`）不执行 `useLayoutEffect`，直接返回节点树而不触发 Portal 报错。
 */
export function Modal({ open, onClose, label, className, children }: ModalProps): ReactNode {
	const depth = useContext(ModalDepthContext);
	const isClient = useIsClient();
	const portalTarget = isClient ? ensureModalSlot(depth) : null;
	const layerRef = useRef<HTMLDivElement>(null);
	const dialogRef = useRef<HTMLDialogElement>(null);
	const layerIdRef = useRef<symbol>(Symbol("modal"));
	/** 关闭请求只处理一次，避免退场动画期间重复派发 */
	const closing = useRef(false);
	/** 记住打开前聚焦的节点，关掉或卸载时还给它 */
	const previousFocus = useRef<HTMLElement | null>(null);
	/** 指针必须按下并松开在同一个遮罩上才算点击遮罩（拖选文本松手到外面不误关） */
	const pressedScrim = useRef(false);
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;

	const requestClose = (): void => {
		if (!open || closing.current) {
			return;
		}
		closing.current = true;
		onCloseRef.current();
	};

	// 入栈、同步背景 inert，并同步落地初始焦点（兼容 View Transitions）
	useIsomorphicLayoutEffect(() => {
		if (!open || portalTarget === null) {
			return;
		}
		closing.current = false;
		const dialog = dialogRef.current;
		previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		const unmountLayer = mountPageLayer(
			{
				id: layerIdRef.current,
				kind: "modal",
				depth,
				onClose: requestClose,
			},
			layerRef.current,
		);
		if (dialog !== null) {
			focusModalEntry(dialog);
		}
		return () => {
			unmountLayer();
			const target = previousFocus.current;
			previousFocus.current = null;
			if (target?.isConnected) {
				target.focus();
			}
		};
	}, [depth, open, portalTarget]);

	const content = (
		<ModalDepthContext.Provider value={depth + 1}>
			<div ref={layerRef} className="modal-layer" data-closing={open ? undefined : "true"}>
				<div
					className="modal-scrim"
					aria-hidden="true"
					onPointerDown={(event) => {
						pressedScrim.current =
							event.target === event.currentTarget && canCloseOnScrim(pageLayerStack, layerIdRef.current);
					}}
					onPointerUp={(event) => {
						const shouldClose =
							pressedScrim.current &&
							event.target === event.currentTarget &&
							canCloseOnScrim(pageLayerStack, layerIdRef.current);
						pressedScrim.current = false;
						if (shouldClose) {
							requestClose();
						}
					}}
				/>
				<dialog
					ref={dialogRef}
					open
					aria-modal="true"
					aria-label={label}
					tabIndex={-1}
					className={className === undefined ? "dialog" : `dialog ${className}`}
					data-closing={open ? undefined : "true"}
					onKeyDown={(event) => {
						if (!open) {
							return;
						}
						if (event.key === "Escape") {
							if (shouldHandleLayerEscape(pageLayerStack, layerIdRef.current, event.defaultPrevented)) {
								event.preventDefault();
								requestClose();
							}
							return;
						}
						if (
							event.key === "Tab" &&
							pageLayerStack.isTop(layerIdRef.current) &&
							dialogRef.current !== null
						) {
							trapModalTab(event.nativeEvent, dialogRef.current);
						}
					}}
				>
					{children}
				</dialog>
			</div>
		</ModalDepthContext.Provider>
	);

	return portalTarget === null ? content : createPortal(content, portalTarget);
}
