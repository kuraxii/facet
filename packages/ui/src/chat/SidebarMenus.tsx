/**
 * 侧栏会话行的右键菜单。
 *
 * 点外面、`Esc`、滚动都收起，打开后焦点落到第一个菜单项；改名与删除都就地展开输入框与
 * 二次确认。临时的编辑状态与忙碌/错误留在这里，真正做什么由调用方给（返回 Promise，抛错
 * 就把原话显示在菜单里）。
 */
import { type MouseEvent as ReactMouseEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Input } from "../common/Input.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { isComposingKey } from "../keys.ts";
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
			menu.querySelector<HTMLButtonElement>(".sb-menu-item")?.focus();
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

/** 会话菜单的参数。 */ export interface SessionMenuProps {
	/** 右键指向的会话 */
	session: SidebarSession;
	/** 视口位置 */
	position: MenuPosition | undefined;
	/** 收起菜单 */
	onClose: () => void;
	/** 改名 */
	onRename: (path: string, name: string | undefined) => Promise<void>;
	/** 删除会话 */
	onDelete: (path: string) => Promise<void>;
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
	onDelete,
	onReveal,
	onArchive,
	onPin,
}: SessionMenuProps): ReactNode {
	const { t } = useI18n();
	const [renameValue, setRenameValue] = useState<string | undefined>(undefined);
	const [isDeleting, setIsDeleting] = useState(false);
	const [isBusy, setIsBusy] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);
	const renameInputRef = useRef<HTMLInputElement>(null);
	const isRenaming = renameValue !== undefined;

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

	useMenuDismiss(".sb-session-menu", true, onClose, !isRenaming);

	// 展开改名输入框时自动聚焦并全选，方便直接键入新名字
	useEffect(() => {
		if (!isRenaming) {
			return;
		}
		const input = renameInputRef.current;
		if (input === null) {
			return;
		}
		input.focus();
		input.select();
	}, [isRenaming]);

	/** 提交改名；名字清空时恢复默认标题。 */
	const submit = async (): Promise<void> => {
		if (renameValue === undefined) {
			return;
		}
		const trimmed = renameValue.trim();
		await run(async () => await onRename(session.path, trimmed.length > 0 ? trimmed : undefined));
	};

	return (
		<div
			role="menu"
			aria-label={t("sidebar.sessionMenu")}
			className="sb-pop sb-session-menu sb-context-menu"
			style={{ left: position?.x, top: position?.y }}
			onContextMenu={(event) => event.preventDefault()}
		>
			{renameValue === undefined ? null : (
				<label className="sb-rename">
					<Input
						ref={renameInputRef}
						size="sm"
						value={renameValue}
						onChange={(event) => setRenameValue(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter" && !isComposingKey(event)) {
								void submit();
							}
							if (event.key === "Escape") {
								event.preventDefault();
								setRenameValue(undefined);
							}
						}}
						placeholder={t("sidebar.sessionName")}
						aria-label={t("sidebar.sessionName")}
					/>
					<button type="button" className="sb-opt-action" disabled={isBusy} onClick={() => void submit()}>
						{t("common.save")}
					</button>
				</label>
			)}

			{isDeleting ? (
				<div className="sb-confirm">
					<span className="sb-confirm-text">{t("sidebar.deleteSessionHint")}</span>
					<div className="sb-confirm-actions">
						<button
							type="button"
							className="sb-opt-action is-danger"
							disabled={isBusy}
							onClick={() => void run(async () => await onDelete(session.path))}
						>
							{t("common.delete")}
						</button>
						<button type="button" className="sb-opt-action" onClick={() => setIsDeleting(false)}>
							{t("common.cancel")}
						</button>
					</div>
				</div>
			) : (
				<div className="sb-menu-actions">
					<button type="button" className="sb-menu-item" onClick={() => setRenameValue(session.title)}>
						{t("common.rename")}
					</button>
					<button
						type="button"
						className="sb-menu-item"
						disabled={isBusy}
						onClick={() => void run(async () => await onReveal(session.cwd))}
					>
						{t("sidebar.revealSessionFolder")}
					</button>
					<button
						type="button"
						className="sb-menu-item"
						disabled={isBusy}
						onClick={() => void run(async () => await onPin(session.path, !session.isPinned))}
					>
						{session.isPinned ? t("sidebar.unpinSession") : t("sidebar.pinSession")}
					</button>
					<button
						type="button"
						className="sb-menu-item"
						disabled={isBusy}
						onClick={() => void run(async () => await onArchive(session.path))}
					>
						{t("sidebar.archiveSession")}
					</button>
					<button type="button" className="sb-menu-item is-danger" onClick={() => setIsDeleting(true)}>
						{t("common.delete")}
					</button>
				</div>
			)}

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
