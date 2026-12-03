/**
 * 新建会话引导页顶部的 Host / 项目 / Agent 选择器。
 *
 * Host 与 Agent 为单层选择菜单，项目栏复用 `DraftProjectMenu` 三段式项目管理菜单。
 */
import type { AgentAvailability, GitBranchesResult } from "@facet/protocol";
import { Monitor, Server } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useCallback, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { mountPageLayer } from "../layer-dom.ts";
import { pageLayerStack, shouldHandleLayerEscape } from "../layer-stack.ts";
import { useModalDepth } from "../modal.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { ChevronIcon } from "../transcript/chevron.tsx";
import { BackendIcon } from "./AgentsIcon.tsx";
import { DraftProjectMenu } from "./DraftProjectMenu.tsx";
import { DraftWorktreeMenu } from "./DraftWorktreeMenu.tsx";
import {
	type DraftProjectOption,
	resolveDraftProjects,
	resolveProjectDisplayName,
} from "./draft-project-options.ts";
import type { DraftWorktreeIntent, DraftWorktreeOption } from "./draft-worktree-options.ts";
import type { HostNodePhase } from "./host-node-dot.ts";

export type { DraftProjectOption } from "./draft-project-options.ts";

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
	/** 此刻的落点目录，`undefined` 表示无项目（落入 scratch） */
	cwd: string | undefined;
	/** 已登记的项目列表；缺省时由 `directories` 派生 */
	projects?: readonly DraftProjectOption[];
	/** 打开过的目录，最近在前；`projects` 未传时作为候选 */
	directories: readonly string[];
	/** 换落点目录；`undefined` 表示无项目 */
	onSelectCwd: (cwd: string | undefined) => void;
	/** 本地主机：打开系统文件夹选择器并登记为项目 */
	onPickFolder: () => void;
	/** 手动输入路径并登记项目（用于远端 SSH 主机或无原生弹窗环境） */
	onAddProjectPath?: (path: string) => Promise<void> | void;
	/** 修改项目展示名；传 `undefined` 清回末段目录名 */
	onRenameProject?: (path: string, name: string | undefined) => Promise<void> | void;
	/** 从项目清单移除（不影响磁盘目录与既有会话） */
	onRemoveProject?: (path: string) => Promise<void> | void;
	/** 当前项目的本地分支清单（仅 Git 仓库时存在） */
	gitBranches?: GitBranchesResult;
	/** 当前项目关联的已有活跃 worktree 选项 */
	worktrees?: readonly DraftWorktreeOption[];
	/** 当前工作区/分支草稿意图 */
	worktreeIntent?: DraftWorktreeIntent;
	/** 是否正在执行分支切换或 worktree 变更 */
	worktreeBusy?: boolean;
	/** 切换主项目本地分支 */
	onCheckoutBranch?: (branch: string) => Promise<void> | void;
	/** 更新草稿 worktree 意图 */
	onChangeWorktreeIntent?: (next: DraftWorktreeIntent) => void;
	/** 移除已有 worktree */
	onRemoveWorktree?: (path: string, options?: { force?: boolean }) => Promise<void> | void;
	agents: readonly AgentAvailability[];
	selectedAgentId: string;
	onSelectAgent: (agentId: string) => void;
}

