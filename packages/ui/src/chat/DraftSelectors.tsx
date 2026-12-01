/**
 * 新建会话引导页顶部的 Host / 目录 / Agent 选择器。
 *
 * 目录一项只有「打开过的目录」与「选文件夹」：没有单独的项目清单与项目管理，目录在本机开过
 * 会话就出现在这里。
 */
import type { AgentAvailability } from "@facet/protocol";
import { Folder, FolderPlus, Monitor, Server } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { ChevronIcon } from "../transcript/chevron.tsx";
import { BackendIcon } from "./AgentsIcon.tsx";
import type { HostNodePhase } from "./HostSwitcher.tsx";
import { baseName, isScratchCwd, samePath } from "./sidebar-model.ts";

/** 引导页 Host 下拉里的单个主机节点。 */
export interface DraftHostOption {
	/** 端点标识 */
	endpoint: string;
	/** 展示名 */
	name: string;
	/** 是否本机 */
	isLocal: boolean;
	/** 当前连接阶段（决定状态点样式） */
	phase: HostNodePhase;
}

export interface DraftSelectorsProps {
	hostName: string;
	hosts?: readonly DraftHostOption[];
	selectedHostEndpoint?: string;
	onSelectHost?: (endpoint: string) => void;
	/** 此刻的落点目录，`undefined` 表示不关联目录 */
	cwd: string | undefined;
	/** 打开过的目录，最近在前；显示末段，完整路径作悬浮提示 */
	directories: readonly string[];
	/** 换落点目录；`undefined` 表示不关联目录 */
	onSelectCwd: (cwd: string | undefined) => void;
	/** 打开系统文件夹选择器，选中的目录成为落点 */
	onPickFolder: () => void;
	agents: readonly AgentAvailability[];
	selectedAgentId: string;
	onSelectAgent: (agentId: string) => void;
}

type OpenMenu = "host" | "project" | "agent" | undefined;

function dotClassFor(phase: HostNodePhase): string {
	if (phase === "ready") return "host-dot is-ready";
	if (phase === "connecting" || phase === "auth") return "host-dot is-busy";
	if (phase === "failed") return "host-dot is-failed";
	return "host-dot";
}

