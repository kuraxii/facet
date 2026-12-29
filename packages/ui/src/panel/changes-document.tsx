/**
 * 主区域的变更文档。
 *
 * 把工作树里所有文件按顺序放在同一个滚动区：文件头吸顶，点文件头折叠该文件的补丁，补丁
 * 进入视口附近才取。这里只显示工作树相对 HEAD 的差异。
 */

import type {
	FileCommentRef,
	FileRef,
	GitDiff,
	GitDiffScope,
	GitFileChange,
	GitStatus,
} from "@facet/protocol";
import { ChevronRight, ChevronsDownUp, ChevronsUpDown } from "@facet/ui-primitives/icons";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "../common/Button.tsx";
import { Disclosure } from "../common/Disclosure.tsx";
import { FileSymbolIcon } from "../common/FileSymbolIcon.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { LoadingBar } from "../common/LoadingBar.tsx";
import { StateNote } from "../common/StateNote.tsx";
import { ScrollArea } from "../common/scroll-area.tsx";
import { GitPatch } from "../git/git-patch.tsx";
import { ChangeMark, changeStatusLabelKey } from "../git/git-status-mark.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import styles from "./changes.module.css";
import {
	type GitWriteAction,
	resolveEffectiveScope,
	resolveGitToolbarState,
} from "./changes-git-controls.ts";
import { ChangesGitSplitButton, ChangesScopeMenu } from "./changes-toolbar-actions.tsx";

/** 变更文档顶栏附带的 Git 范围切换与操作入口（Review 页提供，提交详情不提供）。 */
export interface ChangesGitControls {
	/** 当前选中的比较范围 */
	readonly scope: GitDiffScope;
	/** 切换比较范围 */
	readonly onScopeChange: (scope: GitDiffScope) => void;
	/** 当前连接是否有写权限 */
	readonly canWrite: boolean;
	/** 正在执行中的 Git 动作 */
	readonly busyAction: GitWriteAction | null;
	/** 触发直接推送 */
	readonly onPush: () => void;
	/** 触发直接修补提交（不弹窗） */
	readonly onAmend: () => void;
	/** 打开 Commit 说明弹窗 */
	readonly onOpenCommit: () => void;
}

export interface ChangesDocumentProps {
	/** 工作树状态 */
	status: GitStatus | undefined;
	/** 取状态失败的原因 */
	error: string | undefined;
	/** 顶栏标题；不给时用分支名 */
	title?: string;
	/** 没有文件时的说明；不给时按工作树干净处理 */
	emptyMessage?: string;
	/** 需要定位的文件路径；不给时不做定位（提交详情没有文件列表可点） */
	focusPath?: string | undefined;
	/** 同一次定位的序号 */
	focusRequestId?: number | undefined;
	/** 取某个文件的补丁 */
	loadDiff: (file: GitFileChange) => Promise<GitDiff>;
	/** 重新取工作树状态 */
	onRefresh: () => void;
	/**
	 * 挂在顶栏最右端的额外动作。
	 *
	 * 工作区用它放「展开变更列表」：列表收起之后预览占满，这个入口跟着顶栏走。
	 */
	toolbarTrailing?: ReactNode;
	/**
	 * 挂在顶栏最左端的额外动作。
	 *
	 * 工作区用它放「返回列表」：右栏窄到只能单栏钻取时，顶栏左端一枚向左的箭头就是唯一
	 * 的退路。
	 */
	toolbarLeading?: ReactNode;
	/** Review 页顶栏的差异范围与 Commit / Amend / Push 操作入口 */
	gitControls?: ChangesGitControls;
	/** 复制补丁选中文本回调 */
	onCopy?: ((text: string) => void) | undefined;
	/** 从补丁选区创建结构化文件引用 */
	onQuoteFile?: ((ref: FileRef) => void) | undefined;
	/** 从补丁行创建结构化行内评论 */
	onAddFileComment?: ((ref: FileCommentRef) => void) | undefined;
}

