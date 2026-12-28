/**
 * 锚点定位的通用弹层原语。
 *
 * 统一承载 Portal 到 `document.body`、`useOverlayPresence` 进出场动效、`mountPageLayer`
 * 层级栈、`Escape` 逐层收起以及外点指针关闭（排除弹层自身与触发器）。
 * 业务组件只需关心触发器与弹层内容，不再重复编写浮层生命周期样板。
 */
import {
	type CSSProperties,
	type KeyboardEvent as ReactKeyboardEvent,
	type ReactNode,
	type Ref,
	type RefObject,
	useCallback,
	useLayoutEffect,
	useRef,
} from "react";
import { createPortal } from "react-dom";
import { mountPageLayer } from "../layer-dom.ts";
import { pageLayerStack, shouldHandleLayerEscape } from "../layer-stack.ts";
import { useModalDepth } from "../modal.tsx";
import { useOverlayPresence } from "../overlay-presence.ts";

/** 通用弹层的参数。 */
export interface PopoverProps {
	/** 是否处于打开态 */
	open: boolean;
	/** 关闭回调；`restoreFocus` 表示是否应把焦点交回触发器 */
	onClose: (restoreFocus: boolean) => void;
	/** 触发器节点引用，用于外点判定时排除点击触发器自身 */
	triggerRef?: RefObject<HTMLElement | null>;
	/** CSS Anchor Positioning 的锚点名（如 `--my-anchor`），自动写入 `positionAnchor` */
	anchorName?: string;
	/** 弹层表面标签，缺省 `"div"` */
	as?: "div" | "fieldset";
	/** 层级栈调试标识前缀 */
	layerName?: string;
	/** 向外透出弹层表面 DOM 节点 */
	surfaceRef?: Ref<HTMLElement>;
	/** 表面元素 id */
	id?: string;
	/** ARIA role（`as="div"` 时缺省 `"dialog"`） */
	role?: "menu" | "listbox" | "dialog";
	/** ARIA 可访问名 */
	"aria-label"?: string;
	/** 附加类名（自动合并 `menu-pop`） */
	className?: string;
	/** 内联动态样式（会与 `positionAnchor` 合并） */
	style?: CSSProperties;
	/** 表面键盘事件回调（在 `Escape` 层级拦截之后调用） */
	onKeyDown?: (event: ReactKeyboardEvent<HTMLElement>) => void;
	/** 弹层内容 */
	children: ReactNode;
}

/** 把 DOM 节点同步写入 callback ref 或 RefObject。 */
function assignRef<T>(target: Ref<T> | undefined, value: T | null): void {
	if (typeof target === "function") {
		target(value);
	} else if (target !== undefined && target !== null) {
		target.current = value;
	}
}

/** 锚点定位弹层容器。 */
export function Popover({
	open,
	onClose,
	triggerRef,
	anchorName,
	as = "div",
	layerName = "popover",
	surfaceRef,
	id,
	role = "dialog",
	"aria-label": ariaLabel,
	className,
	style,
	onKeyDown,
	children,
}: PopoverProps): ReactNode {
	const depth = useModalDepth();
	const presence = useOverlayPresence(open, "--dur-fast");
	const internalRef = useRef<HTMLElement | null>(null);
	const layerIdRef = useRef<symbol>(Symbol(layerName));
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;

	const mergedRef = useCallback(
		(node: HTMLElement | null) => {
			internalRef.current = node;
			assignRef(surfaceRef, node);
		},
		[surfaceRef],
	);

	useLayoutEffect(() => {
		if (!open) {
			return;
		}
		const unmountLayer = mountPageLayer(
			{
				id: layerIdRef.current,
				kind: "popup",
				depth,
				onClose: () => onCloseRef.current(true),
			},
			internalRef.current,
		);
		const onDocumentPointerDown = (event: PointerEvent): void => {
			if (!pageLayerStack.isTop(layerIdRef.current)) {
				return;
			}
			const target = event.target;
			if (!(target instanceof Node)) {
				return;
			}
			if (internalRef.current?.contains(target) === true || triggerRef?.current?.contains(target) === true) {
				return;
			}
			onCloseRef.current(false);
		};
		document.addEventListener("pointerdown", onDocumentPointerDown);
		return () => {
			document.removeEventListener("pointerdown", onDocumentPointerDown);
			unmountLayer();
		};
	}, [depth, open, triggerRef]);

	if (!presence.mounted) {
		return null;
	}

	const classes = className === undefined || className.length === 0 ? "menu-pop" : `menu-pop ${className}`;
	const mergedStyle: CSSProperties | undefined =
		anchorName === undefined && style === undefined
			? undefined
			: ({
					...style,
					...(anchorName === undefined ? {} : { positionAnchor: anchorName }),
				} as CSSProperties);

	const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
		if (
			event.key === "Escape" &&
			shouldHandleLayerEscape(pageLayerStack, layerIdRef.current, event.defaultPrevented)
		) {
			event.preventDefault();
			event.stopPropagation();
			onCloseRef.current(true);
			return;
		}
		onKeyDown?.(event);
	};

	const sharedProps = {
		id,
		"aria-label": ariaLabel,
		className: classes,
		"data-closing": presence.closing ? "true" : undefined,
		...(mergedStyle === undefined ? {} : { style: mergedStyle }),
		onKeyDown: handleKeyDown,
	};

	const surfaceNode =
		as === "fieldset" ? (
			<fieldset ref={mergedRef as Ref<HTMLFieldSetElement>} {...sharedProps}>
				{children}
			</fieldset>
		) : role === "menu" ? (
			<div ref={mergedRef as Ref<HTMLDivElement>} role="menu" {...sharedProps}>
				{children}
			</div>
		) : role === "listbox" ? (
			<div ref={mergedRef as Ref<HTMLDivElement>} role="listbox" {...sharedProps}>
				{children}
			</div>
		) : (
			<div ref={mergedRef as Ref<HTMLDivElement>} role="dialog" {...sharedProps}>
				{children}
			</div>
		);

	return typeof document === "undefined" ? surfaceNode : createPortal(surfaceNode, document.body);
}
