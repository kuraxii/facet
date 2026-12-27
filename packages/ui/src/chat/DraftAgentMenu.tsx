/**
 * 新建会话引导页顶部的 Agent 后端选择器胶囊与弹出菜单。
 */
import type { AgentAvailability } from "@facet/protocol";
import type { KeyboardEvent, ReactNode, RefObject } from "react";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { ChevronIcon } from "../transcript/chevron.tsx";
import { BackendIcon } from "./AgentsIcon.tsx";

export interface DraftAgentMenuProps {
	/** 弹出层容器引用，交给外层接入 `pageLayerStack` */
	popRef: RefObject<HTMLDivElement | null>;
	/** 是否展开 */
	isOpen: boolean;
	/** 可选 Agent 列表 */
	agents: readonly AgentAvailability[];
	/** 当前选中的 Agent 标识 */
	selectedAgentId: string;
	/** 切换展开/关闭 */
	onToggle: () => void;
	/** 关闭弹出菜单 */
	onClose: () => void;
	/** 键盘逃生键处理 */
	onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
	/** 切换选中的 Agent */
	onSelect: (agentId: string) => void;
}

/** 引导页 Agent 后端选择胶囊与菜单。 */
export function DraftAgentMenu({
	popRef,
	isOpen,
	agents,
	selectedAgentId,
	onToggle,
	onClose,
	onKeyDown,
	onSelect,
}: DraftAgentMenuProps): ReactNode {
	const { t } = useI18n();
	const activeAgent = agents.find((item) => item.id === selectedAgentId) ?? agents[0];

	return (
		<div className="chip-wrap">
			<button
				type="button"
				className="chip"
				aria-label={t("empty.selectAgent")}
				aria-expanded={isOpen}
				onClick={onToggle}
			>
				<BackendIcon agentId={selectedAgentId} icon={activeAgent?.icon} size={ICON_SIZE.sm} />
				<span className="ell">{activeAgent?.name ?? selectedAgentId}</span>
				<ChevronIcon isOpen={isOpen} />
			</button>
			{isOpen ? (
				// biome-ignore lint/a11y/useSemanticElements: Agent 选项列表
				<div
					ref={popRef}
					className="chip-pop"
					role="group"
					aria-label={t("empty.selectAgent")}
					onKeyDown={onKeyDown}
				>
					{agents.map((agent) => (
						<button
							type="button"
							key={agent.id}
							disabled={!agent.enabled || !agent.available}
							className={agent.id === selectedAgentId ? "chip-pop-item is-on" : "chip-pop-item"}
							onClick={() => {
								onSelect(agent.id);
								onClose();
							}}
						>
							<BackendIcon agentId={agent.id} icon={agent.icon} size={ICON_SIZE.sm} />
							<span className="ell">{agent.name}</span>
						</button>
					))}
				</div>
			) : null}
		</div>
	);
}
