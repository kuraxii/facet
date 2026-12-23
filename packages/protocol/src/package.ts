/**
 * 扩展与技能包（pi package）管理的跨边界类型契约。
 *
 * 对应 pi SDK `DefaultPackageManager` 管理的全局包清单、资源计数与解析/安装诊断。
 */

/** 已配置的单个扩展/技能包摘要。 */
export interface PackageInfo {
	/** 包来源标识（如 `npm:foo`、`git:https://...` 或本地路径） */
	source: string;
	/** 配置作用域 */
	scope: "user" | "project";
	/** 是否已在本地解析到安装目录 */
	installed: boolean;
	/** 本地安装目录路径；尚未安装或解析失败时缺省 */
	installedPath?: string;
	/** 是否在配置中带过滤规则（只启用部分资源） */
	filtered: boolean;
	/** 该包当前启用的扩展数量 */
	extensionCount: number;
	/** 该包当前启用的技能数量 */
	skillCount: number;
	/** 该包当前启用的提示词模板数量 */
	promptCount: number;
	/** 该包当前启用的主题数量 */
	themeCount: number;
	/** 解析或安装失败时的诊断事实；正常时缺省 */
	issue?: string;
}

/** 查询或变更扩展/技能包后的最新快照。 */
export interface PackageListResult {
	/** 当前已配置的全部包列表 */
	packages: PackageInfo[];
	/** 全局解析或安装诊断消息 */
	issues: string[];
}
