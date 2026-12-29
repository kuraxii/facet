/**
 * 设置页「远程主机 → SSH 主机 / 远程 Facet 服务器」两个分离分页。
 *
 * 将 SSH 隧道主机与基于配对 Token 直连的远程 Facet 服务器拆到独立分页管理：
 * - `SettingsSshHostsSection`：只展示与新增/配置 `ssh://...` 主机；
 * - `SettingsRemoteServersSection`：只展示与配对直连远程 Facet 服务器，并承接本机「远程接入」配置；
 * 两者底层共用同一套列表与 `HostCard` 交互，不重复实现开关、改名与弹窗生命周期。
 */
import { Plus } from "@facet/ui-primitives/icons";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "../common/Button.tsx";
import { ConfirmDialog } from "../common/ConfirmDialog.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { useModalPresence } from "../modal.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { useHoverTip } from "../tip.tsx";
import { AddHostDialog, type AddHostMode } from "./AddHostDialog.tsx";
import { HostCard } from "./HostCard.tsx";
import { type SavedHost, SSH_PREFIX } from "./host-list.ts";
import type { HostNodeState } from "./host-node-dot.ts";
import { type RemoteAccessControllerProps, RemoteAccessSection } from "./RemoteAccessSection.tsx";

/** 传给「远程主机」分页的主机状态与操作回调。 */
export interface SettingsHostManager {
	/** 本机端点 */
	localEndpoint: string;
	/** 本机显示名 */
	localName: string;
	/** 已保存的远程主机列表 */
	hosts: readonly SavedHost[];
	/** 各端点的实时连接态 */
	statuses: ReadonlyMap<string, HostNodeState>;
	/** 发起连接 */
	onConnect: (endpoint: string) => void;
	/** 断开远程主机 */
	onDisconnect: (endpoint: string) => void;
	/** 重连主机 */
	onReconnect: (endpoint: string) => void;
	/** 行内提交 SSH 密码 */
	onSubmitPassword: (endpoint: string, password: string) => void;
	/** 取消行内 SSH 认证 */
	onCancelAuth: (endpoint: string) => void;
	/** 新增主机；失败时返回原因 */
	onAddHost: (name: string, address: string, autoConnect?: boolean) => string | undefined;
	/** 通过一次性配对码直连配对并新增主机；失败时返回原因 */
	onPairHost?: (
		endpoint: string,
		code: string,
		name: string,
		autoConnect?: boolean,
	) => Promise<string | undefined>;
	/** 更新既有主机的 SSH 参数；失败时返回原因 */
	onUpdateHost?: (id: string, name: string, address: string) => string | undefined;
	/** 删除远程主机 */
	onRemoveHost: (id: string) => void;
	/** 修改远程主机名称 */
	onRenameHost: (id: string, name: string) => void;
	/** 切换启动自动连接 */
	onToggleAutoConnect: (id: string, autoConnect: boolean) => void;
	/** 本机远程接入（Token 配对直连）配置与配对管理；不传时不显示远程接入区块 */
	remoteAccess?: RemoteAccessControllerProps;
}

type HostDialogMode = { kind: "add" } | { kind: "edit"; host: SavedHost } | undefined;

interface RemoteHostGroupViewProps {
	hostManager: SettingsHostManager;
	mode: AddHostMode;
	groupTitle: string;
	addButtonLabel: string | undefined;
	children?: ReactNode;
}

