/**
 * 侧栏底部的收起区。
 *
 * 默认折叠；展开后每条压为单行（单行标题 + 相对时间），点击查阅历史，右侧两个动作：归档
 * （冻结并移出日常视野）与展开（回到活跃区）。收起区会长期累积，所以分页：首屏 10 条，底部
 * 计数入口每次再露 25 条。已展开页数只存端本地——它是视口偏好，不是会话事实。
 */
import { Archive, RotateCcw } from "lucide-react";
import { memo, type ReactNode, useState } from "react";
import { IconButton } from "../common/IconButton.tsx";
import { ListRow } from "../common/ListRow.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { ChevronIcon } from "../transcript/chevron.tsx";
import type { SidebarSettledItem } from "./inbox-model.ts";

export interface SettledDrawerProps {
	/** 已收起的条目，由主机定序 */
	items: readonly SidebarSettledItem[];
	/** 当前选中的联合键 */
	activeKey: string | undefined;
	/** 点击查看某条已归档会话 */
	onSelect: (item: SidebarSettledItem) => void;
	/** 点击恢复回活跃 Inbox */
	onReopen: (item: SidebarSettledItem) => void;
	/** 点击归档：冻结并移出侧栏，之后只在设置的归档页里恢复 */
	onArchive?: (item: SidebarSettledItem) => void;
}

/** 首屏露多少条。 */
const FIRST_PAGE = 10;

/** 底部入口每按一次多露多少条。 */
const NEXT_PAGE = 25;

/** 收起区的一行：标题与时间可点，右侧是两个动作。 */
export interface SettledRowProps {
	/** 这一行对应的会话 */
	item: SidebarSettledItem;
	/** 是不是当前打开着的那一条 */
	isActive: boolean;
	/** 点击查阅历史 */
	onSelect: (item: SidebarSettledItem) => void;
	/** 展开回活跃区 */
	onReopen: (item: SidebarSettledItem) => void;
	/** 归档；不给时不显示这个入口 */
	onArchive?: (item: SidebarSettledItem) => void;
}

export const SettledRow = memo(function SettledRow({
	item,
	isActive,
	onSelect,
	onReopen,
	onArchive,
}: SettledRowProps): ReactNode {
	const { t } = useI18n();
	return (
		<li className="settled-item">
			<ListRow
				as="button"
				size="xs"
				className="settled-main"
				active={isActive}
				onClick={() => onSelect(item)}
			>
				<span className="settled-title ell">{item.title}</span>
				<span className="settled-time mono">{item.timeText}</span>
			</ListRow>
			{onArchive === undefined ? null : (
				<IconButton size="xs" aria-label={t("inbox.archive")} onClick={() => onArchive(item)}>
					<Archive size={ICON_SIZE.sm} />
				</IconButton>
			)}
			<IconButton size="xs" aria-label={t("inbox.reopen")} onClick={() => onReopen(item)}>
				<RotateCcw size={ICON_SIZE.sm} />
			</IconButton>
		</li>
	);
});

export const SettledDrawer = memo(function SettledDrawer({
	items,
	activeKey,
	onSelect,
	onReopen,
	onArchive,
}: SettledDrawerProps): ReactNode {
	const { t } = useI18n();
	const [isOpen, setIsOpen] = useState(false);
	const [visible, setVisible] = useState(FIRST_PAGE);

	if (items.length === 0) {
		return null;
	}

	const shown = items.slice(0, visible);

	return (
		<section className="settled-drawer" aria-label={t("inbox.settled")}>
			<button
				type="button"
				className="settled-toggle"
				aria-expanded={isOpen}
				onClick={() => setIsOpen((open) => !open)}
			>
				<Archive size={ICON_SIZE.sm} />
				<span className="settled-label">{t("inbox.settled")}</span>
				<span className="settled-count mono">{items.length}</span>
				<ChevronIcon isOpen={isOpen} />
			</button>
			{isOpen ? (
				<ul className="scroll-y settled-list">
					{shown.map((item) => (
						<SettledRow
							key={item.key}
							item={item}
							isActive={item.key === activeKey}
							onSelect={onSelect}
							onReopen={onReopen}
							onArchive={onArchive}
						/>
					))}
					{items.length > visible ? (
						<li className="settled-item">
							<ListRow
								as="button"
								size="xs"
								className="settled-main settled-more"
								onClick={() => setVisible((current) => current + NEXT_PAGE)}
							>
								<span className="settled-title mono">
									{t("inbox.showMore", { count: Math.min(NEXT_PAGE, items.length - visible) })}
								</span>
								<span className="settled-time mono">
									{visible} / {items.length}
								</span>
							</ListRow>
						</li>
					) : null}
				</ul>
			) : null}
		</section>
	);
});
