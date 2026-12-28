/**
 * 变更标签：支持切换「未提交」与「自 origin 主分支以来」两种比较范围，并在顶栏右侧提供
 * Commit（弹窗输入提交说明）、Amend 与 Push 操作。
 */
import type { FileCommentRef, FileRef, GitFileChange } from "@facet/protocol";
import {
	ChangesDocument,
	CommitDialog,
	type GitWriteAction,
	resolveGitToolbarState,
	useI18n,
} from "@facet/ui";
import { StateNote } from "@facet/ui/primitives";
import { type ReactNode, useCallback, useState } from "react";
import type { WorkspaceDocs } from "../../hooks/useWorkspaceDocs.ts";
import { useHostClient } from "../../host-context.tsx";
import { useToast } from "../../toast-provider.tsx";

/** 变更标签的参数。 */
export interface ChangesTabProps {
	/** 文档数据 */
	docs: WorkspaceDocs;
	/** 当前会话所在的目录；没有会话时为空 */
	sessionCwd: string | undefined;
	/** 当前连接是否有写权限（只读 viewer 为 false） */
	canWrite?: boolean;
	/** 复制选中补丁文本回调 */
	copyText?: ((text: string) => void) | undefined;
	/** 把补丁选区转为结构化文件引用（文件名与起止行号） */
	onQuoteFile?: ((ref: FileRef) => void) | undefined;
	/** 在补丁行添加结构化行内评论 */
	onAddFileComment?: ((ref: FileCommentRef) => void) | undefined;
}

/** 变更标签。 */
export function ChangesTab({
	docs,
	sessionCwd,
	canWrite = true,
	copyText,
	onQuoteFile,
	onAddFileComment,
}: ChangesTabProps): ReactNode {
	const { t } = useI18n();
	const client = useHostClient();
	const toast = useToast();
	const [busyAction, setBusyAction] = useState<GitWriteAction | null>(null);
	const [isCommitOpen, setIsCommitOpen] = useState(false);
	const [commitError, setCommitError] = useState<string | undefined>(undefined);

	const runDirectAction = useCallback(
		async (
			action: Exclude<GitWriteAction, "commit">,
			work: (cwd: string) => Promise<void>,
		): Promise<void> => {
			if (sessionCwd === undefined || busyAction !== null) {
				return;
			}
			setBusyAction(action);
			try {
				await work(sessionCwd);
				await docs.refreshChanges({ force: true });
			} catch (error) {
				toast.show({
					level: "error",
					message: error instanceof Error ? error.message : String(error),
				});
			} finally {
				setBusyAction(null);
			}
		},
		[busyAction, docs, sessionCwd, toast],
	);

	const handlePush = useCallback(() => {
		void runDirectAction("push", (cwd) => client.gitPush(cwd));
	}, [client, runDirectAction]);

	const handleAmend = useCallback(() => {
		void runDirectAction("amend", (cwd) => client.gitAmendCommit(cwd));
	}, [client, runDirectAction]);

	const handleSubmitCommit = useCallback(
		async ({ message, includeUnstaged }: { message: string; includeUnstaged: boolean }) => {
			if (sessionCwd === undefined || busyAction !== null) {
				return;
			}
			setBusyAction("commit");
			setCommitError(undefined);
			try {
				await client.gitCreateCommit(sessionCwd, { message, includeUnstaged });
				setIsCommitOpen(false);
				await docs.refreshChanges({ force: true });
			} catch (error) {
				setCommitError(error instanceof Error ? error.message : String(error));
			} finally {
				setBusyAction(null);
			}
		},
		[busyAction, client, docs, sessionCwd],
	);

	const toolbarState = resolveGitToolbarState(docs.changes.status, { canWrite, busyAction });
	if (docs.isDirectoryMissing && sessionCwd !== undefined) {
		return <StateNote align="center">{t("panel.directoryMissing", { path: sessionCwd })}</StateNote>;
	}

	return (
		<>
			<ChangesDocument
				status={docs.changes.status}
				error={docs.changes.error}
				focusPath={docs.changesFocus?.path}
				focusRequestId={docs.changesFocus?.requestId}
				loadDiff={(file: GitFileChange) =>
					sessionCwd === undefined
						? Promise.reject(new Error(t("app.noSession")))
						: client.gitDiff(sessionCwd, file.path, file.status === "untracked", docs.changesScope)
				}
				onRefresh={() => void docs.refreshChanges({ force: true })}
				onCopy={copyText}
				onQuoteFile={onQuoteFile}
				onAddFileComment={onAddFileComment}
				gitControls={{
					scope: docs.changesScope,
					onScopeChange: docs.setChangesScope,
					canWrite,
					busyAction,
					onPush: handlePush,
					onAmend: handleAmend,
					onOpenCommit: () => {
						setCommitError(undefined);
						setIsCommitOpen(true);
					},
				}}
			/>
			<CommitDialog
				open={isCommitOpen}
				summary={toolbarState.commitSummary}
				busy={busyAction === "commit"}
				error={commitError}
				onClose={() => {
					if (busyAction !== "commit") {
						setIsCommitOpen(false);
					}
				}}
				onSubmit={(payload) => void handleSubmitCommit(payload)}
			/>
		</>
	);
}
