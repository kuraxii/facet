/**
 * 主机侧持久化项目管理的数据契约。
 *
 * 一个项目对应主机文件系统上经 `realpath` 规范化后的目录，落在 `{agentDir}/session.db`
 * 的 `project` 表中；即使该目录下所有会话都被归档或删除，项目本身仍保留。`name` 为空时，
 * 界面回退显示路径末段名称。
 */

/** 一条已登记的项目记录。 */
export interface ProjectRecord {
	/** 目录绝对路径（主键，经服务端 `realpath` 规范化） */
	path: string;
	/** 自定义展示名；未命名时为 `undefined` */
	name: string | undefined;
	/** 首次登记时刻，Unix 毫秒 */
	createdAt: number;
	/** 最近使用时刻（登记、改名或新建会话），Unix 毫秒，倒序决定列表排序 */
	lastUsedAt: number;
}

/** 一条关联到项目的 Git worktree 记录。 */
export interface WorktreeRecord {
	/** 唯一标识（UUID），避免同路径删除后重建时与历史记录撞车 */
	id: string;
	/** 归属的主项目目录绝对路径（对应 `ProjectRecord.path`） */
	projectPath: string;
	/** 经服务端 `realpath` 规范化后的 worktree 目录绝对路径 */
	path: string;
	/** 分支名（游离 HEAD 时为 `(detached)`） */
	branch: string;
	/** 由 facet 顺手新建出来的分支名；游离 HEAD 或复用已有分支时为 `undefined` */
	createdBranch?: string;
	/** 切出时的基线 ref（如 `main` / `origin/main` / `HEAD`） */
	baseRef: string;
	/** 切出时的基线 commit SHA */
	baseCommit: string;
	/** 是否由 facet 托管在 `worktreeDir` 下；外部手动建立的为 `false` */
	managed: boolean;
	/** 创建时刻，Unix 毫秒 */
	createdAt: number;
	/** 最近使用时刻（创建或新建会话），Unix 毫秒 */
	lastUsedAt: number;
}
