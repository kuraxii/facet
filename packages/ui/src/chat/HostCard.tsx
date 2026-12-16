/**
 * 远程主机单行卡片。
 *
 * 供设置页「SSH 主机」与「远程 Facet 服务器」两个分页共用：承载重命名行内编辑、
 * 自动连接/手动启停开关、`...` 操作菜单、行内 SSH 密码输入以及连接/失败事实提示。
 */
import { Cable, Check, Server, Terminal, X } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { IconButton } from "../common/IconButton.tsx";
import { Input } from "../common/Input.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { isComposingKey } from "../keys.ts";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import type { HoverTip } from "../tip.tsx";
import { HostMoreMenu } from "./HostMoreMenu.tsx";
import { formatHostSubtitle, isHostSwitchOn } from "./host-entry-meta.ts";
import { type SavedHost, SSH_PREFIX } from "./host-list.ts";
import { type HostNodeState, hostDotClassOf } from "./host-node-dot.ts";

/** 传给单张远程主机卡片的状态与回调。 */
export interface HostCardProps {
	/** 已保存的主机记录 */
	host: SavedHost;
	/** 实时连接状态 */
	state: HostNodeState | undefined;
	/** 当前是否处于行内改名态及其草稿 */
	renameDraft: string | undefined;
	/** 行内改名输入框引用 */
	renameRef: RefObject<HTMLInputElement | null>;
	/** 更新行内改名草稿 */
	onRenameDraftChange: (draft: string) => void;
	/** 提交改名 */
	onCommitRename: (hostId: string, draft: string) => void;
	/** 取消改名 */
	onCancelRename: () => void;
	/** 进入改名态 */
	onStartRename: (host: SavedHost) => void;
	/** 打开 SSH 参数配置弹窗；仅 SSH 主机传出 */
	onEditSsh?: (host: SavedHost) => void;
	/** 删除主机 */
	onRemoveHost: (hostId: string) => void;
	/** 切换启动自动连接 */
	onToggleAutoConnect: (hostId: string, autoConnect: boolean) => void;
	/** 发起连接 */
	onConnect: (endpoint: string) => void;
	/** 重连主机 */
	onReconnect: (endpoint: string) => void;
	/** 断开主机 */
	onDisconnect: (endpoint: string) => void;
	/** 当前行内 SSH 密码草稿 */
	passwordDraft: string;
	/** 更新行内 SSH 密码草稿 */
	onPasswordDraftChange: (endpoint: string, value: string) => void;
	/** 提交行内 SSH 密码 */
	onSubmitPassword: (endpoint: string, password: string) => void;
	/** 取消行内 SSH 密码认证 */
	onCancelAuth: (endpoint: string) => void;
	/** 父级共用的悬浮提示控制器 */
	tip: HoverTip;
}

export function HostCard({
	host,
	state,
	renameDraft,
	renameRef,
	onRenameDraftChange,
	onCommitRename,
	onCancelRename,
	onStartRename,
	onEditSsh,
	onRemoveHost,
	onToggleAutoConnect,
	onConnect,
	onReconnect,
	onDisconnect,
	passwordDraft,
	onPasswordDraftChange,
	onSubmitPassword,
	onCancelAuth,
	tip,
}: HostCardProps): ReactNode {
	const { t } = useI18n();
	const phase = state?.phase ?? "idle";
	const authPrompt = state?.sshAuthPrompt;
	const switchChecked = isHostSwitchOn(state);
	const isSsh = host.endpoint.startsWith(SSH_PREFIX);
	const Icon = isSsh ? Cable : Server;

	return (
		<div className="set-host-card">
			{renameDraft !== undefined ? (
				<div className="set-host-card-row">
					<span className="set-host-card-icon" aria-hidden="true">
						<Terminal size={ICON_SIZE.md} />
					</span>
					<Input
						ref={renameRef}
						size="md"
						className="set-host-card-rename"
						aria-label={t("host.newName")}
						value={renameDraft}
						onChange={(event) => onRenameDraftChange(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter" && !isComposingKey(event)) {
								event.preventDefault();
								onCommitRename(host.id, renameDraft);
							} else if (event.key === "Escape") {
								event.preventDefault();
								onCancelRename();
							}
						}}
					/>
					<div className="set-host-card-actions">
						<IconButton
							size="sm"
							aria-label={t("host.saveName")}
							{...tip.handlers(t("common.save"))}
							onClick={() => onCommitRename(host.id, renameDraft)}
						>
							<Check size={ICON_SIZE.sm} />
						</IconButton>
						<IconButton
							size="sm"
							aria-label={t("host.cancelRename")}
							{...tip.handlers(t("common.cancel"))}
							onClick={onCancelRename}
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
									onToggleAutoConnect(host.id, true);
									if (phase === "failed") {
										onReconnect(host.endpoint);
									} else {
										onConnect(host.endpoint);
									}
								} else {
									onToggleAutoConnect(host.id, false);
									onDisconnect(host.endpoint);
								}
							}}
						/>
						<HostMoreMenu
							hostId={host.id}
							hostName={host.name}
							onConfigure={isSsh && onEditSsh !== undefined ? () => onEditSsh(host) : undefined}
							onStartRename={() => onStartRename(host)}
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
						if (passwordDraft.length === 0) {
							return;
						}
						onSubmitPassword(host.endpoint, passwordDraft);
						onPasswordDraftChange(host.endpoint, "");
					}}
				>
					<Input
						type="password"
						size="md"
						className="set-host-card-rename"
						placeholder={t("host.passwordPlaceholder")}
						aria-label={t("host.passwordPlaceholder")}
						value={passwordDraft}
						onChange={(event) => onPasswordDraftChange(host.endpoint, event.target.value)}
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

			{phase === "connecting" && state?.stage !== undefined ? (
				<div className="set-note">
					<span>{state.stage}</span>
				</div>
			) : null}

			{phase === "failed" && state?.failure !== undefined ? (
				<div className="set-note is-error">
					<span>{state.failure}</span>
				</div>
			) : null}
		</div>
	);
}
