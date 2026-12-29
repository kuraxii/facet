/**
 * 右侧栏变更视图顶栏交互控件：差异范围切换菜单 + 右侧 `Push | Commit / Amend` 分裂按钮。
 *
 * 两个弹出菜单复用同一个基于 `pageLayerStack` 的锚定浮层管理 Hook，确保 `Escape`、点击外部收起与模态栈协调一致。
 */
import type { GitDiffScope } from "@facet/protocol";
import { Check, ChevronDown, GitCommitHorizontal, History } from "@facet/ui-primitives/icons";
import {
	type CSSProperties,
	type KeyboardEvent as ReactKeyboardEvent,
	type ReactNode,
	type RefObject,
	useCallback,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { Button } from "../common/Button.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { MenuItem } from "../common/MenuItem.tsx";
import { SplitButton } from "../common/SplitButton.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { mountPageLayer } from "../layer-dom.ts";
import { pageLayerStack, shouldHandleLayerEscape } from "../layer-stack.ts";
import { useModalDepth } from "../modal.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import styles from "./changes.module.css";
import type { GitToolbarState, GitWriteAction } from "./changes-git-controls.ts";

/** 管理一个绑定在触发按钮上的弹出菜单层级（外部点击、Escape、卸载收尾）。 */
function useAnchoredPopup(
	triggerRef: RefObject<HTMLElement | null>,
	layerName: string,
): {
	isOpen: boolean;
	setIsOpen: (next: boolean | ((current: boolean) => boolean)) => void;
	close: (restoreFocus: boolean) => void;
	menuRef: RefObject<HTMLDivElement | null>;
	handleKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
} {
	const depth = useModalDepth();
	const [isOpen, setIsOpen] = useState(false);
	const menuRef = useRef<HTMLDivElement>(null);
	const layerIdRef = useRef<symbol>(Symbol(layerName));

	const close = useCallback(
		(restoreFocus: boolean): void => {
			setIsOpen(false);
			if (restoreFocus) {
				triggerRef.current?.focus();
			}
		},
		[triggerRef],
	);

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
	}, [close, depth, isOpen, triggerRef]);

	const handleKeyDown = useCallback(
		(event: ReactKeyboardEvent<HTMLDivElement>): void => {
			if (
				event.key === "Escape" &&
				shouldHandleLayerEscape(pageLayerStack, layerIdRef.current, event.defaultPrevented)
			) {
				event.preventDefault();
				event.stopPropagation();
				close(true);
			}
		},
		[close],
	);

	return { isOpen, setIsOpen, close, menuRef, handleKeyDown };
}

export interface ChangesScopeMenuProps {
	/** 当前选中的比较范围 */
	readonly scope: GitDiffScope;
	/** 远端主分支基准（不存在时禁用分支对比项） */
	readonly originBase?: { readonly branch: string; readonly ref: string };
	/** 切换范围 */
	readonly onSelect: (scope: GitDiffScope) => void;
}

