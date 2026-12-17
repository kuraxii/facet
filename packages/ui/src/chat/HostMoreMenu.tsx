/**
 * 主机卡片右上角的 `...` 动作菜单。
 *
 * 自动连接与重试已经统一收敛到卡片开关本身，菜单里只保留「配置 SSH 参数 / 改名 / 删除」三项；
 * 菜单通过 Portal 挂到 `document.body` 并接入 `pageLayerStack`，不遮裁列表卡片。
 */
import { MoreHorizontal, Pencil, SlidersHorizontal, Trash2 } from "lucide-react";
import { type CSSProperties, type ReactNode, useCallback, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconButton } from "../common/IconButton.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { mountPageLayer } from "../layer-dom.ts";
import { pageLayerStack, shouldHandleLayerEscape } from "../layer-stack.ts";
import { useModalDepth } from "../modal.tsx";
import { useOverlayPresence } from "../overlay-presence.ts";
import { ICON_SIZE } from "../styles/visual-contract.ts";

export interface HostMoreMenuProps {
	/** 主机稳定标识，用来派生唯一 CSS 锚点名 */
	hostId: string;
	/** 主机显示名 */
	hostName: string;
	/** 打开 SSH 参数配置弹窗；非 SSH 主机不传以隐藏该项 */
	onConfigure?: () => void;
	/** 进入改名状态 */
	onStartRename: () => void;
	/** 从清单删除 */
	onRemove: () => void;
}

export function HostMoreMenu({
	hostId,
	hostName,
	onConfigure,
	onStartRename,
	onRemove,
}: HostMoreMenuProps): ReactNode {
	const { t } = useI18n();
	const depth = useModalDepth();
	const [isOpen, setIsOpen] = useState(false);
	const presence = useOverlayPresence(isOpen, "--dur-fast");
	const triggerRef = useRef<HTMLButtonElement>(null);
	const menuRef = useRef<HTMLDivElement>(null);
	const layerIdRef = useRef<symbol>(Symbol(`host-more-${hostId}`));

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

	const safeAnchor = `--set-host-more-${hostId.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
	const triggerStyle = { anchorName: safeAnchor } as CSSProperties;
	const menuStyle = { positionAnchor: safeAnchor } as CSSProperties;

	const menuNode = presence.mounted ? (
		<div
			ref={menuRef}
			role="menu"
			aria-label={t("settings.hostsPage.moreActions", { name: hostName })}
			className="set-host-more-menu menu-pop"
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
			{onConfigure === undefined ? null : (
				<button
					type="button"
					role="menuitem"
					className="set-host-more-item"
					onClick={() => {
						close(false);
						onConfigure();
					}}
				>
					<SlidersHorizontal size={ICON_SIZE.sm} aria-hidden="true" />
					<span className="set-host-more-label">{t("settings.hostsPage.configure")}</span>
				</button>
			)}
			<button
				type="button"
				role="menuitem"
				className="set-host-more-item"
				onClick={() => {
					close(false);
					onStartRename();
				}}
			>
				<Pencil size={ICON_SIZE.sm} aria-hidden="true" />
				<span className="set-host-more-label">{t("host.rename")}</span>
			</button>
			<hr className="set-host-more-divider" />
			<button
				type="button"
				role="menuitem"
				className="set-host-more-item prov-tone-danger"
				onClick={() => {
					close(false);
					onRemove();
				}}
			>
				<Trash2 size={ICON_SIZE.sm} aria-hidden="true" />
				<span className="set-host-more-label">{t("common.delete")}</span>
			</button>
		</div>
	) : null;

	return (
		<>
			<IconButton
				ref={triggerRef}
				size="sm"
				active={isOpen}
				style={triggerStyle}
				aria-haspopup="menu"
				aria-expanded={isOpen}
				aria-label={t("settings.hostsPage.moreActions", { name: hostName })}
				onClick={() => setIsOpen((open) => !open)}
			>
				<MoreHorizontal size={ICON_SIZE.md} />
			</IconButton>
			{menuNode === null || typeof document === "undefined" ? null : createPortal(menuNode, document.body)}
		</>
	);
}
