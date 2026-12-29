/**
 * 引导页顶部的「分支 / Git Worktree」选择器胶囊与弹出菜单。
 *
 * 交互与结构约定：
 * - 非 Git 仓库或无项目时隐藏；
 * - 平时分为「项目头 + 分支列表 + Work in a New Worktree 开关」，与三段式项目菜单共用视觉语言；
 * - 选中「分支列表」中的分支时，若处于本地模式直接切换主目录分支；若开启了新建 worktree 则仅更新基准分支；
 * - 当项目已有活跃 worktree 时，顶部额外出现 Worktrees 分组供并发复用（附运行态指示与移除操作）。
 */
import type { GitBranchesResult } from "@facet/protocol";
import { Check, Folder, GitBranch, GitFork } from "@facet/ui-primitives/icons";
import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useState } from "react";
import { ChipButton } from "../common/ChipButton.tsx";
import { ConfirmDialog } from "../common/ConfirmDialog.tsx";
import { MenuItem } from "../common/MenuItem.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { ChevronIcon } from "../transcript/chevron.tsx";
import { DraftWorktreeListSection } from "./DraftWorktreeListSection.tsx";
import {
	type DraftWorktreeIntent,
	type DraftWorktreeOption,
	formatWorktreeShortLabel,
} from "./draft-worktree-options.ts";
import { samePath } from "./sidebar-model.ts";

export interface DraftWorktreeMenuProps {
	/** 弹出层容器引用，交给外层接入 `pageLayerStack` */
	popRef: RefObject<HTMLDivElement | null>;
	/** 是否展开 */
	isOpen: boolean;
	/** 主项目显示名 */
	projectLabel: string;
	/** 当前项目的分支状态与脏树计数 */
	branches: GitBranchesResult;
	/** 当前项目关联的已有活跃 worktree 列表 */
	worktrees: readonly DraftWorktreeOption[];
	/** 当前选中的工作区/分支意图 */
	intent: DraftWorktreeIntent;
	/** 是否正在切换分支或建删 worktree */
	isBusy?: boolean;
	/** 切换展开/关闭 */
	onToggle: () => void;
	/** 关闭弹出菜单 */
	onClose: () => void;
	/** 键盘逃生键处理 */
	onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
	/** 切换主项目本地分支 */
	onCheckoutBranch?: (branch: string) => Promise<void> | void;
	/** 切换分支前刷新一次仓库工作树状态，确认是否干净 */
	onRefreshBranches?: () => Promise<GitBranchesResult | undefined> | GitBranchesResult | undefined;
	/** 更新草稿 worktree 意图 */
	onChangeIntent: (next: DraftWorktreeIntent) => void;
	/** 移除已有 worktree；dirty 时外层可能拒绝并由二次确认传 `force: true` */
	onRemoveWorktree?: (path: string, options?: { force?: boolean }) => Promise<void> | void;
}

/** 胶囊芯片文案：本地模式显示当前分支；新建 worktree 显示 `<branch> · new worktree`；复用时显示该 worktree 名。 */
function chipLabelFor(
	branches: GitBranchesResult,
	worktrees: readonly DraftWorktreeOption[],
	intent: DraftWorktreeIntent,
	t: ReturnType<typeof useI18n>["t"],
): string {
	if (intent.kind === "new-worktree") {
		return t("empty.newWorktreeChip", { branch: intent.baseRef });
	}
	if (intent.kind === "existing-worktree") {
		const matched = worktrees.find((wt) => samePath(wt.path, intent.worktreePath));
		if (matched !== undefined) {
			return formatWorktreeShortLabel(matched);
		}
	}
	return branches.currentBranch ?? "HEAD";
}

