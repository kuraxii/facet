/**
 * 设置页「添加 / 配置 SSH 主机」弹窗。
 *
 * 新增与编辑共用同一套表单布局：只保留 SSH 接入参数（「SSH 主机或别名」、并排「用户名 + 端口」
 * 与可选显示名）；新增时额外提供「启动时自动连接」开关，配置既有主机时回填原值并保存更新。
 */
import { Plus, X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "../common/Button.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { Input } from "../common/Input.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { Modal } from "../modal.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { buildSshHostAddInput, parseSshHostDraft } from "./host-entry-meta.ts";
import type { SavedHost } from "./host-list.ts";

export interface AddHostDialogProps {
	/** 是否展开弹窗 */
	open: boolean;
	/** 关闭弹窗 */
	onClose: () => void;
	/** 传入时进入「配置 SSH 参数」编辑模式 */
	initialHost?: SavedHost;
	/** 提交新增主机；失败返回原因 */
	onAddHost: (name: string, address: string, autoConnect?: boolean) => string | undefined;
	/** 保存已有主机的 SSH 参数；失败返回原因 */
	onUpdateHost?: (id: string, name: string, address: string) => string | undefined;
}

export function AddHostDialog({
	open,
	onClose,
	initialHost,
	onAddHost,
	onUpdateHost,
}: AddHostDialogProps): ReactNode {
	const { t } = useI18n();
	const isEditing = initialHost !== undefined;
	const [sshHost, setSshHost] = useState("");
	const [sshUser, setSshUser] = useState("");
	const [sshPort, setSshPort] = useState("");
	const [displayName, setDisplayName] = useState("");
	const [autoConnect, setAutoConnect] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);
	const firstInputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		if (!open) {
			setError(undefined);
			return;
		}
		if (initialHost !== undefined) {
			const draft = parseSshHostDraft(initialHost);
			setSshHost(draft.sshHost);
			setSshUser(draft.sshUser);
			setSshPort(draft.sshPort);
			setDisplayName(draft.displayName);
		} else {
			setSshHost("");
			setSshUser("");
			setSshPort("");
			setDisplayName("");
			setAutoConnect(false);
		}
		setError(undefined);
		firstInputRef.current?.focus();
	}, [initialHost, open]);

	const submit = (event: FormEvent<HTMLFormElement>): void => {
		event.preventDefault();
		const { name, address } = buildSshHostAddInput({
			sshHost,
			sshUser,
			sshPort,
			displayName,
		});
		const failure =
			isEditing && onUpdateHost !== undefined
				? onUpdateHost(initialHost.id, name, address)
				: onAddHost(name, address, autoConnect);
		if (failure !== undefined) {
			setError(failure);
			return;
		}
		onClose();
	};

	const title = isEditing ? t("settings.hostsPage.configureSsh") : t("host.addHost");

	return (
		<Modal open={open} onClose={onClose} label={title} className="dialog is-host-add">
			<div className="prov-head">
				<h3 className="dialog-title">{title}</h3>
				<IconButton size="sm" aria-label={t("common.close")} onClick={onClose}>
					<X size={ICON_SIZE.lg} />
				</IconButton>
			</div>

			<form className="prov-body" onSubmit={submit}>
				<label className="set-field">
					<span className="set-label">{t("settings.hostsPage.sshHost")}</span>
					<Input
						ref={firstInputRef}
						size="md"
						value={sshHost}
						onChange={(event) => setSshHost(event.target.value)}
						placeholder={t("settings.hostsPage.sshHostPlaceholder")}
					/>
				</label>

				<div className="host-add-pair">
					<label className="set-field host-add-user">
						<span className="set-label">{t("settings.hostsPage.username")}</span>
						<Input
							size="md"
							value={sshUser}
							onChange={(event) => setSshUser(event.target.value)}
							placeholder={t("settings.hostsPage.usernamePlaceholder")}
						/>
					</label>
					<label className="set-field host-add-port">
						<span className="set-label">{t("settings.hostsPage.port")}</span>
						<Input
							size="md"
							className="mono"
							value={sshPort}
							onChange={(event) => setSshPort(event.target.value)}
							placeholder="22"
						/>
					</label>
				</div>

				<label className="set-field">
					<span className="set-label">{t("host.name")}</span>
					<Input
						size="md"
						value={displayName}
						onChange={(event) => setDisplayName(event.target.value)}
						placeholder={t("host.namePlaceholder")}
					/>
				</label>

				{isEditing ? null : (
					<div className="set-item">
						<div className="set-item-text">
							<span className="set-item-title">{t("host.autoConnect")}</span>
						</div>
						<div className="set-item-control">
							<input
								type="checkbox"
								role="switch"
								aria-checked={autoConnect}
								className="set-switch"
								checked={autoConnect}
								onChange={(event) => setAutoConnect(event.target.checked)}
								aria-label={t("host.autoConnect")}
							/>
						</div>
					</div>
				)}

				{error === undefined ? null : <p className="set-row-error">{error}</p>}

				<Button type="submit" variant="primary" size="md" className="host-add-submit">
					{isEditing ? (
						t("common.save")
					) : (
						<>
							<Plus size={ICON_SIZE.sm} />
							{t("host.addHost")}
						</>
					)}
				</Button>
			</form>
		</Modal>
	);
}
