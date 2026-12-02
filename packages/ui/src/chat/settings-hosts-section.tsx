/**
 * 设置页「应用 → 主机管理」分节。
 *
 * 在设置弹窗内平铺本机与已保存远程主机，统一承接连接/断开/重连、启动自动连接、
 * 改名、删除、行内 SSH 密码认证与新增远程主机；也支持从某台主机直接跳往「主机」设置页。
 */
import { Check, Pencil, Plug, Power, RotateCw, Trash2, X, Zap } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "../common/Button.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { Input } from "../common/Input.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { isComposingKey } from "../keys.ts";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { useHoverTip } from "../tip.tsx";
import { endpointLabel, type SavedHost } from "./host-list.ts";
import { type HostNodeState, hostDotClassOf } from "./host-node-dot.ts";
import { SettingsGroup, SettingsRow, StatusNote } from "./settings-layout.tsx";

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

/** 渲染一台主机行的状态、元数据与动作区。 */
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

	const [renaming, setRenaming] = useState<{ id: string; draft: string } | undefined>(undefined);
	const renameRef = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (renaming !== undefined) {
			renameRef.current?.focus();
			renameRef.current?.select();
		}
	}, [renaming]);

	const [passwords, setPasswords] = useState<Readonly<Record<string, string>>>({});
	const [name, setName] = useState("");
	const [address, setAddress] = useState("");
	const [autoConnect, setAutoConnect] = useState(false);
	const [addError, setAddError] = useState<string | undefined>(undefined);

	const submitAdd = (event: FormEvent<HTMLFormElement>): void => {
		event.preventDefault();
		const failure = onAddHost(
			name.trim().length === 0 ? endpointLabel(address) : name.trim(),
			address,
			autoConnect,
		);
		if (failure !== undefined) {
			setAddError(failure);
			return;
		}
		setName("");
		setAddress("");
		setAutoConnect(false);
		setAddError(undefined);
	};

	const commitRename = (hostId: string, draftName: string): void => {
		onRenameHost(hostId, draftName);
		setRenaming(undefined);
	};

	const localState = statuses.get(localEndpoint);

	return (
		<section className="set-section">
			<SettingsGroup label={t("host.list")}>
				<div className="set-host-entry">
					<div className="set-host-entry-main">
						<i className={hostDotClassOf(localState)} aria-hidden="true" />
						<div className="set-host-entry-text">
							<span className="set-item-title ell">{localName}</span>
							<span className="set-host-entry-addr mono ell">{localEndpoint}</span>
						</div>
					</div>
					<div className="set-host-entry-actions">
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

				{hosts.map((host) => {
					const state = statuses.get(host.endpoint);
					const phase = state?.phase ?? "idle";
					const authPrompt = state?.sshAuthPrompt;
					const isActiveRuntime = phase !== "idle";
					const isRenaming = renaming?.id === host.id;

					return (
						<div key={host.id} className="set-host-entry-block">
							{isRenaming ? (
								<div className="set-host-entry is-editing">
									<Input
										ref={renameRef}
										size="md"
										className="set-host-rename"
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
									<div className="set-host-entry-actions">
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
								<div className="set-host-entry">
									<div className="set-host-entry-main">
										<i className={hostDotClassOf(state)} aria-hidden="true" />
										<div className="set-host-entry-text">
											<span className="set-item-title ell">{host.name}</span>
											<span className="set-host-entry-addr mono ell">{endpointLabel(host.endpoint)}</span>
										</div>
									</div>
									<div className="set-host-entry-actions">
										<IconButton
											size="sm"
											active={Boolean(host.autoConnect)}
											aria-label={t("host.autoConnect")}
											aria-pressed={Boolean(host.autoConnect)}
											{...tip.handlers(t("host.autoConnect"))}
											onClick={() => onToggleAutoConnect(host.id, !host.autoConnect)}
										>
											<Zap size={ICON_SIZE.sm} />
										</IconButton>
										{phase === "idle" ? (
											<IconButton
												size="sm"
												aria-label={t("host.connect")}
												{...tip.handlers(t("host.connect"))}
												onClick={() => onConnect(host.endpoint)}
											>
												<Plug size={ICON_SIZE.sm} />
											</IconButton>
										) : phase === "failed" ? (
											<IconButton
												size="sm"
												aria-label={t("common.retry")}
												{...tip.handlers(t("common.retry"))}
												onClick={() => onReconnect(host.endpoint)}
											>
												<RotateCw size={ICON_SIZE.sm} />
											</IconButton>
										) : null}
										{isActiveRuntime ? (
											<IconButton
												size="sm"
												aria-label={t("host.disconnectLabel", { name: host.name })}
												{...tip.handlers(t("host.disconnect"))}
												onClick={() => onDisconnect(host.endpoint)}
											>
												<Power size={ICON_SIZE.sm} />
											</IconButton>
										) : null}
										<IconButton
											size="sm"
											aria-label={t("host.renameLabel", { name: host.name })}
											{...tip.handlers(t("host.rename"))}
											onClick={() => setRenaming({ id: host.id, draft: host.name })}
										>
											<Pencil size={ICON_SIZE.sm} />
										</IconButton>
										<IconButton
											size="sm"
											aria-label={t("host.removeLabel", { name: host.name })}
											{...tip.handlers(t("host.remove"))}
											onClick={() => onRemoveHost(host.id)}
										>
											<Trash2 size={ICON_SIZE.sm} />
										</IconButton>
										{onConfigureHost === undefined ? null : (
											<Button variant="ghost" size="sm" onClick={() => onConfigureHost(host.endpoint)}>
												{t("settings.hostsPage.configure")}
											</Button>
										)}
									</div>
								</div>
							)}

							{authPrompt === undefined ? null : (
								<form
									className="set-host-inline"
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
										className="set-host-rename"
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
			</SettingsGroup>

			<form onSubmit={submitAdd}>
				<SettingsGroup label={t("host.addHost")}>
					<SettingsRow title={t("host.name")}>
						<Input
							size="md"
							value={name}
							onChange={(event) => setName(event.target.value)}
							placeholder={t("host.namePlaceholder")}
							aria-label={t("host.name")}
						/>
					</SettingsRow>
					<SettingsRow title={t("host.address")}>
						<Input
							size="md"
							className="mono"
							value={address}
							onChange={(event) => setAddress(event.target.value)}
							placeholder={t("host.addressPlaceholder")}
							aria-label={t("host.address")}
						/>
					</SettingsRow>
					<SettingsRow title={t("host.autoConnect")}>
						<input
							type="checkbox"
							role="switch"
							aria-checked={autoConnect}
							className="set-switch"
							checked={autoConnect}
							onChange={(event) => setAutoConnect(event.target.checked)}
							aria-label={t("host.autoConnect")}
						/>
					</SettingsRow>
					{addError === undefined ? null : <p className="set-row-error">{addError}</p>}
					<div className="set-actions">
						<Button type="submit" variant="primary" size="md">
							{t("host.add")}
						</Button>
					</div>
				</SettingsGroup>
			</form>
			{tip.render()}
		</section>
	);
}
