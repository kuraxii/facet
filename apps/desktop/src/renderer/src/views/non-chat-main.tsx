/**
 * 非对话主栏视图分发组件。
 *
 * 承接自动化页、插件中心与沙箱插件页面三类整页视图，避免继续往 `workbench.tsx` 里堆分支。
 */
import type { PluginSummary } from "@facet/protocol";
import {
	type ActivePluginPageRef,
	type AutomationsDataSource,
	AutomationsPage,
	PluginPageView,
	type PluginsDataSource,
	PluginsPage,
} from "@facet/ui";
import type { ReactNode } from "react";

/** 非对话主栏视图参数。 */
export interface NonChatMainViewProps {
	/** 当前非对话页类型 */
	page: "automations" | "plugins" | "plugin";
	/** 当前插件页面标识（`page === "plugin"` 时使用） */
	activePluginPage?: ActivePluginPageRef;
	/** 本机自动化数据源 */
	automationsData: AutomationsDataSource;
	/** 本机插件数据源 */
	pluginsData: PluginsDataSource;
	/** 已缓存的插件摘要清单（未就绪时为 `undefined`，避免切页首帧白屏） */
	initialPlugins?: readonly PluginSummary[];
	/** 当前连接是否具备管理权限 */
	canManage: boolean;
	/** 打开某个插件页面 */
	onOpenPluginPage: (pluginId: string, pageId: string) => void;
	/** 打开指定会话并切回主栏对话 */
	onOpenSession: (file: string) => void;
}

/** 渲染自动化、插件中心或沙箱插件页面。 */
export function NonChatMainView({
	page,
	activePluginPage,
	automationsData,
	pluginsData,
	initialPlugins,
	canManage,
	onOpenPluginPage,
	onOpenSession,
}: NonChatMainViewProps): ReactNode {
	if (page === "automations") {
		return <AutomationsPage data={automationsData} canEdit={canManage} onOpenSession={onOpenSession} />;
	}
	if (page === "plugins") {
		return (
			<PluginsPage
				data={pluginsData}
				initialPlugins={initialPlugins}
				canManage={canManage}
				onOpenPluginPage={onOpenPluginPage}
			/>
		);
	}
	if (activePluginPage !== undefined) {
		return (
			<PluginPageView
				pluginId={activePluginPage.pluginId}
				pageId={activePluginPage.pageId}
				data={pluginsData}
				onOpenSession={onOpenSession}
			/>
		);
	}
	return null;
}
