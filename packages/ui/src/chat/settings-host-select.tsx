/**
 * 设置页左侧栏「主机」分组顶部的统一主机选择器。
 *
 * 单台主机时只展示静态当前主机行；多台主机时提供锚点下拉菜单，状态继续只用圆点表达，
 * 浮层挂到 `document.body` 并接入 `pageLayerStack`，不遮裁侧栏也不在 `Esc` 时误关设置窗。
 */
import { ChevronDown } from "@facet/ui-primitives/icons";
import { type CSSProperties, type ReactNode, useCallback, useRef, useState } from "react";
import { ChipButton } from "../common/ChipButton.tsx";
import { MenuItem } from "../common/MenuItem.tsx";
import { Popover } from "../common/Popover.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { hostDotClassOf } from "./host-node-dot.ts";
import type { SettingsHostOption } from "./settings-scope.ts";

const ANCHOR_NAME = "--set-host-select";

function optionDotClass(item: SettingsHostOption): string {
	if (item.state !== undefined) {
		return hostDotClassOf(item.state);
	}
	return item.isOnline ? "dot is-run" : "dot is-off";
}

export interface SettingsHostSelectProps {
	/** 可切换的主机清单 */
	hosts: readonly SettingsHostOption[];
	/** 当前选中的主机端点 */
	selected?: string | undefined;
	/** 切换选中的主机 */
	onSelect: (endpoint: string) => void;
}

export function SettingsHostSelect({ hosts, selected, onSelect }: SettingsHostSelectProps): ReactNode {
	const { t } = useI18n();
	const [isOpen, setIsOpen] = useState(false);
	const triggerRef = useRef<HTMLButtonElement>(null);

	const active = hosts.find((item) => item.endpoint === selected) ?? hosts[0];

	const close = useCallback((restoreFocus: boolean): void => {
		setIsOpen(false);
		if (restoreFocus) {
			triggerRef.current?.focus();
		}
	}, []);

	if (active === undefined) {
		return null;
	}

	const activeDot = optionDotClass(active);
	if (hosts.length <= 1) {
		return (
			<div className="set-host-trigger is-static" title={active.label}>
				<i className={activeDot} aria-hidden="true" />
				<span className="set-host-trigger-name ell">{active.label}</span>
			</div>
		);
	}

	const triggerStyle = { anchorName: ANCHOR_NAME } as CSSProperties;

	return (
		<>
			<ChipButton
				ref={triggerRef}
				className="set-host-trigger"
				style={triggerStyle}
				aria-haspopup="listbox"
				aria-expanded={isOpen}
				aria-label={t("settings.targetHost")}
				onClick={() => setIsOpen((open) => !open)}
			>
				<i className={activeDot} aria-hidden="true" />
				<span className="set-host-trigger-name ell">{active.label}</span>
				<ChevronDown size={ICON_SIZE.sm} className="set-host-trigger-chevron" aria-hidden="true" />
			</ChipButton>
			<Popover
				open={isOpen}
				onClose={close}
				triggerRef={triggerRef}
				anchorName={ANCHOR_NAME}
				layerName="set-host-select"
				role="listbox"
				aria-label={t("settings.targetHost")}
				className="set-host-menu"
			>
				{hosts.map((item) => {
					const isSelected = item.endpoint === active.endpoint;
					return (
						<MenuItem
							key={item.endpoint}
							role="option"
							aria-selected={isSelected}
							selected={isSelected}
							className={isSelected ? "set-host-option is-on" : "set-host-option"}
							onClick={() => {
								onSelect(item.endpoint);
								close(true);
							}}
						>
							<i className={optionDotClass(item)} aria-hidden="true" />
							<span className="set-host-option-name ell">{item.label}</span>
						</MenuItem>
					);
				})}
			</Popover>
		</>
	);
}
