/**
 * 自动化任务详情视图（匹配两级 List → Detail 架构）。
 *
 * 顶部展示任务标题、下次运行时间与操作条（立即运行 / 启用开关 / 编辑 / 删除）；
 * 正文左右分栏：左侧为精简可点击的运行历史行（不倾倒原始输出正文），右侧为无边框元数据栈。
 */
import type { AutomationRun, AutomationSummary } from "@facet/protocol";
import { Pencil, Play, Trash2, X } from "@facet/ui-primitives/icons";
import { type ReactNode, useState } from "react";
import { Button } from "../common/Button.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { ListRow } from "../common/ListRow.tsx";
import { StatusDot, type StatusDotTone } from "../common/StatusDot.tsx";
import { Switch } from "../common/Switch.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { useHoverTip } from "../tip.tsx";
import { formatRunMoment, runStatusView, scheduleLabel } from "./automation-schedule.ts";

/** 运行状态映射为语义圆点色调。 */
export function statusDotToneOf(tone: ReturnType<typeof runStatusView>["tone"]): StatusDotTone {
	if (tone === "done") return "ok";
	if (tone === "failed") return "err";
	if (tone === "running") return "accent";
	return "muted";
}

/** 格式化单次运行的耗时；缺少起止时间戳或倒挂时返回 undefined。 */
function formatDuration(startedAt?: number, finishedAt?: number): string | undefined {
	if (startedAt === undefined || finishedAt === undefined || finishedAt < startedAt) {
		return undefined;
	}
	const seconds = Math.round((finishedAt - startedAt) / 1000);
	if (seconds < 1) {
		return "<1s";
	}
	if (seconds < 60) {
		return `${seconds}s`;
	}
	const minutes = Math.floor(seconds / 60);
	const rest = seconds % 60;
	return rest === 0 ? `${minutes}m` : `${minutes}m ${rest}s`;
}

/** 取路径末段用于展示，兼容 POSIX 与 Windows 分隔符。 */
export function pathTail(path: string): string {
	const trimmed = path.replace(/[\\/]+$/, "");
	if (trimmed.length === 0) {
		return path;
	}
	const parts = trimmed.split(/[\\/]/);
	return parts[parts.length - 1] ?? path;
}

/** `AutomationDetailView` 参数。 */
export interface AutomationDetailViewProps {
	/** 当前选中的任务摘要 */
	summary: AutomationSummary;
	/** 该任务的运行历史记录 */
	runs: readonly AutomationRun[];
	/** 当前连接是否具备编辑权限 */
	canEdit: boolean;
	/** 当前正在执行的操作标识 */
	busyId: string | undefined;
	/** 立即运行一次 */
	onRunNow: () => void;
	/** 切换启用状态 */
	onToggleEnabled: (enabled: boolean) => void;
	/** 打开编辑弹窗 */
	onEdit: () => void;
	/** 请求删除确认 */
	onDelete: () => void;
	/** 取消排队或运行中的记录 */
	onCancelRun: (runId: string) => void;
	/** 打开某次运行对应的会话 */
	onOpenSession?: (file: string) => void;
}

