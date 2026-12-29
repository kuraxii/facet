/**
 * 添加宿主插件模态弹窗组件。
 *
 * 从 `plugins-page.tsx` 拆出，保持主页面在健康行数上限内。
 */
import { FolderOpen } from "@facet/ui-primitives/icons";
import type { FormEvent, ReactNode } from "react";
import { Button } from "../common/Button.tsx";
import { Input } from "../common/Input.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { Modal } from "../modal.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";

/** `PluginInstallModal` 参数。 */
export interface PluginInstallModalProps {
	/** 是否处于打开态 */
	open: boolean;
	/** 当前输入的安装来源 */
	source: string;
	/** 是否有操作正在进行 */
	busy: boolean;
	/** 是否支持本地目录选择 */
	canPickFolder: boolean;
	/** 修改来源文本 */
	onSourceChange: (value: string) => void;
	/** 选择本地目录 */
	onPickFolder: () => void;
	/** 提交安装 */
	onSubmit: (event: FormEvent) => void;
	/** 关闭弹窗 */
	onClose: () => void;
}

/** 渲染「添加插件」模态表单。 */
export function PluginInstallModal({
	open,
	source,
	busy,
	canPickFolder,
	onSourceChange,
	onPickFolder,
	onSubmit,
	onClose,
}: PluginInstallModalProps): ReactNode {
	const { t } = useI18n();
	return (
		<Modal open={open} onClose={onClose} label={t("plugins.addTitle")}>
			<form className="plugin-install-form" onSubmit={onSubmit}>
				<h2 className="plugin-dialog-title">{t("plugins.addTitle")}</h2>
				<label className="plugin-field">
					<span className="plugin-meta-label">{t("plugins.sourceLabel")}</span>
					<div className="plugin-source-row">
						<Input
							size="md"
							value={source}
							placeholder={t("plugins.sourcePlaceholder")}
							onChange={(event) => onSourceChange(event.target.value)}
						/>
						{canPickFolder ? (
							<Button type="button" variant="secondary" size="md" onClick={onPickFolder}>
								<FolderOpen size={ICON_SIZE.md} />
								<span>{t("plugins.pickFolder")}</span>
							</Button>
						) : null}
					</div>
				</label>
				<div className="plugin-dialog-actions">
					<Button type="button" variant="ghost" size="md" onClick={onClose}>
						{t("common.cancel")}
					</Button>
					<Button type="submit" variant="primary" size="md" disabled={busy || source.trim().length === 0}>
						{t("plugins.install")}
					</Button>
				</div>
			</form>
		</Modal>
	);
}