/** 一个文件补丁的加载状态。 */
type DiffState =
	| { kind: "idle" }
	| { kind: "loading" }
	| { kind: "ready"; diff: GitDiff }
	| { kind: "failed"; error: string };

/** 文件名。 */
function fileName(path: string): string {
	return path.split("/").pop() ?? path;
}

/** 文件名之外的部分；顶层文件为空。 */
function directoryName(path: string): string {
	const index = path.lastIndexOf("/");
	return index < 0 ? "" : path.slice(0, index);
}

/** 工作树状态的内容摘要；只看会影响补丁的字段。 */
function statusSignature(status: GitStatus | undefined): string {
	if (status === undefined) {
		return "";
	}
	return [
		status.branch ?? "",
		status.upstream?.ahead ?? "",
		status.upstream?.behind ?? "",
		...status.files.map(
			(file) =>
				`${file.path}:${file.oldPath ?? ""}:${file.status}:${file.added}:${file.removed}:${file.binary ? 1 : 0}`,
		),
	].join("|");
}

/** 文件补丁段。 */
function ChangesFileSection({
	file,
	isCollapsed,
	isFocused,
	focusRequestId,
	loadDiff,
	onToggle,
	scrollElement,
	layoutVersion,
	onLayoutChange,
	onCopy,
	onQuoteFile,
	onAddFileComment,
}: {
	file: GitFileChange;
	isCollapsed: boolean;
	isFocused: boolean;
	focusRequestId: number | undefined;
	loadDiff: (file: GitFileChange) => Promise<GitDiff>;
	onToggle: (path: string) => void;
	scrollElement: HTMLElement | null;
	layoutVersion: number;
	onLayoutChange: () => void;
	onCopy: ((text: string) => void) | undefined;
	onQuoteFile: ((ref: FileRef) => void) | undefined;
	onAddFileComment: ((ref: FileCommentRef) => void) | undefined;
}): ReactNode {
	const { t } = useI18n();
	const sectionRef = useRef<HTMLElement | null>(null);
	const loadRef = useRef(loadDiff);
	loadRef.current = loadDiff;
	const requestRef = useRef(0);
	const mountedRef = useRef(true);
	const [isVisible, setIsVisible] = useState(false);
	const [state, setState] = useState<DiffState>({ kind: "idle" });
	const statusLabel = t(changeStatusLabelKey(file.status));

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	useEffect(() => {
		const node = sectionRef.current;
		if (isVisible || node === null) {
			return;
		}
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) {
					setIsVisible(true);
					observer.disconnect();
				}
			},
			{ root: scrollElement, rootMargin: "400px 0px" },
		);
		observer.observe(node);
		return () => observer.disconnect();
	}, [isVisible, scrollElement]);

	// 补丁只在文件展开且接近视口时请求；文件折叠后保留已经取到的结果。
	// 请求序号防止换文件或重试后旧结果覆盖新结果；清理函数只负责标记组件已经卸载。
	useEffect(() => {
		if (!isVisible || isCollapsed || file.binary || state.kind !== "idle") {
			return;
		}
		const request = requestRef.current + 1;
		requestRef.current = request;
		setState({ kind: "loading" });
		void loadRef.current(file).then(
			(diff) => {
				if (mountedRef.current && requestRef.current === request) {
					setState({ kind: "ready", diff });
				}
			},
			(error: unknown) => {
				if (mountedRef.current && requestRef.current === request) {
					setState({
						kind: "failed",
						error: error instanceof Error ? error.message : String(error),
					});
				}
			},
		);
	}, [file, isCollapsed, isVisible, state.kind]);

	/*
	 * 聚焦文件时把它的文件头钉到滚动容器顶部；如果原先折叠，外层已先展开它。
	 *
	 * 上方的文件补丁是异步懒加载的，往往要等几十毫秒才回结果并引起 `layoutVersion` 递增；
	 * 因此在聚焦后的短时间窗口内随 `layoutVersion` 持续重对齐，一旦用户自己滚动/点击即刻退出，
	 * 且只改外层 `.docScroll` 的 `scrollTop` 避免顺带滚偏外围容器。
	 */
	const alignActiveRef = useRef(false);
	const lastFocusKeyRef = useRef<string | undefined>(undefined);
	useEffect(() => {
		void focusRequestId;
		if (!isFocused) {
			alignActiveRef.current = false;
			return;
		}
		const timer = window.setTimeout(() => {
			alignActiveRef.current = false;
		}, 1500);
		if (scrollElement === null) {
			return () => window.clearTimeout(timer);
		}
		const release = (): void => {
			alignActiveRef.current = false;
		};
		scrollElement.addEventListener("wheel", release, { passive: true });
		scrollElement.addEventListener("pointerdown", release, { passive: true });
		scrollElement.addEventListener("touchstart", release, { passive: true });
		scrollElement.addEventListener("keydown", release);
		return () => {
			window.clearTimeout(timer);
			scrollElement.removeEventListener("wheel", release);
			scrollElement.removeEventListener("pointerdown", release);
			scrollElement.removeEventListener("touchstart", release);
			scrollElement.removeEventListener("keydown", release);
		};
	}, [focusRequestId, isFocused, scrollElement]);

	useLayoutEffect(() => {
		const focusKey = isFocused ? `${file.path}:${focusRequestId ?? 0}` : undefined;
		if (focusKey !== lastFocusKeyRef.current) {
			lastFocusKeyRef.current = focusKey;
			alignActiveRef.current = isFocused;
		}
		void isCollapsed;
		void layoutVersion;
		if (!isFocused || !alignActiveRef.current) {
			return;
		}
		const node = sectionRef.current;
		if (node === null || scrollElement === null || scrollElement.getClientRects().length === 0) {
			return;
		}
		const delta = node.getBoundingClientRect().top - scrollElement.getBoundingClientRect().top;
		if (Math.abs(delta) > 0.5) {
			scrollElement.scrollTop += delta;
		}
	}, [file.path, focusRequestId, isCollapsed, isFocused, layoutVersion, scrollElement]);

	const toggle = useCallback(() => onToggle(file.path), [file.path, onToggle]);

	return (
		<section ref={sectionRef} className={styles.section} data-focused={isFocused} data-path={file.path}>
			<div className={styles.fileHeader}>
				<Disclosure
					open={!isCollapsed}
					indicator={false}
					className={styles.fileHeaderButton}
					onClick={toggle}
				>
					<ChevronRight className={styles.chevron} size={ICON_SIZE.md} data-open={!isCollapsed} />
					<FileSymbolIcon name={file.path} className={styles.fileIcon} />
					<span className={styles.fileName}>{fileName(file.path)}</span>
					<span className={styles.fileDir}>{directoryName(file.path)}</span>
					{file.binary ? (
						<span className={styles.binary}>{t("panel.binary")}</span>
					) : (
						<span className={styles.stats}>
							<b className={styles.add}>+{file.added}</b>
							<b className={styles.del}>−{file.removed}</b>
						</span>
					)}
					<span className={styles.change} data-status={file.status} role="img" aria-label={statusLabel}>
						<ChangeMark status={file.status} />
					</span>
				</Disclosure>
			</div>
			{isCollapsed ? null : <div className={styles.fileBody}>{renderDiff()}</div>}
		</section>
	);

	function renderDiff(): ReactNode {
		if (file.binary) {
			return <StateNote>{t("panel.binaryDiff")}</StateNote>;
		}
		if (state.kind === "loading" || state.kind === "idle") {
			return <div className={styles.loading} role="status" aria-label={t("panel.loadingDiff")} />;
		}
		if (state.kind === "failed") {
			return (
				<StateNote
					tone="error"
					action={
						<Button variant="secondary" size="xs" onClick={() => setState({ kind: "idle" })}>
							{t("common.retry")}
						</Button>
					}
				>
					{state.error}
				</StateNote>
			);
		}
		// 补丁正文与提交详情、单文件补丁视图共用 `GitPatch`，行号与配色只有一份实现。
		// 八个文件共用外层这一条滚动轴：补丁把顶部偏移报成 `scrollMargin`，只挂视口附近的行。
		return (
			<GitPatch
				diff={state.diff}
				path={file.path}
				scrollElement={scrollElement}
				layoutVersion={layoutVersion}
				onLayoutChange={onLayoutChange}
				onCopy={onCopy}
				onQuoteFile={onQuoteFile}
				onAddFileComment={onAddFileComment}
			/>
		);
	}
}

