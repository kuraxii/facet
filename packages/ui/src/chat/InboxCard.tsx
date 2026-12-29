/**
 * Task Inbox 里的紧凑会话行。
 *
 * 默认（仅本机）为单行：置顶图标（若有）+ 标题 + 右侧状态标记或相对时间；
 * 连接外部主机或存在远程会话时为双行，第 2 行显示静音的 Host 名称。
 * 悬停/聚焦且非活跃状态时，右侧时间切换为紧凑收起按钮；右键打开上下文菜单。
 */
import { Check, Pin } from "@facet/ui-primitives/icons";
import { type MouseEvent, memo, type ReactNode } from "react";
import { IconButton } from "../common/IconButton.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import type { TipHandlers } from "../tip.tsx";
import type { SidebarTaskCard } from "./inbox-model.ts";
import { SessionStatusMark } from "./session-status-mark.tsx";

export interface InboxCardProps {
	/** 任务卡片数据 */
	card: SidebarTaskCard;
	/** 是否为当前正在查看的任务 */
	isActive: boolean;
	/** 是否展示第 2 行 Host 名称（连接外部主机或存在远程会话时开启） */
	showHostRow?: boolean;
	/** 悬停详情浮窗指针事件（来自侧栏共享的 `useHoverTip`） */
	hoverHandlers?: TipHandlers;
	/** 点击打开任务 */
	onSelect: (card: SidebarTaskCard) => void;
	/** 点击 Settle 收起 */
	onSettle: (card: SidebarTaskCard) => void;
	/** 右键打开上下文菜单 */
	onContextMenu: (card: SidebarTaskCard, event: MouseEvent<HTMLElement>) => void;
}

export const InboxCard = memo(function InboxCard({
	card,
	isActive,
	showHostRow = false,
	hoverHandlers,
	onSelect,
	onSettle,
	onContextMenu,
}: InboxCardProps): ReactNode {
	const { t } = useI18n();
	const showStatusMark = card.hostOnline && card.bucket !== "done";
	const cardClass = [
		"inbox-card",
		showHostRow ? "is-two-line" : undefined,
		isActive ? "is-on" : undefined,
		!card.hostOnline ? "is-offline" : undefined,
	]
		.filter((part) => part !== undefined)
		.join(" ");

	return (
		// biome-ignore lint/a11y/useSemanticElements: 行内含独立的收起按钮，外层采用 button 语义容器以避免嵌套 button
		<div
			role="button"
			tabIndex={0}
			className={cardClass}
			aria-current={isActive ? "true" : undefined}
			onClick={() => onSelect(card)}
			onContextMenu={(event) => onContextMenu(card, event)}
			onPointerEnter={hoverHandlers?.onPointerEnter}
			onPointerLeave={hoverHandlers?.onPointerLeave}
			onKeyDown={(event) => {
				if (event.key === "Enter" || event.key === " ") {
					event.preventDefault();
					onSelect(card);
				}
			}}
		>
			<div className="inbox-card-main">
				{card.isPinned ? (
					<span className="inbox-card-pin" title={t("sidebar.pinned")}>
						<Pin size={ICON_SIZE.sm} />
					</span>
				) : null}
				<span className="inbox-card-title ell">{card.title}</span>
				<span className="inbox-card-right">
					{showStatusMark ? (
						<SessionStatusMark bucket={card.bucket} />
					) : (
						<>
							<span className="inbox-card-status">
								<span className="inbox-time">{card.timeText}</span>
							</span>
							<span className="inbox-card-actions">
								<IconButton
									variant="ghost"
									size="xs"
									className="inbox-settle-btn"
									aria-label={t("inbox.settle")}
									onClick={(event) => {
										event.stopPropagation();
										onSettle(card);
									}}
								>
									<Check size={ICON_SIZE.sm} />
								</IconButton>
							</span>
						</>
					)}
				</span>
			</div>

			{showHostRow ? <div className="inbox-card-host ell">{card.hostLabel}</div> : null}
		</div>
	);
});
