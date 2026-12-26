/**
 * 宿主插件页面的数据源契约。
 *
 * 由桌面端或 Web 端实现并注入给 `PluginsPage` 与 `PluginPageView`，UI 层不直接碰网络传输。
 */
import type {
	ModelInfo,
	PluginDetail,
	PluginPageDocument,
	PluginSummary,
	ProjectRecord,
} from "@facet/protocol";

/** 插件中心与沙箱插件容器依赖的宿主数据与能力适配器。 */
export interface PluginsDataSource {
	/** 读取已安装插件列表 */
	loadPlugins: () => Promise<PluginSummary[]>;
	/** 读取插件详情（含 README 与权限声明） */
	loadDetail: (pluginId: string) => Promise<PluginDetail>;
	/** 从本地路径或 Git 地址安装插件 */
	installPlugin: (source: string) => Promise<{ plugin: PluginSummary; plugins: PluginSummary[] }>;
	/** 检测全部 Git 托管插件是否存在远端新提交 */
	checkUpdates?: () => Promise<PluginSummary[]>;
	/** 更新指定或全部可更新插件，或热重载本地直挂插件 */
	updatePlugin?: (
		pluginId?: string,
	) => Promise<{ plugin?: PluginSummary; plugins: PluginSummary[]; updatedIds: string[] }>;
	/** 卸载插件并返回最新列表 */
	removePlugin: (pluginId: string) => Promise<PluginSummary[]>;
	/** 启用或停用插件 */
	setEnabled: (
		pluginId: string,
		enabled: boolean,
	) => Promise<{ plugin: PluginSummary; plugins: PluginSummary[] }>;
	/** 固定或取消固定插件入口到侧栏 */
	setPinned: (
		pluginId: string,
		pinned: boolean,
	) => Promise<{ plugin: PluginSummary; plugins: PluginSummary[] }>;
	/** 加载安全内联后的插件页面 HTML */
	loadPageHtml: (pluginId: string, pageId: string) => Promise<PluginPageDocument>;
	/** 调用已启用插件注册的 RPC */
	invokeRpc: (pluginId: string, method: string, params?: unknown) => Promise<unknown>;
	/** 订阅插件列表或角标变化（`plugins/changed`），返回退订函数 */
	subscribe: (listener: () => void) => () => void;
	/** 宿主能力：弹出原生目录选择器 */
	pickFolder?: () => Promise<string | undefined>;
	/** 宿主能力：读取项目列表（供桥接） */
	loadProjects?: () => Promise<readonly ProjectRecord[]>;
	/** 宿主能力：读取可用模型列表（供桥接） */
	loadModels?: () => Promise<readonly ModelInfo[]>;
	/** 宿主能力：展示轻提示（供桥接） */
	showToast?: (message: string, tone?: "info" | "ok" | "warn" | "err") => void;
}