export function DraftSelectors({
	hostName,
	hosts,
	selectedHostEndpoint,
	onSelectHost,
	cwd,
	directories,
	onSelectCwd,
	onPickFolder,
	agents,
	selectedAgentId,
	onSelectAgent,
}: DraftSelectorsProps) {
	const { t } = useI18n();
	const [openMenu, setOpenMenu] = useState<OpenMenu>(undefined);
	const barRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (openMenu === undefined) {
			return;
		}
		const onPointerDown = (event: PointerEvent): void => {
			if (event.target instanceof Node && barRef.current?.contains(event.target)) {
				return;
			}
			setOpenMenu(undefined);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [openMenu]);

	/** 落点是 scratch 目录时视为没选目录，chip 上不显示名字 */
	const cwdLabel =
		cwd !== undefined && cwd.length > 0 && !isScratchCwd(cwd) ? baseName(cwd) || cwd : undefined;
	const activeAgent = agents.find((item) => item.id === selectedAgentId) ?? agents[0];
	const currentHost = hosts?.find((item) => item.endpoint === selectedHostEndpoint);
	const hostList: readonly DraftHostOption[] =
		hosts !== undefined && hosts.length > 0
			? hosts
			: [
					{
						endpoint: selectedHostEndpoint ?? "local",
						name: hostName,
						isLocal: true,
						phase: "ready",
					},
				];

	return (
		<div className="empty-selectors" ref={barRef}>
			<div className="chip-wrap">
				<button
					type="button"
					className="chip"
					aria-label={t("empty.selectHost")}
					aria-expanded={openMenu === "host"}
					onClick={() => setOpenMenu((cur) => (cur === "host" ? undefined : "host"))}
				>
					{currentHost === undefined || currentHost.isLocal ? (
						<Monitor size={ICON_SIZE.sm} />
					) : (
						<Server size={ICON_SIZE.sm} />
					)}
					<span className="ell">{currentHost?.name ?? hostName}</span>
					{currentHost !== undefined && !currentHost.isLocal ? (
						<span className={dotClassFor(currentHost.phase)} aria-hidden="true" />
					) : null}
					<ChevronIcon isOpen={openMenu === "host"} />
				</button>
				{openMenu === "host" ? (
					// biome-ignore lint/a11y/useSemanticElements: Host 选项列表
					<div className="chip-pop" role="group" aria-label={t("empty.selectHost")}>
						{hostList.map((item) => {
							const active = item.endpoint === (selectedHostEndpoint ?? item.endpoint);
							return (
								<button
									type="button"
									key={item.endpoint}
									className={active ? "chip-pop-item is-on" : "chip-pop-item"}
									onClick={() => {
										onSelectHost?.(item.endpoint);
										setOpenMenu(undefined);
									}}
								>
									<span className="chip-pop-row">
										<span className={dotClassFor(item.phase)} aria-hidden="true" />
										<span className="ell">{item.name}</span>
									</span>
								</button>
							);
						})}
					</div>
				) : null}
			</div>

			<div className="chip-wrap">
				<button
					type="button"
					className="chip"
					aria-label={t("empty.selectFolder")}
					aria-expanded={openMenu === "project"}
					onClick={() => setOpenMenu((cur) => (cur === "project" ? undefined : "project"))}
				>
					<Folder size={ICON_SIZE.sm} />
					<span className="ell">{cwdLabel ?? t("empty.noFolder")}</span>
					<ChevronIcon isOpen={openMenu === "project"} />
				</button>
				{openMenu === "project" ? (
					// biome-ignore lint/a11y/useSemanticElements: 打开过的目录与选文件夹
					<div className="chip-pop" role="group" aria-label={t("empty.selectFolder")}>
						<button
							type="button"
							className={cwd === undefined ? "chip-pop-item is-on" : "chip-pop-item"}
							onClick={() => {
								onSelectCwd(undefined);
								setOpenMenu(undefined);
							}}
						>
							<span className="ell">{t("empty.noFolder")}</span>
						</button>
						{directories.map((dir) => (
							<button
								type="button"
								key={dir}
								title={dir}
								className={cwd !== undefined && samePath(dir, cwd) ? "chip-pop-item is-on" : "chip-pop-item"}
								onClick={() => {
									onSelectCwd(dir);
									setOpenMenu(undefined);
								}}
							>
								<span className="ell">{baseName(dir) || dir}</span>
							</button>
						))}
						<button
							type="button"
							className="chip-pop-item"
							onClick={() => {
								setOpenMenu(undefined);
								onPickFolder();
							}}
						>
							<span className="chip-pop-row">
								<FolderPlus size={ICON_SIZE.sm} />
								<span className="ell">{t("empty.chooseFolder")}</span>
							</span>
						</button>
					</div>
				) : null}
			</div>

			<div className="chip-wrap">
				<button
					type="button"
					className="chip"
					aria-label={t("empty.selectAgent")}
					aria-expanded={openMenu === "agent"}
					onClick={() => setOpenMenu((cur) => (cur === "agent" ? undefined : "agent"))}
				>
					<BackendIcon agentId={selectedAgentId} size={ICON_SIZE.sm} />
					<span className="ell">{activeAgent?.name ?? selectedAgentId}</span>
					<ChevronIcon isOpen={openMenu === "agent"} />
				</button>
				{openMenu === "agent" ? (
					// biome-ignore lint/a11y/useSemanticElements: Agent 列表
					<div className="chip-pop" role="group" aria-label={t("empty.selectAgent")}>
						{agents.map((agent) => (
							<button
								type="button"
								key={agent.id}
								disabled={!agent.enabled || !agent.available}
								className={agent.id === selectedAgentId ? "chip-pop-item is-on" : "chip-pop-item"}
								onClick={() => {
									onSelectAgent(agent.id);
									setOpenMenu(undefined);
								}}
							>
								<BackendIcon agentId={agent.id} size={ICON_SIZE.sm} />
								<span className="ell">{agent.name}</span>
							</button>
						))}
					</div>
				) : null}
			</div>
		</div>
	);
}
