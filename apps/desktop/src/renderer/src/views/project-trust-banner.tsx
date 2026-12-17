/**
 * 会话内项目资源信任提示。
 *
 * 只在会话所在目录含 `.pi/` 项目资源且尚未决定信任时出现，给出信任与忽略两个动作。
 */
import { Button, ICON_SIZE, useI18n } from "@facet/ui";
import { ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";

export interface ProjectTrustBannerProps {
	/** 待决策的项目目录 */
	path: string;
	/** 正在提交决策，按钮不可点 */
	busy: boolean;
	/** 授予信任并重载会话 */
	onTrust: () => void;
	/** 拒绝加载项目资源 */
	onDecline: () => void;
}

export function ProjectTrustBanner({ path, busy, onTrust, onDecline }: ProjectTrustBannerProps): ReactNode {
	const { t } = useI18n();
	return (
		<div className="session-issues-banner" role="status">
			<div className="session-issues-lines">
				<span className="session-issues-title">
					<ShieldCheck size={ICON_SIZE.sm} />
					{t("panel.projectTrustPending", { path })}
				</span>
			</div>
			<div className="session-issues-actions">
				<Button size="sm" variant="secondary" disabled={busy} onClick={onDecline}>
					{t("panel.projectTrustDecline")}
				</Button>
				<Button size="sm" variant="primary" disabled={busy} onClick={onTrust}>
					{t("panel.projectTrustAccept")}
				</Button>
			</div>
		</div>
	);
}
