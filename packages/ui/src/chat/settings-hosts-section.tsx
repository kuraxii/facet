/**
 * 设置页「应用 → 主机管理」分节。
 *
 * 采用「顶部清单标题 + 右侧 + 添加主机 + 独立主机卡片行」的布局：每张卡片只保留主机图标、
 * 名称与状态点、格式化的接入地址元数据，以及右侧「连接开关 + ... 更多菜单」两枚控件，
 * 新增主机表单放在点击 `+ 添加主机` 后弹出的独立模态窗里。
 */
import { Check, Laptop, Monitor, Plus, RotateCw, Server, Terminal, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "../common/Button.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { Input } from "../common/Input.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { isComposingKey } from "../keys.ts";
import { useModalPresence } from "../modal.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { useHoverTip } from "../tip.tsx";
import { AddHostDialog } from "./AddHostDialog.tsx";
import { HostMoreMenu } from "./HostMoreMenu.tsx";
import { formatHostSubtitle, isHostSwitchOn } from "./host-entry-meta.ts";
import { type SavedHost, SSH_PREFIX } from "./host-list.ts";
import { type HostNodeState, hostDotClassOf } from "./host-node-dot.ts";
import { StatusNote } from "./settings-layout.tsx";

/** 传给「应用 → 主机管理」页的主机状态与操作回调。 */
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
	/** 删除远程主机 */
	onRemoveHost: (id: string) => void;
	/** 修改远程主机名称 */
	onRenameHost: (id: string, name: string) => void;
	/** 切换启动自动连接 */
	onToggleAutoConnect: (id: string, autoConnect: boolean) => void;
}

