/**
 * 设置页顶部的主机选择条。
 *
 * 只呈现「这一页的配置由哪台主机给」：主机多于一端时才出现，选中项是当前正在配置的那台。
 * 判断哪几个分区该露这条，写在 `settings-scope.ts`，这里不重复判一遍。
 */
import { useI18n } from "../i18n/I18nProvider.tsx";

/** 选择条上的一台主机。 */
export interface SettingsHostOption {
	/** 主机端点 */
	endpoint: string;
	/** 展示名 */
	label: string;
	/** 链路是否就绪 */
	isOnline: boolean;
}

export interface SettingsHostBarProps {
	/** 可选的主机，至少两项 */
	hosts: readonly SettingsHostOption[];
	/** 当前正在配置的端点；为空时按顺序取第一台 */
	selected: string | undefined;
	/** 切换目标主机 */
	onSelect: (endpoint: string) => void;
}

export function SettingsHostBar({ hosts, selected, onSelect }: SettingsHostBarProps): React.JSX.Element {
	const { t } = useI18n();
	const current = selected ?? hosts[0]?.endpoint;
	return (
		<div className="set-host-bar">
			<span className="set-host-label">{t("settings.targetHost")}</span>
			<div className="set-host-pills" role="tablist" aria-label={t("settings.targetHost")}>
				{hosts.map((item) => {
					const isSelected = item.endpoint === current;
					return (
						<button
							type="button"
							role="tab"
							aria-selected={isSelected}
							key={item.endpoint}
							className={isSelected ? "set-host-pill is-on" : "set-host-pill"}
							onClick={() => onSelect(item.endpoint)}
						>
							<span className={item.isOnline ? "host-dot is-ready" : "host-dot"} aria-hidden="true" />
							<span>{item.label}</span>
						</button>
					);
				})}
			</div>
		</div>
	);
}
