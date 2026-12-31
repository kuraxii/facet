/**
 * 全局终端面板顶部的终端标签栏。
 *
 * 展示跨主机的全部存活终端标签，右侧 `+` 按钮根据是否配置了远程主机决定行为：
 * - 只有本机一台主机时，点 `+` 直接新建一个本机终端；
 * - 配置了一台以上远程主机时，点 `+` 弹出主机列表菜单供选择新建终端的目标主机。
 */
import { Laptop, Maximize2, Minimize2, Plus, Server, SquareTerminal, X } from "@facet/ui-primitives/icons";
import {
	type CSSProperties,
	type KeyboardEvent as ReactKeyboardEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { Badge } from "../common/Badge.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { ListRow } from "../common/ListRow.tsx";
import { TabButton } from "../common/TabButton.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE, VISUAL_PX } from "../styles/visual-contract.ts";
import { useTabStripFade, useTabStripScroll } from "./use-tab-strip.ts";

/** 终端标签栏里的一项。 */
export interface TerminalTabItem {
	/** 全局唯一键 `${endpoint}::${id}` */
	readonly key: string;
	/** 简短名称（目录尾段或 shell） */
	readonly label: string;
	/** 所属主机名称 */
	readonly hostLabel: string;
	/** 退出码；仍在运行为 `undefined` */
	readonly exitCode?: number;
}

/** `+` 菜单里的一台可选主机。 */
export interface TerminalHostChoice {
	/** 主机端点标识 */
	readonly endpoint: string;
	/** 显示名称 */
	readonly label: string;
	/** 是否本机 */
	readonly isLocal: boolean;
	/** 是否不可用（例如主机已就绪但缺少终端能力） */
	readonly disabled?: boolean;
}

/** 终端标签栏参数。 */
export interface TerminalTabBarProps {
	/** 打开着的全部终端标签 */
	readonly tabs: readonly TerminalTabItem[];
	/** 当前选中的标签键 */
	readonly activeKey: string | undefined;
	/** 可选主机清单 */
	readonly hosts: readonly TerminalHostChoice[];
	/** 切换选中终端 */
	readonly onSelect: (key: string) => void;
	/** 关闭一个终端 */
	readonly onClose: (key: string) => void;
	/** 在指定主机新建终端 */
	readonly onCreate: (endpoint: string) => void;
	/** 可选左侧标题（仅主栏底部终端显示，右侧栏标签页不传） */
	readonly title?: string | undefined;
	/** 可选右侧收起回调（仅主栏底部终端显示，只隐藏抽屉不终止 PTY） */
	readonly onDismiss?: (() => void) | undefined;
	/** 底部终端当前是否最大化占满主栏 */
	readonly isMaximized?: boolean | undefined;
	/** 可选最大化/还原切换回调（仅主栏底部终端显示） */
	readonly onToggleMaximize?: (() => void) | undefined;
}

const MENU_EDGE = VISUAL_PX.popover.menuEdge;
const MENU_OFFSET = VISUAL_PX.popover.menuOffset;

export function TerminalTabBar({
	tabs,
	activeKey,
	hosts,
	onSelect,
	onClose,
	onCreate,
	title,
	onDismiss,
	isMaximized = false,
	onToggleMaximize,
}: TerminalTabBarProps): ReactNode {
	const { t } = useI18n();
	const stripRef = useRef<HTMLDivElement | null>(null);
	const buttonRefs = useRef(new Map<string, HTMLButtonElement>());
	const anchorRef = useRef<HTMLButtonElement | null>(null);
	const menuRef = useRef<HTMLDivElement | null>(null);

	const [isMenuOpen, setIsMenuOpen] = useState(false);
	const [placed, setPlaced] = useState<{ left: number; top: number } | undefined>(undefined);

	useTabStripScroll(stripRef, buttonRefs, activeKey ?? null, tabs.length);
	const fade = useTabStripFade(stripRef, tabs.length, activeKey ?? null);

	const hasMultiHost = hosts.length > 1;
	const showHostPrefix = hasMultiHost;
	const rovingKey = tabs.some((item) => item.key === activeKey) ? activeKey : tabs[0]?.key;

	const closeMenu = useCallback((restoreFocus: boolean): void => {
		setIsMenuOpen(false);
		setPlaced(undefined);
		if (restoreFocus) {
			anchorRef.current?.focus();
		}
	}, []);

	// 主机选择菜单打开时监听外点、Esc 与视口变化
	useEffect(() => {
		if (!isMenuOpen) {
			return;
		}
		const onPointerDown = (event: PointerEvent): void => {
			const target = event.target;
			if (target instanceof Element && target.closest(".term-host-menu") !== null) {
				return;
			}
			if (target instanceof Element && target.closest(".term-bar-add") !== null) {
				return;
			}
			closeMenu(false);
		};
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key !== "Escape") {
				return;
			}
			event.preventDefault();
			closeMenu(true);
		};
		const onResize = (): void => closeMenu(false);
		const frame = requestAnimationFrame(() => {
			menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
		});
		document.addEventListener("pointerdown", onPointerDown);
		document.addEventListener("keydown", onKeyDown);
		window.addEventListener("resize", onResize);
		return () => {
			cancelAnimationFrame(frame);
			document.removeEventListener("pointerdown", onPointerDown);
			document.removeEventListener("keydown", onKeyDown);
			window.removeEventListener("resize", onResize);
		};
	}, [closeMenu, isMenuOpen]);

	useLayoutEffect(() => {
		if (!isMenuOpen) {
			setPlaced(undefined);
			return;
		}
		const anchor = anchorRef.current;
		const menu = menuRef.current;
		if (anchor === null || menu === null) {
			return;
		}
		const anchorRect = anchor.getBoundingClientRect();
		const rect = menu.getBoundingClientRect();
		setPlaced({
			left: Math.max(
				MENU_EDGE,
				Math.min(anchorRect.right - rect.width, window.innerWidth - rect.width - MENU_EDGE),
			),
			top: Math.max(
				MENU_EDGE,
				Math.min(anchorRect.bottom + MENU_OFFSET, window.innerHeight - rect.height - MENU_EDGE),
			),
		});
	}, [isMenuOpen]);

	const moveTabFocus = useCallback(
		(fromKey: string, step: number): void => {
			const index = tabs.findIndex((item) => item.key === fromKey);
			if (index < 0 || tabs.length < 2) {
				return;
			}
			const next = tabs[(index + step + tabs.length) % tabs.length];
			if (next === undefined) {
				return;
			}
			onSelect(next.key);
			buttonRefs.current.get(next.key)?.focus();
		},
		[onSelect, tabs],
	);

	const onTabKeyDown = useCallback(
		(event: ReactKeyboardEvent<HTMLButtonElement>, key: string): void => {
			if (event.key === "ArrowLeft") {
				event.preventDefault();
				moveTabFocus(key, -1);
				return;
			}
			if (event.key === "ArrowRight") {
				event.preventDefault();
				moveTabFocus(key, 1);
				return;
			}
			if (event.key === "Home") {
				event.preventDefault();
				const first = tabs[0];
				if (first !== undefined) {
					onSelect(first.key);
					buttonRefs.current.get(first.key)?.focus();
				}
				return;
			}
			if (event.key === "End") {
				event.preventDefault();
				const last = tabs[tabs.length - 1];
				if (last !== undefined) {
					onSelect(last.key);
					buttonRefs.current.get(last.key)?.focus();
				}
				return;
			}
			if (event.key === "Delete" || event.key === "Backspace") {
				event.preventDefault();
				onClose(key);
			}
		},
		[moveTabFocus, onClose, onSelect, tabs],
	);

	const onMenuKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>): void => {
		if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") {
			return;
		}
		const menu = menuRef.current;
		if (menu === null) {
			return;
		}
		const options = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')];
		if (options.length === 0) {
			return;
		}
		event.preventDefault();
		const active = document.activeElement;
		const index = active instanceof HTMLElement ? options.indexOf(active) : -1;
		const next =
			event.key === "Home"
				? options[0]
				: event.key === "End"
					? options[options.length - 1]
					: options[
							(Math.max(index, 0) + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length
						];
		next?.focus();
	}, []);

	const singleHost = hosts[0];
	const addDisabled = !hasMultiHost && (singleHost === undefined || singleHost.disabled === true);
	const menuStyle: CSSProperties | undefined =
		placed === undefined ? undefined : { left: `${placed.left}px`, top: `${placed.top}px` };

	return (
		<div className="term-bar">
			{title === undefined ? null : <span className="term-bar-title">{title}</span>}
			<div
				ref={stripRef}
				className="workspace-tabs term-tabs"
				role="tablist"
				aria-label={t("terminal.tabs")}
				data-fade-left={fade.left ? "true" : undefined}
				data-fade-right={fade.right ? "true" : undefined}
			>
				{tabs.map((tab) => {
					const isSelected = tab.key === activeKey;
					const tabIndex = tab.key === rovingKey ? 0 : -1;
					return (
						<div
							key={tab.key}
							className="workspace-tab-shell is-closable"
							data-selected={isSelected ? "true" : undefined}
						>
							<TabButton
								selected={isSelected}
								ref={(node) => {
									if (node === null) {
										buttonRefs.current.delete(tab.key);
									} else {
										buttonRefs.current.set(tab.key, node);
									}
								}}
								tabIndex={tabIndex}
								className="workspace-tab"
								onClick={() => onSelect(tab.key)}
								onAuxClick={(event) => {
									if (event.button === 1) {
										event.preventDefault();
										onClose(tab.key);
									}
								}}
								onKeyDown={(event) => onTabKeyDown(event, tab.key)}
							>
								<span className="workspace-tab-icon" aria-hidden="true">
									<SquareTerminal size={ICON_SIZE.md} />
								</span>
								{showHostPrefix ? <span className="term-tab-host">{tab.hostLabel}</span> : null}
								<span className="term-tab-name">{tab.label}</span>
								{tab.exitCode === undefined ? null : <Badge>{tab.exitCode}</Badge>}
							</TabButton>
							<IconButton
								size="xs"
								className="workspace-tab-close"
								aria-label={t("panel.closeTab", { name: tab.label })}
								onClick={(event) => {
									event.stopPropagation();
									onClose(tab.key);
								}}
							>
								<X size={ICON_SIZE.sm} aria-hidden="true" />
							</IconButton>
						</div>
					);
				})}
			</div>
			<IconButton
				ref={anchorRef}
				variant="ghost"
				size="xs"
				radius="pill"
				className="term-bar-add"
				disabled={addDisabled}
				aria-label={hasMultiHost ? t("terminal.hosts") : t("terminal.newTerminal")}
				aria-haspopup={hasMultiHost ? "menu" : undefined}
				aria-expanded={hasMultiHost ? isMenuOpen : undefined}
				onClick={() => {
					if (!hasMultiHost) {
						if (singleHost !== undefined && singleHost.disabled !== true) {
							onCreate(singleHost.endpoint);
						}
						return;
					}
					if (isMenuOpen) {
						closeMenu(true);
						return;
					}
					setPlaced(undefined);
					setIsMenuOpen(true);
				}}
			>
				<Plus size={ICON_SIZE.md} />
			</IconButton>
			{onToggleMaximize === undefined ? null : (
				<IconButton
					variant="ghost"
					size="xs"
					radius="pill"
					className="term-bar-action"
					aria-label={isMaximized ? t("terminal.restore") : t("terminal.maximize")}
					onClick={onToggleMaximize}
				>
					{isMaximized ? <Minimize2 size={ICON_SIZE.sm} /> : <Maximize2 size={ICON_SIZE.sm} />}
				</IconButton>
			)}
			{onDismiss === undefined ? null : (
				<IconButton
					variant="ghost"
					size="xs"
					radius="pill"
					className="term-bar-close"
					aria-label={t("terminal.collapse")}
					onClick={onDismiss}
				>
					<X size={ICON_SIZE.sm} />
				</IconButton>
			)}
			{!isMenuOpen || !hasMultiHost
				? null
				: createPortal(
						<div
							ref={menuRef}
							className="workspace-menu term-host-menu"
							role="menu"
							aria-label={t("terminal.hosts")}
							data-placed={placed === undefined ? "false" : undefined}
							style={menuStyle}
							onKeyDown={onMenuKeyDown}
						>
							{hosts.map((host) => (
								<ListRow
									as="button"
									key={host.endpoint}
									variant="menu"
									role="menuitem"
									className="workspace-menu-item"
									data-endpoint={host.endpoint}
									disabled={host.disabled === true}
									onClick={() => {
										onCreate(host.endpoint);
										closeMenu(false);
									}}
								>
									<span className="workspace-menu-icon" aria-hidden="true">
										{host.isLocal ? <Laptop size={ICON_SIZE.md} /> : <Server size={ICON_SIZE.md} />}
									</span>
									<span className="workspace-menu-label">{host.label}</span>
								</ListRow>
							))}
						</div>,
						document.body,
					)}
		</div>
	);
}
