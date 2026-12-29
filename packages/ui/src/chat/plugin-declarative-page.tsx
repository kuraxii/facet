/**
 * 声明式原生插件页宿主容器。
 *
 * 状态加载、轮询与动作调度已拆至 `use-plugin-declarative.ts`，本文件负责顶栏、导航与区块渲染。
 */
import { RotateCw } from "@facet/ui-primitives/icons";
import type { ReactNode } from "react";
import { Badge } from "../common/Badge.tsx";
import { ConfirmDialog } from "../common/ConfirmDialog.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { ListRow } from "../common/ListRow.tsx";
import { LoadingBar } from "../common/LoadingBar.tsx";
import { StatusDot } from "../common/StatusDot.tsx";
import { ScrollArea } from "../common/scroll-area.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { PluginDeclarativeBlockView } from "./plugin-declarative-blocks.tsx";
import { PluginDeclarativeModal } from "./plugin-declarative-modal.tsx";
import { PluginViewActionButton } from "./plugin-declarative-rows.tsx";
import { PluginIcon } from "./plugin-icon.tsx";
import type { PluginsDataSource } from "./plugins-data-source.ts";
import { StatusNote } from "./settings-layout.tsx";
import { usePluginDeclarative } from "./use-plugin-declarative.ts";

/** 声明式原生插件页参数。 */
export interface PluginDeclarativePageProps {
	/** 插件标识 */
	pluginId: string;
	/** 页面标识 */
	pageId: string;
	/** 视图渲染 RPC 方法名，缺省 `ui.render` */
	viewRpc?: string;
	/** 宿主插件数据源 */
	data: PluginsDataSource;
	/** 打开指定会话并切回主栏对话 */
	onOpenSession?: (file: string) => void;
}

/** 渲染由宿主原生组件驱动的声明式插件页面。 */
export function PluginDeclarativePage({
	pluginId,
	pageId,
	viewRpc = "ui.render",
	data,
	onOpenSession,
}: PluginDeclarativePageProps): ReactNode {
	const { t } = useI18n();
	const state = usePluginDeclarative({ pluginId, pageId, viewRpc, data, onOpenSession });
	const { doc } = state;

	if (state.loadError !== undefined && doc === undefined) {
		return (
			<div className="plugin-page">
				<div className="plugin-errors">
					<StatusNote message={state.loadError} onRetry={() => void state.loadView()} />
				</div>
			</div>
		);
	}

	if (doc === undefined) {
		return (
			<div className="plugin-page">
				<LoadingBar active={state.loadError === undefined} identity={`${pluginId}::${pageId}::${viewRpc}`} />
			</div>
		);
	}

	const hasNav = (doc.nav?.length ?? 0) > 0;
	const blocksNode = (
		<div className="plugin-decl-content">
			{state.loadError !== undefined ? (
				<StatusNote message={state.loadError} onRetry={() => void state.loadView()} />
			) : null}
			{state.actionError !== undefined ? <StatusNote message={state.actionError} /> : null}
			{doc.notice !== undefined ? <StatusNote message={doc.notice.message} /> : null}
			{doc.blocks.map((block) => (
				<PluginDeclarativeBlockView
					key={block.id}
					block={block}
					models={state.models}
					busy={state.busy}
					pickFolder={data.pickFolder}
					onRpc={state.invokeRpc}
					onAction={state.handleAction}
				/>
			))}
		</div>
	);

	return (
		<div className="plugin-page">
			<header className="plugin-head">
				<div className="plugin-head-lead">
					<h1 className="plugin-title ell">{doc.title}</h1>
					{doc.subtitle ? <Badge>{doc.subtitle}</Badge> : null}
				</div>
				<div className="plugin-head-actions">
					{doc.headerActions?.map((action) => (
						<PluginViewActionButton
							key={action.id}
							action={action}
							busy={state.busy}
							onAction={state.handleAction}
						/>
					))}
					<IconButton
						variant="ghost"
						size="sm"
						aria-label={t("plugins.reload")}
						disabled={state.busy}
						onClick={() => void state.loadView()}
					>
						<RotateCw size={ICON_SIZE.sm} />
					</IconButton>
				</div>
			</header>

			{hasNav ? (
				<div className="plugin-decl-shell">
					<aside className="plugin-decl-nav">
						<ScrollArea className="plugin-decl-nav-scroll">
							<div className="plugin-decl-nav-inner">
								{doc.nav?.map((item) => (
									<ListRow
										key={item.id}
										size="md"
										interactive
										selected={item.id === state.activeNavId}
										className="set-nav-item plugin-decl-nav-item"
										onClick={() => state.selectNav(item.id)}
									>
										{item.icon === undefined ? null : (
											<PluginIcon name={item.icon} size={ICON_SIZE.md} className="set-nav-icon" />
										)}
										<span className="set-nav-label ell">{item.label}</span>
										{item.statusTone === undefined ? null : <StatusDot tone={item.statusTone} />}
										{item.count !== undefined ? <Badge>{String(item.count)}</Badge> : null}
									</ListRow>
								))}
							</div>
						</ScrollArea>
					</aside>
					<ScrollArea className="plugin-body">
						<div className="plugin-decl-main">{blocksNode}</div>
					</ScrollArea>
				</div>
			) : (
				<ScrollArea className="plugin-body">
					<div className="plugin-decl-main">{blocksNode}</div>
				</ScrollArea>
			)}

			<PluginDeclarativeModal
				spec={state.modalSpec}
				models={state.models}
				busy={state.busy}
				error={state.modalError}
				pickFolder={data.pickFolder}
				onClose={state.closeModal}
				onSubmit={async (values) => {
					if (state.modalSpec === undefined) return;
					const ok = await state.invokeRpc(state.modalSpec.rpc, values, true);
					if (ok) state.closeModal();
				}}
			/>

			<ConfirmDialog
				open={state.pendingConfirm !== undefined}
				title={state.pendingConfirm?.title ?? ""}
				description={state.pendingConfirm?.description ?? ""}
				confirmLabel={state.pendingConfirm?.confirmLabel ?? t("plugins.confirm")}
				tone={state.pendingConfirm?.tone ?? "caution"}
				busy={state.busy}
				onCancel={() => state.setPendingConfirm(undefined)}
				onConfirm={() => {
					const target = state.pendingConfirm?.action.rpc;
					state.setPendingConfirm(undefined);
					if (target !== undefined) void state.invokeRpc(target);
				}}
			/>
		</div>
	);
}
