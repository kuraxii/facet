/**
 * 侧栏会话行的右键菜单。
 *
 * 点外面、`Esc`、滚动都收起，打开后焦点落到第一个菜单项；改名与删除都交给调用方弹出统一
 * 模态框。临时的忙碌/错误留在这里，真正做什么由调用方给（返回 Promise，抛错就把原话显示在
 * 菜单里）。
 */
import { type MouseEvent as ReactMouseEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { MenuItem } from "../common/MenuItem.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import type { SidebarSession } from "./sidebar-model.ts";

/** 菜单在视口里的位置。 */
export interface MenuPosition {
	/** 左边距，px */
	x: number;
	/** 上边距，px */
	y: number;
}

/** 菜单外壳：负责点外面 / Esc / 侧栏滚动收起，以及打开后聚焦第一项。 */
function useMenuDismiss(
	selector: string,
	isOpen: boolean,
	close: () => void,
	dismissOnScroll: boolean,
): void {
	const closeRef = useRef(close);
	closeRef.current = close;
	const dismissOnScrollRef = useRef(dismissOnScroll);
	dismissOnScrollRef.current = dismissOnScroll;

	useEffect(() => {
		if (!isOpen) {
			return;
		}
		const onPointerDown = (event: PointerEvent) => {
			const target = event.target;
			if (!(target instanceof Element)) return;
			if (target.closest(selector) !== null) return;
			closeRef.current();
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented) return;
			// 吃掉这次按键：外层抽屉看 `defaultPrevented`，一次 Esc 只关最内层
			event.preventDefault();
			closeRef.current();
		};
		const onScroll = (event: Event) => {
			if (!dismissOnScrollRef.current) return;
			const target = event.target;
			// 只有侧栏内部滚动才收起菜单；聊天正文流式自动滚底、终端等外区域滚动不误关菜单
			if (target instanceof Element && target.closest(".sb") === null) return;
			closeRef.current();
		};
		const frame = requestAnimationFrame(() => {
			const menu = document.querySelector<HTMLElement>(selector);
			if (menu === null || menu.contains(document.activeElement)) return;
			menu.querySelector<HTMLButtonElement>(".ui-menu-item")?.focus();
		});
		document.addEventListener("pointerdown", onPointerDown);
		document.addEventListener("keydown", onKeyDown);
		window.addEventListener("scroll", onScroll, { passive: true, capture: true });
		return () => {
			cancelAnimationFrame(frame);
			document.removeEventListener("pointerdown", onPointerDown);
			document.removeEventListener("keydown", onKeyDown);
			window.removeEventListener("scroll", onScroll, { capture: true });
		};
	}, [isOpen, selector]);
}

/** 会话菜单的参数。 */
export interface SessionMenuProps {
	/** 右键指向的会话 */
	session: SidebarSession;
	/** 视口位置 */
	position: MenuPosition | undefined;
	/** 收起菜单 */
	onClose: () => void;
	/** 重命名会话：由调用方弹出统一输入弹窗 */
	onRename: () => void;
	/** 按模型自动重新生成会话名 */
	onAutoRename?: ((path: string) => Promise<void>) | undefined;
	/** 当前会话是否已有自动重命名请求在途 */
	isAutoRenaming?: boolean | undefined;
	/** 删除会话：由调用方弹出统一确认弹窗 */
	onDelete: () => void;
	/** 在系统里打开会话所在目录 */
	onReveal: (cwd: string) => Promise<void>;
	/** 归档：冻结并移出日常视野；恢复入口在设置里 */
	onArchive: (path: string) => Promise<void>;
	/** 置顶或取消置顶：钉在活跃区最前，超期也不归档 */
	onPin: (path: string, pinned: boolean) => Promise<void>;
}

/** 会话右键菜单。 */
export function SessionMenu({
	session,
	position,
	onClose,
	onRename,
	onAutoRename,
	isAutoRenaming = false,
	onDelete,
	onReveal,
	onArchive,
	onPin,
}: SessionMenuProps): ReactNode {
	const { t } = useI18n();
	const [isBusy, setIsBusy] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);

	/** 跑一次会话操作：成功收起菜单，失败把原话留在菜单里。 */
	const run = async (work: () => Promise<void>): Promise<void> => {
		setIsBusy(true);
		setError(undefined);
		try {
			await work();
			onClose();
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : String(failure));
		} finally {
			setIsBusy(false);
		}
	};

	useMenuDismiss(".sb-session-menu", true, onClose, true);

	return (
		<div
			role="menu"
			aria-label={t("sidebar.sessionMenu")}
			className="sb-pop sb-session-menu sb-context-menu"
			style={{ left: position?.x, top: position?.y }}
			onContextMenu={(event) => event.preventDefault()}
		>
			<div className="sb-menu-actions">
				<MenuItem
					disabled={isBusy}
					onClick={() => {
						onClose();
						onRename();
					}}
				>
					{t("common.rename")}
				</MenuItem>
				{onAutoRename === undefined ? null : (
					<MenuItem
						disabled={isBusy || session.isRunning || isAutoRenaming}
						onClick={() => {
							onClose();
							void onAutoRename(session.path).catch(() => undefined);
						}}
					>
						{t("sidebar.autoRenameSession")}
					</MenuItem>
				)}
				<MenuItem disabled={isBusy} onClick={() => void run(async () => await onReveal(session.cwd))}>
					{t("sidebar.revealSessionFolder")}
				</MenuItem>
				<MenuItem
					disabled={isBusy}
					onClick={() => void run(async () => await onPin(session.path, !session.isPinned))}
				>
					{session.isPinned ? t("sidebar.unpinSession") : t("sidebar.pinSession")}
				</MenuItem>
				<hr className="sb-menu-divider" />
				<MenuItem disabled={isBusy} onClick={() => void run(async () => await onArchive(session.path))}>
					{t("sidebar.archiveSession")}
				</MenuItem>
				<MenuItem
					tone="danger"
					disabled={isBusy}
					onClick={() => {
						onClose();
						onDelete();
					}}
				>
					{t("common.delete")}
				</MenuItem>
			</div>

			{error === undefined ? null : <p className="sb-menu-error">{error}</p>}
		</div>
	);
}

/** 右键事件的视口位置，夹进窗口内。 */
export function menuPositionOf(event: ReactMouseEvent<HTMLElement>): MenuPosition {
	return {
		x: Math.min(event.clientX, window.innerWidth - 240),
		y: Math.min(event.clientY, window.innerHeight - 180),
	};
}
