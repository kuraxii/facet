/**
 * 模型行里的「思考档位」单元格。
 *
 * 这一格读作「思考到哪一档」，点开是一层七档的复选菜单：勾上的档位就是 pi 的
 * `thinkingLevelMap` 里可用的那几档，不勾的写 `null`（这一档不支持）。全部不勾表示这个模型
 * 不会思考。
 *
 * 菜单通过 Portal 挂到 `document.body` 上，走统一层级刻度 `--z-modal-popup`，不会被设置窗的
 * 滚动区裁掉；外点收起与 `Esc` 逐层关闭统一接入 `pageLayerStack`。落点仍由 CSS 锚点定位给：
 * 触发器上挂动态的 `anchor-name`，菜单按它贴边，下方放不下时翻到触发器上方。
 */
import type { ThinkingLevel } from "@facet/protocol";
import { ChevronDown } from "lucide-react";
import { type ReactNode, useCallback, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "../common/Button.tsx";
import { Checkbox } from "../common/Checkbox.tsx";
import { mountPageLayer } from "../layer-dom.ts";
import { pageLayerStack, shouldHandleLayerEscape } from "../layer-stack.ts";
import { useModalDepth } from "../modal.tsx";
import { useOverlayPresence } from "../overlay-presence.ts";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { THINKING_LEVELS, toggleThinkingLevel, topThinkingLevel } from "./provider-thinking-levels.ts";

/** 一格思考档位。 */
export interface ProviderThinkingLevelsProps {
	/** 当前勾中的档位 */
	levels: readonly ThinkingLevel[];
	/** 勾选变化 */
	onChange: (levels: ThinkingLevel[]) => void;
	/** 这一格的可访问名，带模型序号 */
	label: string;
	/** 菜单的锚点名，同一页里唯一；由模型行的键派生 */
	anchor: string;
}

/** 思考档位单元格。 */
export function ProviderThinkingLevels({
	levels,
	onChange,
	label,
	anchor,
}: ProviderThinkingLevelsProps): ReactNode {
	const depth = useModalDepth();
	const [isOpen, setIsOpen] = useState(false);
	const presence = useOverlayPresence(isOpen, "--dur-fast");
	const triggerRef = useRef<HTMLButtonElement>(null);
	const menuRef = useRef<HTMLFieldSetElement>(null);
	const layerIdRef = useRef<symbol>(Symbol("prov-levels"));
	const top = topThinkingLevel(levels);

	const close = useCallback((restoreFocus: boolean): void => {
		setIsOpen(false);
		if (restoreFocus) {
			triggerRef.current?.focus();
		}
	}, []);

	// 菜单打开时入页面层级栈，负责 `Esc` 逐层收起与菜单外指针点击收起
	useLayoutEffect(() => {
		if (!isOpen) {
			return;
		}
		const unmountLayer = mountPageLayer(
			{
				id: layerIdRef.current,
				kind: "popup",
				depth,
				onClose: () => close(true),
			},
			menuRef.current,
		);
		const onDocumentPointerDown = (event: PointerEvent): void => {
			if (!pageLayerStack.isTop(layerIdRef.current)) {
				return;
			}
			const target = event.target;
			if (!(target instanceof Node)) {
				return;
			}
			if (menuRef.current?.contains(target) === true || triggerRef.current?.contains(target) === true) {
				return;
			}
			close(false);
		};
		document.addEventListener("pointerdown", onDocumentPointerDown);
		return () => {
			document.removeEventListener("pointerdown", onDocumentPointerDown);
			unmountLayer();
		};
	}, [close, depth, isOpen]);

	const menuNode = presence.mounted ? (
		<fieldset
			ref={menuRef}
			id={anchor}
			aria-label={label}
			className="prov-levels-menu menu-pop"
			data-closing={presence.closing ? "true" : undefined}
			style={{ positionAnchor: `--${anchor}` }}
			onKeyDown={(event) => {
				if (
					event.key === "Escape" &&
					shouldHandleLayerEscape(pageLayerStack, layerIdRef.current, event.defaultPrevented)
				) {
					event.preventDefault();
					close(true);
				}
			}}
		>
			{THINKING_LEVELS.map((level) => (
				<label key={level} className="prov-levels-item" data-level={level}>
					<Checkbox
						checked={levels.includes(level)}
						onCheckedChange={() => onChange(toggleThinkingLevel(levels, level))}
					/>
					<span className="prov-levels-name">{level}</span>
				</label>
			))}
		</fieldset>
	) : null;

	return (
		<span className="prov-levels">
			<Button
				ref={triggerRef}
				variant="secondary"
				size="sm"
				className="prov-levels-trigger"
				aria-label={label}
				aria-expanded={isOpen}
				aria-controls={isOpen ? anchor : undefined}
				style={{ anchorName: `--${anchor}` }}
				onClick={() => setIsOpen((current) => !current)}
			>
				{/* 一档都没勾时给一道横线：这一格是空的，不是「关」 */}
				<span className="prov-levels-value">{top ?? "—"}</span>
				<ChevronDown size={ICON_SIZE.sm} aria-hidden="true" />
			</Button>
			{menuNode === null
				? null
				: typeof document === "undefined"
					? menuNode
					: createPortal(menuNode, document.body)}
		</span>
	);
}
