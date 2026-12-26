/**
 * 宿主插件的跨边界类型契约与标识校验纯函数。
 *
 * 宿主插件（如 IM 机器人桥接、独立管理台）常驻在主机进程中并可向侧栏与中栏贡献页面；
 * 这里只放纯 JSON 结构与零依赖校验，供服务端、客户端与界面共用。
 */

/** 插件标识与页面标识的合法格式：小写字母或数字开头，长度 1..64。 */
const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** 侧栏或插件卡片上的轻量状态提示（只表达视觉信号，不承载状态文字）。 */
export interface PluginBadge {
	/** 状态色语义 */
	tone?: "accent" | "ok" | "warn" | "err";
	/** 待办或未读数量，仅在大于 0 时渲染 */
	count?: number;
}

/** 插件页面的渲染模式：`webview` 为沙箱 iframe 逃生舱，`declarative` 由宿主原生组件渲染。 */
export type PluginPageMode = "webview" | "declarative";

/** 插件向主栏与侧栏声明的单个页面入口。 */
export interface PluginPageContribution {
	/** 页面标识（同一插件内唯一） */
	id: string;
	/** 页面展示标题 */
	title: string;
	/** 线性图标名（未匹配时回退默认插件图标） */
	icon?: string;
	/** 渲染模式，缺省按 `webview` 处理 */
	mode?: PluginPageMode;
	/** 声明式模式下获取视图文档的插件 RPC 方法名，缺省 `ui.render` */
	viewRpc?: string;
	/** 相对插件根目录的 HTML 入口路径（声明式页面归一化为空串） */
	entry: string;
	/** 首次安装时是否默认固定到侧栏 */
	sidebarDefault?: boolean;
}

/** 插件当前运行状态。 */
export type PluginStatus = "enabled" | "disabled" | "error";

/** 已安装插件的摘要信息，用于侧栏贡献与插件列表。 */
export interface PluginSummary {
	/** 插件唯一标识 */
	id: string;
	/** 插件展示名称 */
	name: string;
	/** 插件版本号 */
	version: string;
	/** 插件简介 */
	description: string;
	/** 安装来源描述（如 `local:/path`、`git:https://...`、`dir:id`） */
	source: string;
	/** 插件图标名 */
	icon?: string;
	/** 运行状态 */
	status: PluginStatus;
	/** 用户意图：是否启用 */
	enabled: boolean;
	/** 用户意图：是否固定到侧栏 */
	pinned: boolean;
	/** 声明的 UI 页面清单 */
	pages: PluginPageContribution[];
	/** 插件实时上报的角标或状态点 */
	badge?: PluginBadge;
	/** 加载、激活或清单校验失败时的事实说明 */
	error?: string;
	/** Git 托管插件当前已安装提交的短 SHA */
	installedCommit?: string;
	/** 最近一次检测到的远端 HEAD 短 SHA */
	latestCommit?: string;
	/** 最近一次检测到的远端 Release 版本号或标签 */
	latestVersion?: string;
	/** 远端存在新提交时为 `true` */
	updateAvailable?: boolean;
	/** 登记安装时间戳（epoch ms） */
	installedAt: number;
}

/** 插件详情，含 README 原文与声明权限。 */
export interface PluginDetail {
	/** 插件摘要 */
	plugin: PluginSummary;
	/** 插件根目录 README 原文（截断保护后）；不存在时缺省 */
	readme?: string;
	/** 主机磁盘上的插件目录绝对路径 */
	installPath: string;
	/** 插件声明的权限标识列表 */
	permissions: string[];
}

/** 服务端安全内联后的插件页面文档，供沙箱 iframe 的 `srcDoc` 渲染。 */
export interface PluginPageDocument {
	/** 所属插件标识 */
	pluginId: string;
	/** 页面标识 */
	pageId: string;
	/** 页面标题 */
	title: string;
	/** 内联相对 JS/CSS 后的完整 HTML */
	html: string;
}

/** 调用插件后端 RPC 的统一返回值包络。 */
export interface PluginRpcResult {
	/** 插件处理器返回的任意可序列化 JSON 数据 */
	data: unknown;
}

/** 校验插件标识是否合法。 */
export function isValidPluginId(id: string): boolean {
	return PLUGIN_ID_PATTERN.test(id);
}

/** 校验插件页面标识是否合法。 */
export function isValidPluginPageId(id: string): boolean {
	return PLUGIN_ID_PATTERN.test(id);
}
