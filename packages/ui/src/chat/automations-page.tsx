/**
 * 自动化页面。
 *
 * 占据主栏的整页视图，从侧栏「新建会话」下方的入口进入；顶部为页头，正文沿用分节卡片，
 * 不再借用设置页的弹窗壳，也不挂在设置页里。
 */
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { IconButton } from "../common/IconButton.tsx";
import { ScrollArea } from "../common/scroll-area.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { AutomationsSection } from "./automations-section.tsx";
import type { AutomationsDataSource } from "./settings-data-source.ts";

/** 自动化页面参数。 */
export interface AutomationsPageProps {
	/** 本机自动化数据源；不传时显示不可用 */
	data?: AutomationsDataSource;
	/** 当前连接能不能改（只读连接下按钮置灰） */
	canEdit?: boolean;
	/** 关闭页面，回到对话 */
	onClose: () => void;
	/** 打开某次运行对应的会话 */
	onOpenSession?: (file: string) => void;
}

export function AutomationsPage({
	data,
	canEdit = true,
	onClose,
	onOpenSession,
}: AutomationsPageProps): ReactNode {
	const { t } = useI18n();
	return (
		<div className="auto-page">
			<header className="auto-head">
				<h1 className="auto-title">{t("settings.automations")}</h1>
				<IconButton variant="ghost" size="sm" aria-label={t("common.close")} onClick={onClose}>
					<X size={ICON_SIZE.lg} />
				</IconButton>
			</header>
			<ScrollArea className="auto-body">
				<div className="auto-inner">
					{data === undefined ? (
						<p className="auto-hint">{t("settings.automationsPage.unavailable")}</p>
					) : (
						<AutomationsSection
							data={data}
							canEdit={canEdit}
							{...(onOpenSession === undefined ? {} : { onOpenSession })}
						/>
					)}
				</div>
			</ScrollArea>
		</div>
	);
}