function RemoteHostGroupView({
	hostManager,
	mode,
	groupTitle,
	addButtonLabel,
	children,
}: RemoteHostGroupViewProps): ReactNode {
	const { t } = useI18n();
	const tip = useHoverTip();
	const {
		hosts,
		statuses,
		onConnect,
		onDisconnect,
		onReconnect,
		onSubmitPassword,
		onCancelAuth,
		onAddHost,
		onPairHost,
		onUpdateHost,
		onRemoveHost,
		onRenameHost,
		onToggleAutoConnect,
	} = hostManager;

	const visibleHosts = hosts.filter((host) =>
		mode === "ssh" ? host.endpoint.startsWith(SSH_PREFIX) : !host.endpoint.startsWith(SSH_PREFIX),
	);

	const [dialogMode, setDialogMode] = useState<HostDialogMode>(undefined);
	const isDialogOpen = dialogMode !== undefined;
	const isDialogMounted = useModalPresence(isDialogOpen);
	const editingHostRef = useRef<SavedHost | undefined>(undefined);
	if (dialogMode?.kind === "edit") {
		editingHostRef.current = dialogMode.host;
	} else if (dialogMode?.kind === "add") {
		editingHostRef.current = undefined;
	}

	const [renaming, setRenaming] = useState<{ id: string; draft: string } | undefined>(undefined);
	const renameRef = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (renaming !== undefined) {
			renameRef.current?.focus();
			renameRef.current?.select();
		}
	}, [renaming]);

	const [passwords, setPasswords] = useState<Readonly<Record<string, string>>>({});
	const [pendingRemoveHost, setPendingRemoveHost] = useState<SavedHost | undefined>(undefined);

	const commitRename = (hostId: string, draftName: string): void => {
		onRenameHost(hostId, draftName);
		setRenaming(undefined);
	};

	const updatePasswordDraft = (endpoint: string, value: string): void => {
		setPasswords((cur) => {
			if (value.length === 0) {
				const next = { ...cur };
				delete next[endpoint];
				return next;
			}
			return { ...cur, [endpoint]: value };
		});
	};

	return (
		<section className="set-section">
			<div className="set-group">
				<div className="set-group-head">
					<h3 className="set-group-title">{groupTitle}</h3>
					{addButtonLabel === undefined ? null : (
						<Button variant="secondary" size="sm" onClick={() => setDialogMode({ kind: "add" })}>
							<Plus size={ICON_SIZE.sm} />
							{addButtonLabel}
						</Button>
					)}
				</div>

				{visibleHosts.length === 0 ? null : (
					<div className="set-hosts-cards">
						{visibleHosts.map((host) => (
							<HostCard
								key={host.id}
								host={host}
								state={statuses.get(host.endpoint)}
								renameDraft={renaming?.id === host.id ? renaming.draft : undefined}
								renameRef={renameRef}
								onRenameDraftChange={(draft) => setRenaming({ id: host.id, draft })}
								onCommitRename={commitRename}
								onCancelRename={() => setRenaming(undefined)}
								onStartRename={(target) => setRenaming({ id: target.id, draft: target.name })}
								onEditSsh={(target) => setDialogMode({ kind: "edit", host: target })}
								onRemoveHost={(hostId) => {
									const target = visibleHosts.find((entry) => entry.id === hostId);
									if (target !== undefined) {
										setPendingRemoveHost(target);
									}
								}}
								onToggleAutoConnect={onToggleAutoConnect}
								onConnect={onConnect}
								onReconnect={onReconnect}
								onDisconnect={onDisconnect}
								passwordDraft={passwords[host.endpoint] ?? ""}
								onPasswordDraftChange={updatePasswordDraft}
								onSubmitPassword={onSubmitPassword}
								onCancelAuth={onCancelAuth}
								tip={tip}
							/>
						))}
					</div>
				)}
			</div>

			{children}

			{isDialogMounted ? (
				<AddHostDialog
					open={isDialogOpen}
					mode={mode}
					initialHost={editingHostRef.current}
					onClose={() => setDialogMode(undefined)}
					onAddHost={onAddHost}
					onPairHost={onPairHost}
					onUpdateHost={onUpdateHost}
				/>
			) : null}
			<ConfirmDialog
				open={pendingRemoveHost !== undefined}
				tone="danger"
				title={t("settings.hostsPage.removeConfirmTitle")}
				description={t("settings.hostsPage.removeConfirmBody", { name: pendingRemoveHost?.name ?? "" })}
				confirmLabel={t("common.delete")}
				onCancel={() => setPendingRemoveHost(undefined)}
				onConfirm={() => {
					const target = pendingRemoveHost;
					setPendingRemoveHost(undefined);
					if (target !== undefined) {
						onRemoveHost(target.id);
					}
				}}
			/>
			{tip.render()}
		</section>
	);
}

/** 「远程主机 → SSH 主机」分页。 */
export function SettingsSshHostsSection({
	hostManager,
}: {
	/** 主机清单状态与操作集合 */
	hostManager: SettingsHostManager;
}): ReactNode {
	const { t } = useI18n();
	return (
		<RemoteHostGroupView
			hostManager={hostManager}
			mode="ssh"
			groupTitle={t("host.list")}
			addButtonLabel={t("host.addHost")}
		/>
	);
}

/** 「远程主机 → 远程 Facet 服务器」分页。 */
export function SettingsRemoteServersSection({
	hostManager,
}: {
	/** 主机清单状态与操作集合 */
	hostManager: SettingsHostManager;
}): ReactNode {
	const { t } = useI18n();
	return (
		<RemoteHostGroupView
			hostManager={hostManager}
			mode="pair"
			groupTitle={t("settings.hostsPage.remoteServersList")}
			addButtonLabel={
				hostManager.onPairHost === undefined ? undefined : t("settings.hostsPage.addRemoteServer")
			}
		>
			{hostManager.remoteAccess === undefined ? null : (
				<RemoteAccessSection remoteAccess={hostManager.remoteAccess} />
			)}
		</RemoteHostGroupView>
	);
}
