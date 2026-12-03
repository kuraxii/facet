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
import { Check, Folder, GitBranch, GitFork, Trash2, X } from "lucide-react";
import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useState } from "react";
import { IconButton } from "../common/IconButton.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { ChevronIcon } from "../transcript/chevron.tsx";
import {
	type DraftWorktreeIntent,
	type DraftWorktreeOption,
	formatWorktreeShortLabel,
} from "./draft-worktree-options.ts";
import { SessionStatusMark } from "./session-status-mark.tsx";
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
	onChangeIntent,
	onRemoveWorktree,
}: DraftWorktreeMenuProps): ReactNode {
	const { t } = useI18n();
	const [confirmRemovePath, setConfirmRemovePath] = useState<string | undefined>(undefined);
	const [forceRemovePath, setForceRemovePath] = useState<string | undefined>(undefined);
	const [pendingAction, setPendingAction] = useState(false);
	const [menuError, setMenuError] = useState<string | undefined>(undefined);

	useEffect(() => {
		if (!isOpen) {
			setConfirmRemovePath(undefined);
			setForceRemovePath(undefined);
			setMenuError(undefined);
		}
	}, [isOpen]);

	const disabled = isBusy || pendingAction;
	const isWorktreeSelected = intent.kind !== "local";
	const activeWorktreeIcon = intent.kind !== "local";
	const chipLabel = chipLabelFor(branches, worktrees, intent, t);
	const defaultBaseBranch =
		(branches.currentBranch !== undefined && branches.currentBranch !== "(detached)"
			? branches.currentBranch
			: undefined) ??
		branches.branches[0]?.name ??
		"HEAD";
	const selectedBranchName = intent.kind === "new-worktree" ? intent.baseRef : branches.currentBranch;

	const runAction = async (work: () => Promise<void> | void): Promise<boolean> => {
		setPendingAction(true);
		setMenuError(undefined);
		try {
			await work();
			return true;
		} catch (failure) {
			const message = failure instanceof Error ? failure.message : String(failure);
			setMenuError(message);
			return false;
		} finally {
			setPendingAction(false);
		}
	};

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
		const ok = await runAction(async () => {
			await onCheckoutBranch(branchName);
			onChangeIntent({ kind: "local" });
		});
		if (ok) {
			onClose();
		}
	};

	const handleRemoveWorktree = async (path: string, force = false): Promise<void> => {
		if (onRemoveWorktree === undefined) {
			return;
		}
		setPendingAction(true);
		setMenuError(undefined);
		try {
			await onRemoveWorktree(path, force ? { force: true } : undefined);
			if (intent.kind === "existing-worktree" && samePath(intent.worktreePath, path)) {
				onChangeIntent({ kind: "local" });
			}
			setConfirmRemovePath(undefined);
			setForceRemovePath(undefined);
		} catch (failure) {
			const code =
				typeof failure === "object" && failure !== null ? (failure as { code?: unknown }).code : undefined;
			if (code === "worktree_dirty" && !force) {
				setForceRemovePath(path);
			}
			setMenuError(failure instanceof Error ? failure.message : String(failure));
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
			<button
				type="button"
				className={isWorktreeSelected ? "chip is-selected" : "chip"}
				aria-label={t("empty.selectBranch")}
				aria-expanded={isOpen}
				onClick={onToggle}
			>
				{activeWorktreeIcon ? <GitFork size={ICON_SIZE.sm} /> : <GitBranch size={ICON_SIZE.sm} />}
				<span className="ell">{chipLabel}</span>
				<ChevronIcon isOpen={isOpen} />
			</button>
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
						{branches.isDirty ? (
							<span className="chip-pop-meta">
								{t("empty.worktreeDirtyChanges", { count: branches.dirtyCount })}
							</span>
						) : null}
					</div>

					{worktrees.length > 0 ? (
						<>
							<hr className="chip-pop-divider" />
							<div className="chip-pop-section">
								<div className="chip-pop-head">{t("empty.worktrees")}</div>
								<div className="chip-pop-list is-worktree-list">
									{worktrees.map((wt) => {
										const active =
											intent.kind === "existing-worktree" && samePath(wt.path, intent.worktreePath);
										const confirming = confirmRemovePath === wt.path || forceRemovePath === wt.path;
										const needsForce = forceRemovePath === wt.path;
										return (
											<div key={wt.id} className="chip-pop-row-wrap">
												<button
													type="button"
													disabled={disabled}
													className={active ? "chip-pop-item is-on" : "chip-pop-item"}
													title={wt.path}
													onClick={() => {
														onChangeIntent({ kind: "existing-worktree", worktreePath: wt.path });
														onClose();
													}}
												>
													<span className="chip-pop-row">
														<GitFork size={ICON_SIZE.sm} />
														<span className="ell">{formatWorktreeShortLabel(wt)}</span>
													</span>
													<span className="chip-pop-row-end">
														{wt.runningCount > 0 ? <SessionStatusMark bucket="running" /> : null}
														{wt.sessionCount > 0 ? (
															<span className="chip-pop-meta">
																{t("empty.worktreeSessionCount", { count: wt.sessionCount })}
															</span>
														) : null}
														{active ? <Check size={ICON_SIZE.sm} /> : null}
													</span>
												</button>
												{onRemoveWorktree !== undefined ? (
													confirming ? (
														<div className="chip-pop-row-actions is-visible">
															<IconButton
																variant="ghost"
																size="xs"
																disabled={disabled || wt.runningCount > 0}
																aria-label={t("empty.confirmRemoveWorktree")}
																title={
																	needsForce ? t("empty.confirmRemoveWorktree") : t("empty.removeWorktree")
																}
																onClick={() => void handleRemoveWorktree(wt.path, needsForce)}
															>
																<Check size={ICON_SIZE.sm} />
															</IconButton>
															<IconButton
																variant="ghost"
																size="xs"
																disabled={disabled}
																aria-label={t("common.cancel")}
																onClick={() => {
																	setConfirmRemovePath(undefined);
																	setForceRemovePath(undefined);
																	setMenuError(undefined);
																}}
															>
																<X size={ICON_SIZE.sm} />
															</IconButton>
														</div>
													) : (
														<div className="chip-pop-row-actions">
															<IconButton
																variant="ghost"
																size="xs"
																disabled={disabled || wt.runningCount > 0}
																aria-label={t("empty.removeWorktree")}
																title={t("empty.removeWorktree")}
																onClick={() => {
																	setConfirmRemovePath(wt.path);
																	setForceRemovePath(undefined);
																	setMenuError(undefined);
																}}
															>
																<Trash2 size={ICON_SIZE.sm} />
															</IconButton>
														</div>
													)
												) : null}
											</div>
										);
									})}
								</div>
							</div>
						</>
					) : null}

					<hr className="chip-pop-divider" />

					<div className="chip-pop-section chip-pop-list">
						{branches.branches.map((branch) => {
							const active = intent.kind !== "existing-worktree" && branch.name === selectedBranchName;
							return (
								<button
									type="button"
									key={branch.name}
									disabled={disabled}
									className={active ? "chip-pop-item is-on" : "chip-pop-item"}
									onClick={() => void handleBranchClick(branch.name)}
								>
									<span className="chip-pop-row">
										<GitBranch size={ICON_SIZE.sm} />
										<span className="ell">{branch.name}</span>
									</span>
									{active ? <Check size={ICON_SIZE.sm} /> : null}
								</button>
							);
						})}
					</div>

					<hr className="chip-pop-divider" />

					<div className="chip-pop-section">
						<button
							type="button"
							disabled={disabled}
							className={intent.kind === "new-worktree" ? "chip-pop-item is-on" : "chip-pop-item"}
							onClick={handleToggleNewWorktree}
						>
							<span className="chip-pop-row">
								<GitFork size={ICON_SIZE.sm} />
								<span>{t("empty.newWorktree")}</span>
							</span>
							{intent.kind === "new-worktree" ? <Check size={ICON_SIZE.sm} /> : null}
						</button>
					</div>

					{menuError !== undefined ? <p className="chip-pop-error">{menuError}</p> : null}
				</div>
			) : null}
		</div>
	);
}
