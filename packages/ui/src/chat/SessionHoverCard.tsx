/**
 * 侧栏会话行悬停详情卡片。
 *
 * 采用与 `CommitTip` 一致的两段式结构：
 * - 上段主体：完整折行标题与项目名（无项目时弱化显示占位）。
 * - 底栏元信息带：左侧来源（代理 / 主机），右侧格式化更新时间。
 */
import { Folder, Monitor, Server } from "@facet/ui-primitives/icons";
import type { ReactNode } from "react";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { BackendIcon } from "./AgentsIcon.tsx";
import type { SidebarTaskCard } from "./inbox-model.ts";
import { formatSessionUpdatedAt } from "./session-hover-format.ts";

export interface SessionHoverCardProps {
	/** 会话卡片数据 */
	card: SidebarTaskCard;
	/** 代理后端声明的图标（来自插件注册） */
	agentIcon?: string;
}

export function SessionHoverCard({ card, agentIcon }: SessionHoverCardProps): ReactNode {
	const { t, language } = useI18n();
	const hasProject = card.projectName.length > 0;
	const projectText = hasProject ? card.projectName : t("inbox.noProject");
	const updatedText = formatSessionUpdatedAt(card.updatedAt, language);

	return (
		<div className="inbox-hover-card">
			<div className="inbox-hover-main">
				<div className="inbox-hover-title">{card.title}</div>
				<div className={hasProject ? "inbox-hover-project" : "inbox-hover-project is-empty"}>
					<span className="inbox-hover-icon" aria-hidden="true">
						<Folder size={ICON_SIZE.sm} />
					</span>
					<span className="ell">{projectText}</span>
				</div>
			</div>
			<div className="inbox-hover-foot">
				<div className="inbox-hover-source">
					<span className="inbox-hover-chip">
						<span className="inbox-hover-icon" aria-hidden="true">
							<BackendIcon agentId={card.agentId} icon={agentIcon} size={ICON_SIZE.sm} />
						</span>
						<span className="ell">{card.agentId}</span>
					</span>
					<span className="inbox-hover-sep" aria-hidden="true">
						/
					</span>
					<span className="inbox-hover-chip">
						<span className="inbox-hover-icon" aria-hidden="true">
							{card.isLocal ? <Monitor size={ICON_SIZE.sm} /> : <Server size={ICON_SIZE.sm} />}
						</span>
						<span className="ell">{card.hostLabel}</span>
					</span>
				</div>
				{updatedText.length > 0 ? <span className="inbox-hover-time">{updatedText}</span> : null}
			</div>
		</div>
	);
}
