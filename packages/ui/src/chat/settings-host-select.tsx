/**
 * 设置页左侧栏「主机」分组顶部的统一主机选择器。
 *
 * 单台主机时只展示静态当前主机行；多台主机时提供锚点下拉菜单，状态继续只用圆点表达，
 * 浮层挂到 `document.body` 并接入 `pageLayerStack`，不遮裁侧栏也不在 `Esc` 时误关设置窗。
 */
import { ChevronDown } from "lucide-react";
import { type CSSProperties, type ReactNode, useCallback, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChipButton } from "../common/ChipButton.tsx";
import { MenuItem } from "../common/MenuItem.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { mountPageLayer } from "../layer-dom.ts";
import { pageLayerStack, shouldHandleLayerEscape } from "../layer-stack.ts";
import { useModalDepth } from "../modal.tsx";
import { useOverlayPresence } from "../overlay-presence.ts";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { hostDotClassOf } from "./host-node-dot.ts";
import type { SettingsHostOption } from "./settings-scope.ts";

const ANCHOR_NAME = "--set-host-select";

function optionDotClass(item: SettingsHostOption): string {
	if (item.state !== undefined) {
		return hostDotClassOf(item.state);
	}
	return item.isOnline ? "dot is-run" : "dot is-off";
}

export interface SettingsHostSelectProps {
	/** 可切换的主机清单 */
	hosts: readonly SettingsHostOption[];
	/** 当前选中的主机端点 */
	selected?: string | undefined;
	/** 切换选中的主机 */
	onSelect: (endpoint: string) => void;
}

export function SettingsHostSelect({ hosts, selected, onSelect }: SettingsHostSelectProps): ReactNode {
	const { t } = useI18n();
	const depth = useModalDepth();
	const [isOpen, setIsOpen] = useState(false);
	const presence = useOverlayPresence(isOpen, "--dur-fast");
	const triggerRef = useRef<HTMLButtonElement>(null);
	const menuRef = useRef<HTMLDivElement>(null);
	const layerIdRef = useRef<symbol>(Symbol("set-host-select"));

	const active = hosts.find((item) => item.endpoint === selected) ?? hosts[0];

	const close = useCallback((restoreFocus: boolean): void => {
		setIsOpen(false);
		if (restoreFocus) {
			triggerRef.current?.focus();
		}
	}, []);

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

	if (active === undefined) {
		return null;
	}

	const activeDot = optionDotClass(active);
	if (hosts.length <= 1) {
		return (
			<div className="set-host-trigger is-static" title={active.label}>
				<i className={activeDot} aria-hidden="true" />
				<span className="set-host-trigger-name ell">{active.label}</span>
			</div>
		);
	}

	const triggerStyle = { anchorName: ANCHOR_NAME } as CSSProperties;
	const menuStyle = { positionAnchor: ANCHOR_NAME } as CSSProperties;

	const menuNode = presence.mounted ? (
		<div
			ref={menuRef}
			role="listbox"
			aria-label={t("settings.targetHost")}
			className="set-host-menu menu-pop"
			data-closing={presence.closing ? "true" : undefined}
			style={menuStyle}
			onKeyDown={(event) => {
				if (
					event.key === "Escape" &&
					shouldHandleLayerEscape(pageLayerStack, layerIdRef.current, event.defaultPrevented)
				) {
					event.preventDefault();
					event.stopPropagation();
					close(true);
				}
			}}
		>
			{hosts.map((item) => {
				const isSelected = item.endpoint === active.endpoint;
				return (
					<MenuItem
						key={item.endpoint}
						role="option"
						aria-selected={isSelected}
						selected={isSelected}
						className={isSelected ? "set-host-option is-on" : "set-host-option"}
						onClick={() => {
							onSelect(item.endpoint);
							close(true);
						}}
					>
						<i className={optionDotClass(item)} aria-hidden="true" />
						<span className="set-host-option-name ell">{item.label}</span>
					</MenuItem>
				);
			})}
		</div>
	) : null;

	return (
		<>
			<ChipButton
				ref={triggerRef}
				className="set-host-trigger"
				style={triggerStyle}
				aria-haspopup="listbox"
				aria-expanded={isOpen}
				aria-label={t("settings.targetHost")}
				onClick={() => setIsOpen((open) => !open)}
			>
				<i className={activeDot} aria-hidden="true" />
				<span className="set-host-trigger-name ell">{active.label}</span>
				<ChevronDown size={ICON_SIZE.sm} className="set-host-trigger-chevron" aria-hidden="true" />
			</ChipButton>
			{menuNode === null || typeof document === "undefined" ? null : createPortal(menuNode, document.body)}
		</>
	);
}
