/**
 * 单会话工具清单与重载浮层，嵌在输入区状态栏内。
 *
 * 展示会话已注册的内置/扩展/MCP 工具与激活状态，支持逐项勾选启停（通过 `session/configChanged`
 * 下发）、展示扩展加载诊断，并在空闲时触发会话配置/扩展热重载。
 */
import type { ToolInfo } from "@facet/protocol";
import { Check, RefreshCw } from "lucide-react";
import { type ReactNode, useState } from "react";
import { IconButton } from "../common/IconButton.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { useHoverTip } from "../tip.tsx";

export interface ComposerToolsPopoverProps {
	/** 会话内已注册工具清单 */
	readonly tools: readonly ToolInfo[];
	/** 扩展或 MCP 加载/重载期的诊断信息 */
	readonly extensionIssues?: readonly string[];
	/** 是否允许切换启用工具 */
	readonly canToggleTools: boolean;
	/** 更新激活的工具名清单 */
	readonly onActiveToolsChange?: ((names: string[]) => void) | undefined;
	/** 是否允许重载扩展与 MCP 配置 */
	readonly canReloadSession: boolean;
	/** 触发会话重载 */
	readonly onReloadSession?: (() => Promise<void>) | undefined;
}

export function ComposerToolsPopover({
	tools,
	extensionIssues = [],
	canToggleTools,
	onActiveToolsChange,
	canReloadSession,
	onReloadSession,
}: ComposerToolsPopoverProps): ReactNode {
	const { t } = useI18n();
	const tip = useHoverTip();
	const [isReloading, setIsReloading] = useState(false);

	const activeCount = tools.filter((tool) => tool.active).length;

	const handleToggleTool = (name: string): void => {
		if (!canToggleTools || onActiveToolsChange === undefined) {
			return;
		}
		const nextActive = new Set(tools.filter((tool) => tool.active).map((tool) => tool.name));
		if (nextActive.has(name)) {
			nextActive.delete(name);
		} else {
			nextActive.add(name);
		}
		// 保持原有注册顺序，避免界面列表或服务端工具顺序抖动
		const ordered = tools.filter((tool) => nextActive.has(tool.name)).map((tool) => tool.name);
		onActiveToolsChange(ordered);
	};

	const handleReload = (): void => {
		if (onReloadSession === undefined || !canReloadSession || isReloading) {
			return;
		}
		setIsReloading(true);
		void onReloadSession().finally(() => {
			setIsReloading(false);
		});
	};

	return (
		// biome-ignore lint/a11y/useSemanticElements: 浮层展示会话工具清单与重载操作，不用 fieldset 语义
		<div className="chip-pop is-tools" role="group" aria-label={t("composer.tools")}>
			<div className="ctx-pop-head">
				<span className="ctx-pop-title">{t("composer.tools")}</span>
				<span className="tools-pop-actions">
					{tools.length > 0 ? (
						<span className="ctx-pop-badge">
							{activeCount}/{tools.length}
						</span>
					) : null}
					{onReloadSession === undefined ? null : (
						<IconButton
							variant="ghost"
							size="xs"
							aria-label={t("composer.reloadSession")}
							disabled={!canReloadSession || isReloading}
							onClick={handleReload}
							{...tip.handlers(t("composer.reloadSession"))}
						>
							<RefreshCw size={ICON_SIZE.sm} />
						</IconButton>
					)}
				</span>
			</div>

			{extensionIssues.length > 0 ? (
				<div className="tools-pop-issues" role="status">
					{extensionIssues.map((issue) => (
						<div key={issue} className="tools-pop-issue">
							{issue}
						</div>
					))}
				</div>
			) : null}

			{tools.length === 0 ? (
				<p className="chip-pop-empty">{t("composer.noTools")}</p>
			) : (
				<div className="tools-pop-list">
					{tools.map((tool) => (
						<button
							key={tool.name}
							type="button"
							className={tool.active ? "chip-pop-item is-on is-tool-row" : "chip-pop-item is-tool-row"}
							disabled={!canToggleTools || onActiveToolsChange === undefined}
							onClick={() => handleToggleTool(tool.name)}
							title={tool.description || tool.name}
						>
							<span className="tool-row-main">
								<span className="tool-row-name">{tool.name}</span>
								{tool.description.length > 0 ? (
									<span className="tool-row-desc">{tool.description}</span>
								) : null}
							</span>
							<span className="tool-row-check">{tool.active ? <Check size={ICON_SIZE.sm} /> : null}</span>
						</button>
					))}
				</div>
			)}
			{tip.render()}
		</div>
	);
}
