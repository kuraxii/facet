/**
 * 设置里的「归档」分区。
 *
 * 归档的会话不进侧栏，收口到这里：列出已归档的会话，允许恢复回活跃区，或显式物理删除。
 * 只负责呈现与触发，拉数据与执行命令由宿主给（它与会话客户端在一起）。
 *
 * 界面不出现「已归档」这类状态文字：这一页本身就是归档的容器，每行只描述会话自身——标题、
 * 目录与操作。
 */
import { SESSION_RETENTION_DAYS } from "@facet/protocol";
import { ArchiveRestore, FolderOpen, Trash2 } from "@facet/ui-primitives/icons";
import { useState } from "react";
import { Button } from "../common/Button.tsx";
import { ConfirmDialog } from "../common/ConfirmDialog.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { Input } from "../common/Input.tsx";
import { ListRow } from "../common/ListRow.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { SettingsGroup, SettingsRow, StatusNote } from "./settings-layout.tsx";
import { baseName } from "./sidebar-model.ts";

/** 一行归档会话。 */
export interface ArchivedSessionRow {
	/** 会话文件路径，恢复与删除都用它 */
	path: string;
	/** 标题：会话名，没有名字时是首条消息 */
	title: string;
	/** 所属目录 */
	cwd: string;
}

export interface ArchivedSectionProps {
	/** 已归档的会话，按归档时刻倒序 */
	sessions: readonly ArchivedSessionRow[];
	/** 还没有拿到第一批 */
	isLoading: boolean;
	/** 读取失败的原话 */
	error: string | undefined;
	/** 重新读取 */
	onRefresh: () => void;
	/** 恢复回活跃区 */
	onRestore: (path: string) => Promise<void>;
	/** 物理删除会话文件 */
	onDelete: (path: string) => Promise<void>;
	/** 已收起的会话保留天数草稿值；不传时不显示这一项 */
	retentionDays?: number;
	/** 修改保留天数 */
	onRetentionDaysChange?: (days: number) => void;
}

/** 取目录末段作为展示名（由 `sidebar-model` 给出，两种分隔符都兼容）。 */

export function ArchivedSection({
	sessions,
	isLoading,
	error,
	onRefresh,
	onRestore,
	onDelete,
	retentionDays,
	onRetentionDaysChange,
}: ArchivedSectionProps): React.JSX.Element {
	const { t } = useI18n();
	/** 正在跑的恢复或删除，按会话文件记 */
	const [busyPath, setBusyPath] = useState<string | undefined>(undefined);
	const [actionError, setActionError] = useState<string | undefined>(undefined);
	const [pendingDelete, setPendingDelete] = useState<ArchivedSessionRow | undefined>(undefined);
	const [deleteError, setDeleteError] = useState<string | undefined>(undefined);

	const run = async (path: string, work: () => Promise<void>): Promise<void> => {
		setBusyPath(path);
		setActionError(undefined);
		try {
			await work();
		} catch (failure) {
			setActionError(failure instanceof Error ? failure.message : String(failure));
		} finally {
			setBusyPath(undefined);
		}
	};

	const confirmDelete = async (): Promise<void> => {
		const target = pendingDelete;
		if (target === undefined) {
			return;
		}
		setBusyPath(target.path);
		setDeleteError(undefined);
		try {
			await onDelete(target.path);
			setPendingDelete(undefined);
		} catch (failure) {
			setDeleteError(failure instanceof Error ? failure.message : String(failure));
		} finally {
			setBusyPath(undefined);
		}
	};

	/** 保留天数的输入行：它决定已收起的会话放多久落到这一页 */
	const retentionRow =
		retentionDays === undefined || onRetentionDaysChange === undefined ? null : (
			<section className="set-section">
				<SettingsGroup label={t("settings.group.session")}>
					<SettingsRow title={t("settings.retention")}>
						<Input
							type="number"
							size="sm"
							className="set-number mono"
							min={SESSION_RETENTION_DAYS.min}
							max={SESSION_RETENTION_DAYS.max}
							step={1}
							value={String(retentionDays)}
							aria-label={t("settings.retention")}
							onChange={(event) => {
								const next = Number(event.target.value);
								if (!Number.isFinite(next)) {
									return;
								}
								onRetentionDaysChange(
									Math.min(
										SESSION_RETENTION_DAYS.max,
										Math.max(SESSION_RETENTION_DAYS.min, Math.round(next)),
									),
								);
							}}
						/>
					</SettingsRow>
				</SettingsGroup>
			</section>
		);

	if (error !== undefined) {
		// 只给事实：错误原话加一个重试入口，不叠「读取失败」之类的标签；保留天数照旧可改
		return (
			<>
				{retentionRow}
				<StatusNote message={error} onRetry={onRefresh} />
			</>
		);
	}

	if (isLoading && sessions.length === 0) {
		return <>{retentionRow}</>;
	}

	if (sessions.length === 0) {
		return (
			<>
				{retentionRow}
				<SettingsGroup>
					<p className="archived-empty">{t("settings.archivedPage.empty")}</p>
				</SettingsGroup>
			</>
		);
	}

	return (
		<>
			{retentionRow}
			<SettingsGroup>
				<ul className="archived-list">
					{sessions.map((session) => {
						const cwd = session.cwd ?? "";
						const cwdLabel = cwd.length > 0 ? baseName(cwd) || cwd : "";
						return (
							<ListRow as="li" key={session.path} className="archived-row" interactive={false}>
								<span className="archived-icon">
									<FolderOpen size={ICON_SIZE.md} />
								</span>
								<span className="archived-text">
									<span className="archived-title ell">{session.title ?? ""}</span>
									<span className="archived-meta ell">{cwdLabel}</span>
								</span>
								<span className="archived-actions">
									<Button
										variant="secondary"
										size="sm"
										disabled={busyPath !== undefined}
										onClick={() => void run(session.path, async () => await onRestore(session.path))}
									>
										<ArchiveRestore size={ICON_SIZE.sm} />
										{t("settings.archivedPage.restore")}
									</Button>
									<IconButton
										size="sm"
										aria-label={t("common.delete")}
										disabled={busyPath !== undefined}
										onClick={() => {
											setDeleteError(undefined);
											setPendingDelete(session);
										}}
									>
										<Trash2 size={ICON_SIZE.sm} />
									</IconButton>
								</span>
							</ListRow>
						);
					})}
				</ul>
			</SettingsGroup>
			{actionError === undefined ? null : <StatusNote message={actionError} />}
			<ConfirmDialog
				open={pendingDelete !== undefined}
				tone="danger"
				title={t("sidebar.deleteSessionTitle")}
				description={t("sidebar.deleteSessionBody", {
					title: pendingDelete?.title || t("sidebar.untitled"),
				})}
				confirmLabel={t("common.delete")}
				busy={busyPath !== undefined}
				error={deleteError}
				onCancel={() => {
					setPendingDelete(undefined);
					setDeleteError(undefined);
				}}
				onConfirm={() => void confirmDelete()}
			/>
		</>
	);
}