/** 主区域的变更文档。 */
export function ChangesDocument({
	status,
	error,
	title,
	emptyMessage,
	focusPath,
	focusRequestId,
	loadDiff,
	onRefresh,
	toolbarLeading,
	toolbarTrailing,
	gitControls,
	onCopy,
	onQuoteFile,
	onAddFileComment,
}: ChangesDocumentProps): ReactNode {
	const { t } = useI18n();
	const [collapsedPaths, setCollapsedPaths] = useState<ReadonlySet<string>>(new Set());
	const [revision, setRevision] = useState(0);
	/** 外层统一滚动容器：所有补丁的虚拟化都挂在它上面 */
	const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null);
	/**
	 * 布局修订号。
	 *
	 * 任何一个文件展开/折叠、补丁懒加载完成、切换折行之后，下面那些补丁的顶部偏移都变了，
	 * 由这里递增一次让它们重量 `scrollMargin`。滚动期间不递增，量偏移不做在滚动路径上。
	 */
	const [layoutVersion, setLayoutVersion] = useState(0);
	const bumpLayout = useCallback(() => setLayoutVersion((current) => current + 1), []);
	const listRef = useRef<HTMLDivElement | null>(null);
	const signature = useMemo(() => statusSignature(status), [status]);

	// 滚动容器尺寸、内容区总高变化或标签从 display: none 恢复时刷新全列表顶部偏移
	useEffect(() => {
		const list = listRef.current;
		if (scrollElement === null || list === null || typeof ResizeObserver === "undefined") {
			return;
		}
		const observer = new ResizeObserver(() => {
			if (scrollElement.getClientRects().length > 0) {
				bumpLayout();
			}
		});
		observer.observe(scrollElement);
		observer.observe(list);
		return () => observer.disconnect();
	}, [bumpLayout, scrollElement]);
	const lastSignature = useRef(signature);
	const files = status?.files ?? [];
	const totalAdded = files.reduce((sum, file) => sum + file.added, 0);
	const totalRemoved = files.reduce((sum, file) => sum + file.removed, 0);
	const allCollapsed = files.length > 0 && files.every((file) => collapsedPaths.has(file.path));

	// 定位文件时先展开它；如果它已经展开，只靠文件段自己的滚动。
	useEffect(() => {
		void focusRequestId;
		if (focusPath === undefined) {
			return;
		}
		setCollapsedPaths((current) => {
			if (!current.has(focusPath)) {
				return current;
			}
			const next = new Set(current);
			next.delete(focusPath);
			return next;
		});
	}, [focusPath, focusRequestId]);

	// 工作树状态的内容变了之后所有补丁都要重新取；状态对象刷新但内容相同时保持已取结果。
	useEffect(() => {
		if (lastSignature.current === signature) {
			return;
		}
		lastSignature.current = signature;
		setRevision((current) => current + 1);
	}, [signature]);

	const refresh = useCallback(() => {
		onRefresh();
	}, [onRefresh]);

	const toggleFile = useCallback(
		(path: string) => {
			bumpLayout();
			setCollapsedPaths((current) => {
				const next = new Set(current);
				if (next.has(path)) {
					next.delete(path);
				} else {
					next.add(path);
				}
				return next;
			});
		},
		[bumpLayout],
	);

	const toggleAll = useCallback(() => {
		bumpLayout();
		setCollapsedPaths(allCollapsed ? new Set() : new Set(files.map((file) => file.path)));
	}, [allCollapsed, files, bumpLayout]);

	/*
	 * 工具栏左侧那行字：调用方给的标题、状态里的分支。两者都没有（比如提交详情的改动，那条
	 * 提交没有分支名）就留一条空位撑住右侧那组动作，只有还没拿到状态时才补一个省略号占位。
	 */
	const label = title ?? status?.branch ?? (status === undefined ? "…" : undefined);
	const effectiveScope =
		gitControls === undefined ? undefined : resolveEffectiveScope(gitControls.scope, status);
	const toolbarState = useMemo(
		() =>
			gitControls === undefined
				? undefined
				: resolveGitToolbarState(status, {
						canWrite: gitControls.canWrite,
						busyAction: gitControls.busyAction,
					}),
		[gitControls, status],
	);

	const totalNode =
		status === undefined ? null : (
			<span className={styles.total}>
				<b className={styles.add}>+{totalAdded}</b>
				<b className={styles.del}>−{totalRemoved}</b>
			</span>
		);

	const header = (
		<div className={styles.docToolbar}>
			{toolbarLeading}
			{gitControls !== undefined ? (
				<>
					{effectiveScope !== undefined && status?.isRepo === true ? (
						<ChangesScopeMenu
							scope={effectiveScope}
							originBase={status.originBase}
							onSelect={gitControls.onScopeChange}
						/>
					) : null}
					{totalNode}
					<span className={styles.toolbarSpacer} />
				</>
			) : (
				<>
					{label === undefined ? (
						<span className={styles.toolbarSpacer} />
					) : (
						<span className={styles.branch}>
							{label}
							{status?.upstream === undefined ? null : (
								<span className={styles.upstream}>
									↑{status.upstream.ahead} ↓{status.upstream.behind}
								</span>
							)}
						</span>
					)}
					{totalNode}
				</>
			)}
			{files.length === 0 ? null : (
				<IconButton
					size="xs"
					className={styles.iconButton}
					aria-label={allCollapsed ? t("panel.expandAllFiles") : t("panel.collapseAllFiles")}
					onClick={toggleAll}
				>
					{allCollapsed ? <ChevronsUpDown size={ICON_SIZE.md} /> : <ChevronsDownUp size={ICON_SIZE.md} />}
				</IconButton>
			)}
			{gitControls !== undefined && toolbarState?.isRepo === true ? (
				<ChangesGitSplitButton
					toolbar={toolbarState}
					busyAction={gitControls.busyAction}
					onPush={gitControls.onPush}
					onAmend={gitControls.onAmend}
					onOpenCommit={gitControls.onOpenCommit}
				/>
			) : null}
			{toolbarTrailing}
		</div>
	);

	if (error !== undefined) {
		return (
			<div className={styles.document}>
				{header}
				<StateNote
					tone="error"
					action={
						<Button variant="secondary" size="xs" onClick={refresh}>
							{t("common.retry")}
						</Button>
					}
				>
					{error}
				</StateNote>
			</div>
		);
	}
	if (status === undefined) {
		return (
			<div className={styles.document}>
				<LoadingBar active={error === undefined} />
				{header}
			</div>
		);
	}
	if (!status.isRepo) {
		return (
			<div className={styles.document}>
				{header}
				<StateNote>{t("panel.notRepo")}</StateNote>
			</div>
		);
	}
	if (files.length === 0) {
		return (
			<div className={styles.document}>
				{header}
				<StateNote>{emptyMessage ?? t("panel.clean")}</StateNote>
			</div>
		);
	}

	return (
		<div className={styles.document}>
			{header}
			<ScrollArea className={styles.docScroll} ref={setScrollElement}>
				<div ref={listRef}>
					{files.map((file) => (
						<ChangesFileSection
							key={`${file.path}:${revision}`}
							file={file}
							isCollapsed={collapsedPaths.has(file.path)}
							isFocused={focusPath === file.path}
							focusRequestId={focusRequestId}
							loadDiff={loadDiff}
							onToggle={toggleFile}
							scrollElement={scrollElement}
							layoutVersion={layoutVersion}
							onLayoutChange={bumpLayout}
							onCopy={onCopy}
							onQuoteFile={onQuoteFile}
							onAddFileComment={onAddFileComment}
						/>
					))}
				</div>
			</ScrollArea>
		</div>
	);
}