/** 渲染单个自动化任务的详情视图。 */
export function AutomationDetailView({
	summary,
	runs,
	canEdit,
	busyId,
	onRunNow,
	onToggleEnabled,
	onEdit,
	onDelete,
	onCancelRun,
	onOpenSession,
}: AutomationDetailViewProps): ReactNode {
	const { t } = useI18n();
	const tip = useHoverTip();
	const [promptExpanded, setPromptExpanded] = useState(false);
	const automation = summary.automation;
	const promptText = automation.prompt.trim();

	return (
		<div className="auto-detail-inner">
			<div className="auto-detail-head">
				<div className="auto-detail-top">
					<h2 className="auto-detail-title ell">{automation.name}</h2>
					<div className="auto-detail-actions">
						<Button
							variant="secondary"
							size="sm"
							disabled={!canEdit || busyId === `run:${automation.id}`}
							onClick={onRunNow}
						>
							<Play size={ICON_SIZE.sm} aria-hidden="true" />
							{t("settings.automationsPage.runNow")}
						</Button>
						<Switch
							checked={automation.enabled}
							disabled={!canEdit || busyId === `toggle:${automation.id}`}
							aria-label={automation.name}
							onCheckedChange={onToggleEnabled}
						/>
						<IconButton
							size="sm"
							aria-label={t("settings.automationsPage.edit")}
							disabled={!canEdit}
							onClick={onEdit}
							{...tip.handlers(t("settings.automationsPage.edit"))}
						>
							<Pencil size={ICON_SIZE.md} aria-hidden="true" />
						</IconButton>
						<IconButton
							size="sm"
							aria-label={t("settings.automationsPage.delete")}
							disabled={!canEdit}
							onClick={onDelete}
							{...tip.handlers(t("settings.automationsPage.delete"))}
						>
							<Trash2 size={ICON_SIZE.md} aria-hidden="true" />
						</IconButton>
					</div>
				</div>
				<div className="auto-detail-sub">
					<span>
						{t("settings.automationsPage.nextRun", { time: formatRunMoment(automation.nextRunAt) })}
					</span>
				</div>
			</div>

			<div className="auto-detail-columns">
				<div className="auto-runs">
					<div className="auto-runs-head">{t("settings.automationsPage.history")}</div>
					{runs.length === 0 ? (
						<p className="auto-hint">{t("settings.automationsPage.noRuns")}</p>
					) : (
						<div className="auto-run-list">
							{runs.map((item) => {
								const view = runStatusView(item.status);
								const duration = formatDuration(item.startedAt, item.finishedAt);
								const canOpen = item.sessionFile !== undefined && onOpenSession !== undefined;
								const isActive = item.status === "pending" || item.status === "running";
								const errText =
									item.status === "failed" && item.error !== undefined && item.error.trim().length > 0
										? item.error.trim()
										: undefined;
								const mainContent = (
									<>
										<span className="auto-run-meta">
											<span className="auto-run-time mono">{formatRunMoment(item.scheduledFor)}</span>
											{duration === undefined ? null : <span className="auto-run-dur mono">{duration}</span>}
										</span>
										<StatusDot tone={statusDotToneOf(view.tone)} role="img" aria-label={t(view.labelKey)} />
									</>
								);
								return (
									<div key={item.id} className="auto-run-row">
										<div className="auto-run-top">
											{canOpen ? (
												<ListRow
													as="button"
													interactive
													className="auto-run-main"
													aria-label={t("settings.automationsPage.openSession")}
													onClick={() => onOpenSession(item.sessionFile ?? "")}
													{...tip.handlers(t("settings.automationsPage.openSession"))}
												>
													{mainContent}
												</ListRow>
											) : (
												<div className="auto-run-main is-static">{mainContent}</div>
											)}
											{isActive ? (
												<IconButton
													size="xs"
													aria-label={t("settings.automationsPage.cancelRun")}
													disabled={!canEdit || busyId === `cancel:${item.id}`}
													onClick={() => onCancelRun(item.id)}
													{...tip.handlers(t("settings.automationsPage.cancelRun"))}
												>
													<X size={ICON_SIZE.sm} aria-hidden="true" />
												</IconButton>
											) : null}
										</div>
										{errText === undefined ? null : <p className="auto-run-err">{errText}</p>}
									</div>
								);
							})}
						</div>
					)}
				</div>

				<aside className="auto-meta-stack">
					{promptText.length === 0 ? null : (
						<div className="auto-meta-section">
							<div className="auto-meta-label">{t("settings.automationsPage.prompt")}</div>
							<ListRow
								as="button"
								interactive={false}
								className={promptExpanded ? "auto-meta-prompt is-expanded" : "auto-meta-prompt"}
								onClick={() => setPromptExpanded((v) => !v)}
							>
								{promptText}
							</ListRow>
						</div>
					)}
					<div className="auto-meta-section">
						<div className="auto-meta-label">{t("settings.automationsPage.schedule")}</div>
						<div className="auto-meta-value">{scheduleLabel(automation.schedule.rrule, t)}</div>
					</div>
					<div className="auto-meta-section">
						<div className="auto-meta-label">{t("settings.automationsPage.directory")}</div>
						<div
							className={automation.cwd.trim().length > 0 ? "auto-meta-value mono ell" : "auto-meta-value"}
							title={automation.cwd.trim().length > 0 ? automation.cwd : undefined}
						>
							{automation.cwd.trim().length > 0
								? pathTail(automation.cwd)
								: t("settings.automationsPage.noDirectory")}
						</div>
					</div>
				</aside>
			</div>
			{tip.render()}
		</div>
	);
}