/** 顶栏左侧差异范围切换器：`Uncommitted` / `Branch <main>`。 */
export function ChangesScopeMenu({ scope, originBase, onSelect }: ChangesScopeMenuProps): ReactNode {
	const { t } = useI18n();
	const id = useId();
	const triggerRef = useRef<HTMLButtonElement>(null);
	const popup = useAnchoredPopup(triggerRef, `changes-scope-${id}`);

	const anchorName = `--chg-scope-${id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
	const triggerStyle = { anchorName } as CSSProperties;
	const menuStyle = { positionAnchor: anchorName } as CSSProperties;
	const activeLabel =
		scope === "branch" && originBase !== undefined
			? t("panel.scopeBranch", { branch: originBase.branch })
			: t("panel.scopeUncommitted");

	const branchTitle = t("panel.scopeBranch", { branch: originBase?.branch ?? "main" });
	const branchDesc =
		originBase !== undefined ? t("panel.scopeBranchDesc", { ref: originBase.ref }) : undefined;

	const menuNode = popup.isOpen ? (
		<div
			ref={popup.menuRef}
			role="menu"
			aria-label={t("panel.scopeLabel")}
			className={styles.scopeMenu}
			style={menuStyle}
			onKeyDown={popup.handleKeyDown}
		>
			<MenuItem
				role="menuitemradio"
				aria-checked={scope === "uncommitted"}
				selected={scope === "uncommitted"}
				className={styles.popoverMenuItem}
				onClick={() => {
					popup.close(false);
					if (scope !== "uncommitted") {
						onSelect("uncommitted");
					}
				}}
			>
				<span className={styles.popoverItemText}>
					<span className={styles.popoverItemTitle}>{t("panel.scopeUncommitted")}</span>
					<span className={styles.popoverItemDesc}>{t("panel.scopeUncommittedDesc")}</span>
				</span>
				{scope === "uncommitted" ? (
					<Check size={ICON_SIZE.sm} className={styles.popoverCheck} aria-hidden="true" />
				) : null}
			</MenuItem>

			<MenuItem
				role="menuitemradio"
				aria-checked={scope === "branch"}
				selected={scope === "branch"}
				disabled={originBase === undefined}
				className={styles.popoverMenuItem}
				onClick={() => {
					popup.close(false);
					if (originBase !== undefined && scope !== "branch") {
						onSelect("branch");
					}
				}}
			>
				<span className={styles.popoverItemText}>
					<span className={styles.popoverItemTitle}>{branchTitle}</span>
					{branchDesc === undefined ? null : <span className={styles.popoverItemDesc}>{branchDesc}</span>}
				</span>
				{scope === "branch" ? (
					<Check size={ICON_SIZE.sm} className={styles.popoverCheck} aria-hidden="true" />
				) : null}
			</MenuItem>
		</div>
	) : null;

	return (
		<>
			<Button
				ref={triggerRef}
				variant="ghost"
				size="sm"
				className={styles.scopeTrigger}
				aria-label={t("panel.scopeLabel")}
				aria-haspopup="menu"
				aria-expanded={popup.isOpen}
				style={triggerStyle}
				onClick={() => popup.setIsOpen((open) => !open)}
			>
				<span className={styles.scopeTriggerLabel}>{activeLabel}</span>
				<ChevronDown size={ICON_SIZE.sm} aria-hidden="true" />
			</Button>
			{menuNode === null ? null : createPortal(menuNode, document.body)}
		</>
	);
}

export interface ChangesGitSplitButtonProps {
	/** 计算后的操作可用态 */
	readonly toolbar: GitToolbarState;
	/** 当前正在进行的写操作 */
	readonly busyAction: GitWriteAction | null;
	/** 直接推送 */
	readonly onPush: () => void;
	/** 直接修补提交（不弹窗） */
	readonly onAmend: () => void;
	/** 打开提交说明弹窗 */
	readonly onOpenCommit: () => void;
}

/** 顶栏右侧分裂操作按钮：左侧主动作 `Push`，右侧下拉菜单收拢 `Commit` 与 `Amend`。 */
export function ChangesGitSplitButton({
	toolbar,
	busyAction,
	onPush,
	onAmend,
	onOpenCommit,
}: ChangesGitSplitButtonProps): ReactNode {
	const { t } = useI18n();
	const id = useId();
	const triggerRef = useRef<HTMLButtonElement>(null);
	const popup = useAnchoredPopup(triggerRef, `changes-git-${id}`);

	const anchorName = `--chg-git-${id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
	const splitStyle = { anchorName } as CSSProperties;
	const menuStyle = { positionAnchor: anchorName } as CSSProperties;

	const menuNode = popup.isOpen ? (
		<div
			ref={popup.menuRef}
			role="menu"
			aria-label={t("panel.gitMoreActions")}
			className={styles.gitActionMenu}
			style={menuStyle}
			onKeyDown={popup.handleKeyDown}
		>
			<MenuItem
				disabled={!toolbar.canCommit}
				onClick={() => {
					popup.close(false);
					onOpenCommit();
				}}
			>
				<GitCommitHorizontal size={ICON_SIZE.sm} aria-hidden="true" />
				<span>{t("panel.gitCommit")}</span>
			</MenuItem>
			<MenuItem
				disabled={!toolbar.canAmend}
				onClick={() => {
					popup.close(false);
					onAmend();
				}}
			>
				<History size={ICON_SIZE.sm} aria-hidden="true" />
				<span>{t("panel.gitAmend")}</span>
			</MenuItem>
		</div>
	) : null;

	return (
		<>
			<SplitButton
				variant="primary"
				size="sm"
				radius="pill"
				className={styles.gitSplit}
				style={splitStyle}
				data-primary={toolbar.canPush ? "true" : "false"}
				data-busy={busyAction ?? undefined}
			>
				<Button
					variant="primary"
					size="sm"
					className={styles.gitSplitPrimary}
					disabled={!toolbar.canPush}
					onClick={onPush}
				>
					{t("panel.gitPush")}
				</Button>
				<IconButton
					ref={triggerRef}
					variant={toolbar.canPush ? "primary" : "ghost"}
					size="sm"
					className={styles.gitSplitChevron}
					aria-label={t("panel.gitMoreActions")}
					aria-haspopup="menu"
					aria-expanded={popup.isOpen}
					disabled={!toolbar.canOpenMenu}
					onClick={() => popup.setIsOpen((open) => !open)}
				>
					<ChevronDown size={ICON_SIZE.sm} aria-hidden="true" />
				</IconButton>
			</SplitButton>
			{menuNode === null ? null : createPortal(menuNode, document.body)}
		</>
	);
}