type OpenMenu = "host" | "project" | "worktree" | "agent" | undefined;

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
	projects,
	directories,
	onSelectCwd,
	onPickFolder,
	onAddProjectPath,
	onRenameProject,
	onRemoveProject,
	gitBranches,
	worktrees = [],
	worktreeIntent = { kind: "local" },
	worktreeBusy,
	onCheckoutBranch,
	onChangeWorktreeIntent,
	onRemoveWorktree,
	agents,
	selectedAgentId,
	onSelectAgent,
}: DraftSelectorsProps): ReactNode {
	const { t } = useI18n();
	const depth = useModalDepth();
	const [openMenu, setOpenMenu] = useState<OpenMenu>(undefined);
	const barRef = useRef<HTMLDivElement>(null);
	const popRef = useRef<HTMLDivElement>(null);
	const layerIdRef = useRef<symbol>(Symbol("draft-selector-pop"));

	const closeMenus = useCallback((): void => {
		setOpenMenu(undefined);
	}, []);

	useLayoutEffect(() => {
		if (openMenu === undefined) {
			return;
		}
		const unmountLayer = mountPageLayer(
			{
				id: layerIdRef.current,
				kind: "popup",
				depth,
				onClose: closeMenus,
			},
			popRef.current,
		);
		const onPointerDown = (event: PointerEvent): void => {
			if (!pageLayerStack.isTop(layerIdRef.current)) {
				return;
			}
			if (event.target instanceof Node && barRef.current?.contains(event.target)) {
				return;
			}
			closeMenus();
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
			unmountLayer();
		};
	}, [closeMenus, depth, openMenu]);

	const projectOptions = resolveDraftProjects(projects, directories);
	const cwdLabel = resolveProjectDisplayName(cwd, projectOptions);
	const activeAgent = agents.find((item) => item.id === selectedAgentId) ?? agents[0];
	const currentHost = hosts?.find((item) => item.endpoint === selectedHostEndpoint);
	const isLocalHost = currentHost === undefined || currentHost.isLocal;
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

	const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
		if (
			event.key === "Escape" &&
			shouldHandleLayerEscape(pageLayerStack, layerIdRef.current, event.defaultPrevented)
		) {
			event.preventDefault();
			event.stopPropagation();
			closeMenus();
		}
	};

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
					{isLocalHost ? <Monitor size={ICON_SIZE.sm} /> : <Server size={ICON_SIZE.sm} />}
					<span className="ell">{currentHost?.name ?? hostName}</span>
					{currentHost !== undefined && !currentHost.isLocal ? (
						<span className={dotClassFor(currentHost.phase)} aria-hidden="true" />
					) : null}
					<ChevronIcon isOpen={openMenu === "host"} />
				</button>
				{openMenu === "host" ? (
					// biome-ignore lint/a11y/useSemanticElements: Host 选项列表
					<div
						ref={popRef}
						className="chip-pop"
						role="group"
						aria-label={t("empty.selectHost")}
						onKeyDown={handleMenuKeyDown}
					>
						{hostList.map((item) => {
							const active = item.endpoint === (selectedHostEndpoint ?? item.endpoint);
							return (
								<button
									type="button"
									key={item.endpoint}
									className={active ? "chip-pop-item is-on" : "chip-pop-item"}
									onClick={() => {
										onSelectHost?.(item.endpoint);
										closeMenus();
									}}
								>
									<span className="chip-pop-row">
										{item.isLocal ? <Monitor size={ICON_SIZE.sm} /> : <Server size={ICON_SIZE.sm} />}
										<span className="ell">{item.name}</span>
									</span>
									{!item.isLocal ? <span className={dotClassFor(item.phase)} aria-hidden="true" /> : null}
								</button>
							);
						})}
					</div>
				) : null}
			</div>

			<DraftProjectMenu
				popRef={popRef}
				isOpen={openMenu === "project"}
				cwd={cwd}
				cwdLabel={cwdLabel}
				projects={projectOptions}
				isLocalHost={isLocalHost}
				onToggle={() => setOpenMenu((cur) => (cur === "project" ? undefined : "project"))}
				onClose={closeMenus}
				onKeyDown={handleMenuKeyDown}
				onSelectCwd={onSelectCwd}
				onPickFolder={onPickFolder}
				onAddProjectPath={onAddProjectPath}
				onRenameProject={onRenameProject}
				onRemoveProject={onRemoveProject}
			/>

			{cwd !== undefined &&
			cwdLabel !== undefined &&
			gitBranches?.isRepo === true &&
			onChangeWorktreeIntent !== undefined ? (
				<DraftWorktreeMenu
					popRef={popRef}
					isOpen={openMenu === "worktree"}
					projectLabel={cwdLabel}
					branches={gitBranches}
					worktrees={worktrees}
					intent={worktreeIntent}
					isBusy={worktreeBusy}
					onToggle={() => setOpenMenu((cur) => (cur === "worktree" ? undefined : "worktree"))}
					onClose={closeMenus}
					onKeyDown={handleMenuKeyDown}
					onCheckoutBranch={onCheckoutBranch}
					onChangeIntent={onChangeWorktreeIntent}
					onRemoveWorktree={onRemoveWorktree}
				/>
			) : null}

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
					<div
						ref={popRef}
						className="chip-pop"
						role="group"
						aria-label={t("empty.selectAgent")}
						onKeyDown={handleMenuKeyDown}
					>
						{agents.map((agent) => (
							<button
								type="button"
								key={agent.id}
								disabled={!agent.enabled || !agent.available}
								className={agent.id === selectedAgentId ? "chip-pop-item is-on" : "chip-pop-item"}
								onClick={() => {
									onSelectAgent(agent.id);
									closeMenus();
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
