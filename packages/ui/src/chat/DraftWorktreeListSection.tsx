/**
 * 分支/worktree 菜单顶部的「已有活跃 worktree」列表分段，含运行态圆点、会话数与两段式删除确认。
 */
import { Check, GitFork, Trash2, X } from "@facet/ui-primitives/icons";
import type { ReactNode } from "react";
import { IconButton } from "../common/IconButton.tsx";
import { MenuItem } from "../common/MenuItem.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import {
	type DraftWorktreeIntent,
	type DraftWorktreeOption,
	formatWorktreeShortLabel,
} from "./draft-worktree-options.ts";
import { SessionStatusMark } from "./session-status-mark.tsx";
import { samePath } from "./sidebar-model.ts";

export interface DraftWorktreeListSectionProps {
	/** 当前项目关联的活跃 worktree 清单 */
	worktrees: readonly DraftWorktreeOption[];
	/** 当前草稿意图（决定高亮项） */
	intent: DraftWorktreeIntent;
	/** 是否处于操作禁用状态 */
	disabled: boolean;
	/** 是否允许移除 worktree */
	canRemove: boolean;
	/** 正在一次确认移除的 worktree 路径 */
	confirmRemovePath: string | undefined;
	/** 因未提交改动等待强制二次确认移除的 worktree 路径 */
	forceRemovePath: string | undefined;
	/** 选中某个既有 worktree 复用 */
	onSelectWorktree: (path: string) => void;
	/** 开始确认删除 */
	onStartConfirmRemove: (path: string) => void;
	/** 取消确认删除 */
	onCancelConfirmRemove: () => void;
	/** 执行删除 */
	onConfirmRemove: (path: string, force: boolean) => void;
}

/** 已有 worktree 列表分段。 */
export function DraftWorktreeListSection({
	worktrees,
	intent,
	disabled,
	canRemove,
	confirmRemovePath,
	forceRemovePath,
	onSelectWorktree,
	onStartConfirmRemove,
	onCancelConfirmRemove,
	onConfirmRemove,
}: DraftWorktreeListSectionProps): ReactNode {
	const { t } = useI18n();
	if (worktrees.length === 0) {
		return null;
	}

	return (
		<>
			<hr className="chip-pop-divider" />
			<div className="chip-pop-section">
				<div className="chip-pop-head">{t("empty.worktrees")}</div>
				<div className="chip-pop-list is-worktree-list">
					{worktrees.map((wt) => {
						const active = intent.kind === "existing-worktree" && samePath(wt.path, intent.worktreePath);
						const confirming = confirmRemovePath === wt.path || forceRemovePath === wt.path;
						const needsForce = forceRemovePath === wt.path;
						return (
							<div key={wt.id} className="chip-pop-row-wrap">
								<MenuItem
									disabled={disabled}
									selected={active}
									title={wt.path}
									onClick={() => onSelectWorktree(wt.path)}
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
								</MenuItem>
								{canRemove ? (
									confirming ? (
										<div className="chip-pop-row-actions is-visible">
											<IconButton
												variant="ghost"
												size="xs"
												disabled={disabled || wt.runningCount > 0}
												aria-label={t("empty.confirmRemoveWorktree")}
												title={needsForce ? t("empty.confirmRemoveWorktree") : t("empty.removeWorktree")}
												onClick={() => onConfirmRemove(wt.path, needsForce)}
											>
												<Check size={ICON_SIZE.sm} />
											</IconButton>
											<IconButton
												variant="ghost"
												size="xs"
												disabled={disabled}
												aria-label={t("common.cancel")}
												onClick={onCancelConfirmRemove}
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
												onClick={() => onStartConfirmRemove(wt.path)}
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
	);
}
