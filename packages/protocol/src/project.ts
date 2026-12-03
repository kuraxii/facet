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
