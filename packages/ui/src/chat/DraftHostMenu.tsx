/**
 * 新建会话引导页顶部的 Host 选择器胶囊与弹出菜单。
 */
import { Monitor, Server } from "@facet/ui-primitives/icons";
import type { KeyboardEvent, ReactNode, RefObject } from "react";
import { ChipButton } from "../common/ChipButton.tsx";
import { MenuItem } from "../common/MenuItem.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { ChevronIcon } from "../transcript/chevron.tsx";
import type { DraftHostOption } from "./DraftSelectors.tsx";
import type { HostNodePhase } from "./host-node-dot.ts";

export interface DraftHostMenuProps {
	/** 弹出层容器引用，交给外层接入 `pageLayerStack` */
	popRef: RefObject<HTMLDivElement | null>;
	/** 是否展开 */
	isOpen: boolean;
	/** 当前选定 Host 展示名 */
	hostName: string;
	/** 可选 Host 列表 */
	hosts: readonly DraftHostOption[];
	/** 当前选中 Host 端点 */
	selectedEndpoint?: string;
	/** 切换展开/关闭 */
	onToggle: () => void;
	/** 关闭弹出菜单 */
	onClose: () => void;
	/** 键盘逃生键处理 */
	onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
	/** 切换选中的 Host */
	onSelect?: (endpoint: string) => void;
}

function dotClassFor(phase: HostNodePhase): string {
	if (phase === "ready") return "host-dot is-ready";
	if (phase === "connecting" || phase === "auth") return "host-dot is-busy";
	if (phase === "failed") return "host-dot is-failed";
	return "host-dot";
}

/** 引导页 Host 选择胶囊与菜单。 */
export function DraftHostMenu({
	popRef,
	isOpen,
	hostName,
	hosts,
	selectedEndpoint,
	onToggle,
	onClose,
	onKeyDown,
	onSelect,
}: DraftHostMenuProps): ReactNode {
	const { t } = useI18n();
	const currentHost = hosts.find((item) => item.endpoint === selectedEndpoint);
	const isLocalHost = currentHost === undefined || currentHost.isLocal;

	return (
		<div className="chip-wrap">
			<ChipButton aria-label={t("empty.selectHost")} aria-expanded={isOpen} onClick={onToggle}>
				{isLocalHost ? <Monitor size={ICON_SIZE.sm} /> : <Server size={ICON_SIZE.sm} />}
				<span className="ell">{currentHost?.name ?? hostName}</span>
				{currentHost !== undefined && !currentHost.isLocal ? (
					<span className={dotClassFor(currentHost.phase)} aria-hidden="true" />
				) : null}
				<ChevronIcon isOpen={isOpen} />
			</ChipButton>
			{isOpen ? (
				// biome-ignore lint/a11y/useSemanticElements: Host 选项列表
				<div
					ref={popRef}
					className="chip-pop"
					role="group"
					aria-label={t("empty.selectHost")}
					onKeyDown={onKeyDown}
				>
					{hosts.map((item) => {
						const active = item.endpoint === (selectedEndpoint ?? item.endpoint);
						return (
							<MenuItem
								key={item.endpoint}
								selected={active}
								onClick={() => {
									onSelect?.(item.endpoint);
									onClose();
								}}
							>
								<span className="chip-pop-row">
									{item.isLocal ? <Monitor size={ICON_SIZE.sm} /> : <Server size={ICON_SIZE.sm} />}
									<span className="ell">{item.name}</span>
								</span>
								{!item.isLocal ? <span className={dotClassFor(item.phase)} aria-hidden="true" /> : null}
							</MenuItem>
						);
					})}
				</div>
			) : null}
		</div>
	);
}
