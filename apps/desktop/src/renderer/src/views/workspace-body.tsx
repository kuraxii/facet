/**
 * 工作区正文：四类工具的轻量路由。
 *
 * 这里只做两件事——判断哪个标签在显示、把共享上下文（文档数据、终端域、会话目录）透传给
 * 对应的标签组件。视图状态（文件树的开关与宽度、变更的钻取、图谱的分页与钻取、终端的焦点）
 * 都在各自的标签里，这个文件不再持有任何 `useState`。
 *
 * 五块内容都留在 DOM 里，只切换显隐：终端藏起来是不让它丢 PTY 会话与回滚，浏览器藏起来是
 * 不丢页面与登录态，其余三块是为了保住展开状态与滚动位置。关掉一个标签才是真的卸载——
 * 终端的 PTY 也就在那一下结束（外壳在关终端标签时同时关掉终端），旁路问答的内存会话同样在那
 * 一下释放。
 */
import type { FileCommentRef, FileRef } from "@facet/protocol";
import {
	type QuoteSelectionInput,
	WorkspaceLauncher,
	type WorkspaceTabId,
	type WorkspaceTabItem,
} from "@facet/ui";
import type { ReactNode } from "react";
import type { GlobalTerminals } from "../hooks/useGlobalTerminals.ts";
import type { WorkspaceDocs } from "../hooks/useWorkspaceDocs.ts";
import type { ScopedStorage } from "../local-storage.ts";
import { BrowserTab } from "./workspace/browser-tab.tsx";
import { ChangesTab } from "./workspace/changes-tab.tsx";
import { FilesTab } from "./workspace/files-tab.tsx";
import { GitGraphTab } from "./workspace/git-graph-tab.tsx";
import { TerminalTab } from "./workspace/terminal-tab.tsx";

/** 工作区正文的参数。 */
export interface WorkspaceBodyProps {
	/** 已打开的工具标签 */
	openTabs: readonly WorkspaceTabId[];
	/** 当前激活项；为 `null` 时正文是启动清单 */
	activeTab: WorkspaceTabId | null;
	/** 全部工具：启动清单用它列出可打开的那几项 */
	items: readonly WorkspaceTabItem[];
	/** 打开一个工具（点启动清单里的一行） */
	onOpenTab: (id: WorkspaceTabId) => void;
	/** 文档与改动 */
	docs: WorkspaceDocs;
	/** 全局多主机终端域 */
	terminals: GlobalTerminals;
	/** 在指定主机新建终端（带入当前会话目录上下文） */
	onCreateTerminal: (endpoint: string) => void;
	/** 当前会话所在的目录；没有会话时为空 */
	sessionCwd: string | undefined;
	/** 按主机隔离的持久化存储 */
	storage?: ScopedStorage;
	/** 是否允许在变更页执行 Git 写操作（Commit / Amend / Push） */
	canWriteGit?: boolean;
	/** 旁路问答页内容，由工作台装配并与主会话解耦保活 */
	sideQuestion?: ReactNode;
	/** 复制选中文本回调 */
	copyText?: ((text: string) => void) | undefined;
	/** 把终端选区转为结构化引文 */
	onQuoteSelection?: ((quote: QuoteSelectionInput) => void) | undefined;
	/** 从右侧代码或补丁引用选区为结构化文件引用 */
	onQuoteFile?: ((ref: FileRef) => void) | undefined;
	/** 在右侧代码或补丁中添加结构化行内评论 */
	onAddFileComment?: ((ref: FileCommentRef) => void) | undefined;
}

/** 一个标签的外壳：显隐只靠类名，内容一直留在 DOM 里。 */
function TabView({ isActive, children }: { isActive: boolean; children: ReactNode }): ReactNode {
	return <div className={isActive ? "workspace-view" : "workspace-view is-inactive"}>{children}</div>;
}

/** 工作区正文。 */
export function WorkspaceBody(props: WorkspaceBodyProps): ReactNode {
	const {
		openTabs,
		activeTab,
		items,
		onOpenTab,
		docs,
		terminals,
		onCreateTerminal,
		sessionCwd,
		storage,
		canWriteGit,
		sideQuestion,
		copyText,
		onQuoteSelection,
		onQuoteFile,
		onAddFileComment,
	} = props;
	if (activeTab === null) {
		return <WorkspaceLauncher items={items} onPick={onOpenTab} />;
	}
	return (
		<div className="workspace-body">
			{openTabs.includes("files") ? (
				<TabView isActive={activeTab === "files"}>
					<FilesTab
						docs={docs}
						sessionCwd={sessionCwd}
						storage={storage}
						copyText={copyText}
						onQuoteFile={onQuoteFile}
						onAddFileComment={onAddFileComment}
					/>
				</TabView>
			) : null}
			{openTabs.includes("changes") ? (
				<TabView isActive={activeTab === "changes"}>
					<ChangesTab
						docs={docs}
						sessionCwd={sessionCwd}
						canWrite={canWriteGit !== false}
						copyText={copyText}
						onQuoteFile={onQuoteFile}
						onAddFileComment={onAddFileComment}
					/>
				</TabView>
			) : null}
			{openTabs.includes("git-graph") ? (
				<TabView isActive={activeTab === "git-graph"}>
					<GitGraphTab
						docs={docs}
						sessionCwd={sessionCwd}
						isActive={activeTab === "git-graph"}
						copyText={copyText}
						onQuoteFile={onQuoteFile}
						onAddFileComment={onAddFileComment}
					/>
				</TabView>
			) : null}
			{/* 终端只切显隐：卸载会丢掉 PTY 会话与回滚，切回来还要重取一遍历史 */}
			{openTabs.includes("terminal") ? (
				<TabView isActive={activeTab === "terminal"}>
					<TerminalTab
						terminals={terminals}
						onCreateTerminal={onCreateTerminal}
						isActive={activeTab === "terminal"}
						directoryMissingPath={docs.isDirectoryMissing ? sessionCwd : undefined}
						copyText={copyText}
						onQuoteSelection={onQuoteSelection}
					/>
				</TabView>
			) : null}
			{/* 浏览器同样保活：切到别处只是藏起来，页面与登录态都留在 DOM 里 */}
			{openTabs.includes("browser") ? (
				<TabView isActive={activeTab === "browser"}>
					<BrowserTab />
				</TabView>
			) : null}
			{/* 旁路问答同样保活：切走只是藏起来，会话与草稿都在池里保留；关标签才销毁 */}
			{openTabs.includes("side-question") && sideQuestion !== undefined ? (
				<TabView isActive={activeTab === "side-question"}>{sideQuestion}</TabView>
			) : null}
		</div>
	);
}