export function DraftWorktreeMenu({
	popRef,
	isOpen,
	projectLabel,
	branches,
	worktrees,
	intent,
	isBusy = false,
	onToggle,
	onClose,
	onKeyDown,
	onCheckoutBranch,
	onRefreshBranches,
	onChangeIntent,
	onRemoveWorktree,
}: DraftWorktreeMenuProps): ReactNode {
	const { t } = useI18n();
	const [pendingRemove, setPendingRemove] = useState<
		{ worktree: DraftWorktreeOption; force: boolean } | undefined
	>(undefined);
	const [removeDialogError, setRemoveDialogError] = useState<string | undefined>(undefined);
	const [pendingCheckout, setPendingCheckout] = useState<{ branch: string; dirtyCount: number } | undefined>(
		undefined,
	);
	const [checkoutDialogError, setCheckoutDialogError] = useState<string | undefined>(undefined);
	const [pendingAction, setPendingAction] = useState(false);
	const [menuError, setMenuError] = useState<string | undefined>(undefined);

	useEffect(() => {
		if (!isOpen) {
			setMenuError(undefined);
		}
	}, [isOpen]);

	const disabled = isBusy || pendingAction;
	const activeWorktreeIcon = intent.kind !== "local";
	const chipLabel = chipLabelFor(branches, worktrees, intent, t);
	const defaultBaseBranch =
		(branches.currentBranch !== undefined && branches.currentBranch !== "(detached)"
			? branches.currentBranch
			: undefined) ??
		branches.branches[0]?.name ??
		"HEAD";
	const selectedBranchName = intent.kind === "new-worktree" ? intent.baseRef : branches.currentBranch;

	const handleBranchClick = async (branchName: string): Promise<void> => {
		if (intent.kind === "new-worktree") {
			onChangeIntent({ kind: "new-worktree", baseRef: branchName });
			onClose();
			return;
		}
		if (intent.kind === "local" && branchName === branches.currentBranch) {
			onClose();
			return;
		}
		if (onCheckoutBranch === undefined) {
			onChangeIntent({ kind: "local" });
			onClose();
			return;
		}
		setPendingAction(true);
		setMenuError(undefined);
		try {
			const latest = (await onRefreshBranches?.()) ?? branches;
			if (latest.isDirty) {
				setPendingCheckout({ branch: branchName, dirtyCount: latest.dirtyCount });
				setCheckoutDialogError(undefined);
				onClose();
				return;
			}
			await onCheckoutBranch(branchName);
			onChangeIntent({ kind: "local" });
			onClose();
		} catch (failure) {
			setMenuError(failure instanceof Error ? failure.message : String(failure));
		} finally {
			setPendingAction(false);
		}
	};

	const handleConfirmDirtyCheckout = async (): Promise<void> => {
		if (pendingCheckout === undefined || onCheckoutBranch === undefined) {
			return;
		}
		setPendingAction(true);
		setCheckoutDialogError(undefined);
		try {
			await onCheckoutBranch(pendingCheckout.branch);
			onChangeIntent({ kind: "local" });
			setPendingCheckout(undefined);
		} catch (failure) {
			setCheckoutDialogError(failure instanceof Error ? failure.message : String(failure));
		} finally {
			setPendingAction(false);
		}
	};

	const handleConfirmRemoveWorktree = async (): Promise<void> => {
		const target = pendingRemove;
		if (target === undefined || onRemoveWorktree === undefined) {
			return;
		}
		setPendingAction(true);
		setRemoveDialogError(undefined);
		try {
			await onRemoveWorktree(target.worktree.path, target.force ? { force: true } : undefined);
			if (intent.kind === "existing-worktree" && samePath(intent.worktreePath, target.worktree.path)) {
				onChangeIntent({ kind: "local" });
			}
			setPendingRemove(undefined);
		} catch (failure) {
			const code =
				typeof failure === "object" && failure !== null ? (failure as { code?: unknown }).code : undefined;
			if (code === "worktree_dirty" && !target.force) {
				// 检测到未提交改动时在同一个弹窗内升级为强制移除警示，避免行内图标缺少风险说明
				setPendingRemove({ worktree: target.worktree, force: true });
				setRemoveDialogError(undefined);
				return;
			}
			setRemoveDialogError(failure instanceof Error ? failure.message : String(failure));
		} finally {
			setPendingAction(false);
		}
	};

	const handleToggleNewWorktree = (): void => {
		if (intent.kind === "new-worktree") {
			onChangeIntent({ kind: "local" });
		} else {
			onChangeIntent({ kind: "new-worktree", baseRef: defaultBaseBranch });
		}
		onClose();
	};

	return (
		<div className="chip-wrap">
			<ChipButton aria-label={t("empty.selectBranch")} aria-expanded={isOpen} onClick={onToggle}>
				{activeWorktreeIcon ? <GitFork size={ICON_SIZE.sm} /> : <GitBranch size={ICON_SIZE.sm} />}
				<span className="ell">{chipLabel}</span>
				<ChevronIcon isOpen={isOpen} />
			</ChipButton>
			{isOpen ? (
				// biome-ignore lint/a11y/useSemanticElements: 分支与 worktree 选择弹出菜单
				<div
					ref={popRef}
					className="chip-pop is-project is-worktree"
					role="group"
					aria-label={t("empty.selectBranch")}
					onKeyDown={onKeyDown}
				>
					<div className="chip-pop-head">
						<span className="chip-pop-row">
							<Folder size={ICON_SIZE.sm} />
							<span className="ell">{projectLabel}</span>
						</span>
					</div>

					<DraftWorktreeListSection
						worktrees={worktrees}
						intent={intent}
						disabled={disabled}
						canRemove={onRemoveWorktree !== undefined}
						onSelectWorktree={(path) => {
							onChangeIntent({ kind: "existing-worktree", worktreePath: path });
							onClose();
						}}
						onRequestRemove={(wt) => {
							onClose();
							setRemoveDialogError(undefined);
							setPendingRemove({ worktree: wt, force: false });
						}}
					/>

					<hr className="chip-pop-divider" />

					<div className="chip-pop-section chip-pop-list">
						{branches.branches.map((branch) => {
							const active = intent.kind !== "existing-worktree" && branch.name === selectedBranchName;
							return (
								<MenuItem
									key={branch.name}
									disabled={disabled}
									selected={active}
									onClick={() => void handleBranchClick(branch.name)}
								>
									<span className="chip-pop-row">
										<GitBranch size={ICON_SIZE.sm} />
										<span className="ell">{branch.name}</span>
									</span>
								</MenuItem>
							);
						})}
					</div>

					<hr className="chip-pop-divider" />

					<div className="chip-pop-section">
						<MenuItem
							disabled={disabled}
							selected={intent.kind === "new-worktree"}
							onClick={handleToggleNewWorktree}
						>
							<span className="chip-pop-row">
								<GitFork size={ICON_SIZE.sm} />
								<span>{t("empty.newWorktree")}</span>
							</span>
							{intent.kind === "new-worktree" ? <Check size={ICON_SIZE.sm} /> : null}
						</MenuItem>
					</div>

					{menuError !== undefined ? <p className="chip-pop-error">{menuError}</p> : null}
				</div>
			) : null}
			<ConfirmDialog
				open={pendingCheckout !== undefined}
				title={t("empty.checkoutDirtyTitle")}
				description={
					pendingCheckout === undefined
						? ""
						: t("empty.checkoutDirtyHint", {
								project: projectLabel,
								count: pendingCheckout.dirtyCount,
								branch: pendingCheckout.branch,
							})
				}
				confirmLabel={t("empty.checkoutDirtyConfirm")}
				busy={pendingAction}
				error={checkoutDialogError}
				onCancel={() => {
					setPendingCheckout(undefined);
					setCheckoutDialogError(undefined);
				}}
				onConfirm={() => void handleConfirmDirtyCheckout()}
			/>
			<ConfirmDialog
				open={pendingRemove !== undefined}
				tone="danger"
				title={pendingRemove?.force ? t("empty.forceRemoveWorktreeTitle") : t("empty.removeWorktreeTitle")}
				description={
					pendingRemove === undefined
						? ""
						: t(pendingRemove.force ? "empty.forceRemoveWorktreeBody" : "empty.removeWorktreeBody", {
								name: formatWorktreeShortLabel(pendingRemove.worktree),
							})
				}
				confirmLabel={
					pendingRemove?.force ? t("empty.forceRemoveWorktreeConfirm") : t("empty.removeWorktree")
				}
				busy={pendingAction}
				error={removeDialogError}
				onCancel={() => {
					setPendingRemove(undefined);
					setRemoveDialogError(undefined);
				}}
				onConfirm={() => void handleConfirmRemoveWorktree()}
			/>
		</div>
	);
}