export function SettingsHostsSection({
	hostManager,
	onConfigureHost,
}: {
	/** 主机清单状态与操作集合 */
	hostManager: SettingsHostManager;
	/** 选定某台主机并跳到「主机」分组的配置页 */
	onConfigureHost?: (endpoint: string) => void;
}): ReactNode {
	const { t } = useI18n();
	const tip = useHoverTip();
	const {
		localEndpoint,
		localName,
		hosts,
		statuses,
		onConnect,
		onDisconnect,
		onReconnect,
		onSubmitPassword,
		onCancelAuth,
		onAddHost,
		onRemoveHost,
		onRenameHost,
		onToggleAutoConnect,
	} = hostManager;

	const [isAddOpen, setAddOpen] = useState(false);
	const isAddMounted = useModalPresence(isAddOpen);
	const [renaming, setRenaming] = useState<{ id: string; draft: string } | undefined>(undefined);
	const renameRef = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (renaming !== undefined) {
			renameRef.current?.focus();
			renameRef.current?.select();
		}
	}, [renaming]);

	const [passwords, setPasswords] = useState<Readonly<Record<string, string>>>({});
	const localState = statuses.get(localEndpoint);

	const commitRename = (hostId: string, draftName: string): void => {
		onRenameHost(hostId, draftName);
		setRenaming(undefined);
	};

	return (
		<section className="set-section">
			<div className="set-hosts-head">
				<h3 className="set-group-title">{t("host.list")}</h3>
				<Button variant="ghost" size="sm" onClick={() => setAddOpen(true)}>
					<Plus size={ICON_SIZE.sm} />
					{t("host.addHost")}
				</Button>
			</div>

			<div className="set-hosts-cards">
				<div className="set-host-card">
					<div className="set-host-card-row">
						<span className="set-host-card-icon" aria-hidden="true">
							<Monitor size={ICON_SIZE.md} />
						</span>
						<div className="set-host-card-info">
							<div className="set-host-card-title-row">
								<span className="set-host-card-title ell">{localName}</span>
								<i className={hostDotClassOf(localState)} aria-hidden="true" />
							</div>
							<span className="set-host-card-meta mono ell">{localEndpoint}</span>
						</div>
						<div className="set-host-card-actions">
							{localState?.phase === "failed" ? (
								<IconButton
									size="sm"
									aria-label={t("common.retry")}
									{...tip.handlers(t("common.retry"))}
									onClick={() => onReconnect(localEndpoint)}
								>
									<RotateCw size={ICON_SIZE.sm} />
								</IconButton>
							) : null}
							{onConfigureHost === undefined ? null : (
								<Button variant="ghost" size="sm" onClick={() => onConfigureHost(localEndpoint)}>
									{t("settings.hostsPage.configure")}
								</Button>
							)}
						</div>
					</div>
				</div>

				{hosts.map((host) => {
					const state = statuses.get(host.endpoint);
					const phase = state?.phase ?? "idle";
					const authPrompt = state?.sshAuthPrompt;
					const switchChecked = isHostSwitchOn(state);
					const isRenaming = renaming?.id === host.id;
					const isSsh = host.endpoint.startsWith(SSH_PREFIX);
					const Icon = isSsh ? Laptop : Server;

					return (
						<div key={host.id} className="set-host-card">
							{isRenaming ? (
								<div className="set-host-card-row">
									<span className="set-host-card-icon" aria-hidden="true">
										<Terminal size={ICON_SIZE.md} />
									</span>
									<Input
										ref={renameRef}
										size="md"
										className="set-host-card-rename"
										aria-label={t("host.newName")}
										value={renaming.draft}
										onChange={(event) => setRenaming({ id: host.id, draft: event.target.value })}
										onKeyDown={(event) => {
											if (event.key === "Enter" && !isComposingKey(event)) {
												event.preventDefault();
												commitRename(host.id, renaming.draft);
											} else if (event.key === "Escape") {
												event.preventDefault();
												setRenaming(undefined);
											}
										}}
									/>
									<div className="set-host-card-actions">
										<IconButton
											size="sm"
											aria-label={t("host.saveName")}
											{...tip.handlers(t("common.save"))}
											onClick={() => commitRename(host.id, renaming.draft)}
										>
											<Check size={ICON_SIZE.sm} />
										</IconButton>
										<IconButton
											size="sm"
											aria-label={t("host.cancelRename")}
											{...tip.handlers(t("common.cancel"))}
											onClick={() => setRenaming(undefined)}
										>
											<X size={ICON_SIZE.sm} />
										</IconButton>
									</div>
								</div>
							) : (
								<div className="set-host-card-row">
									<span className="set-host-card-icon" aria-hidden="true">
										<Icon size={ICON_SIZE.md} />
									</span>
									<div className="set-host-card-info">
										<div className="set-host-card-title-row">
											<span className="set-host-card-title ell">{host.name}</span>
											<i className={hostDotClassOf(state)} aria-hidden="true" />
										</div>
										<span className="set-host-card-meta mono ell">{formatHostSubtitle(host.endpoint)}</span>
									</div>
									<div className="set-host-card-actions">
										<input
											type="checkbox"
											role="switch"
											aria-checked={switchChecked}
											className="set-switch"
											checked={switchChecked}
											aria-label={host.name}
											onChange={(event) => {
												if (event.target.checked) {
													if (phase === "failed") {
														onReconnect(host.endpoint);
													} else {
														onConnect(host.endpoint);
													}
												} else {
													onDisconnect(host.endpoint);
												}
											}}
										/>
										<HostMoreMenu
											hostId={host.id}
											hostName={host.name}
											phase={phase}
											autoConnect={Boolean(host.autoConnect)}
											onConfigure={
												onConfigureHost === undefined ? undefined : () => onConfigureHost(host.endpoint)
											}
											onToggleAutoConnect={() => onToggleAutoConnect(host.id, !host.autoConnect)}
											onReconnect={() => onReconnect(host.endpoint)}
											onStartRename={() => setRenaming({ id: host.id, draft: host.name })}
											onRemove={() => onRemoveHost(host.id)}
										/>
									</div>
								</div>
							)}

							{authPrompt === undefined ? null : (
								<form
									className="set-host-card-sub"
									onSubmit={(event) => {
										event.preventDefault();
										const secret = passwords[host.endpoint] ?? "";
										if (secret.length === 0) {
											return;
										}
										onSubmitPassword(host.endpoint, secret);
										setPasswords((cur) => {
											const next = { ...cur };
											delete next[host.endpoint];
											return next;
										});
									}}
								>
									<Input
										type="password"
										size="md"
										className="set-host-card-rename"
										placeholder={t("host.passwordPlaceholder")}
										aria-label={t("host.passwordPlaceholder")}
										value={passwords[host.endpoint] ?? ""}
										onChange={(event) => {
											const val = event.target.value;
											setPasswords((cur) => ({ ...cur, [host.endpoint]: val }));
										}}
									/>
									<IconButton
										type="submit"
										size="sm"
										aria-label={t("common.save")}
										{...tip.handlers(t("common.save"))}
									>
										<Check size={ICON_SIZE.sm} />
									</IconButton>
									<IconButton
										size="sm"
										aria-label={t("common.cancel")}
										{...tip.handlers(t("common.cancel"))}
										onClick={() => onCancelAuth(host.endpoint)}
									>
										<X size={ICON_SIZE.sm} />
									</IconButton>
								</form>
							)}

							{phase === "failed" && state?.failure !== undefined ? (
								<StatusNote message={state.failure} onRetry={() => onReconnect(host.endpoint)} />
							) : null}
						</div>
					);
				})}
			</div>

			{isAddMounted ? (
				<AddHostDialog open={isAddOpen} onClose={() => setAddOpen(false)} onAddHost={onAddHost} />
			) : null}
			{tip.render()}
		</section>
	);
}
