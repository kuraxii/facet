/**
 * 设置页「添加 SSH 主机」弹窗。
 *
 * 只保留 SSH 一种接入方式：按「SSH 主机或别名」、并排「用户名 + 端口」、可选显示名与
 * 「启动时自动连接」布局，提交后调用 `onAddHost`。
 */
import { Plus, X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "../common/Button.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { Input } from "../common/Input.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { Modal } from "../modal.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { buildSshHostAddInput } from "./host-entry-meta.ts";

export interface AddHostDialogProps {
	/** 是否展开弹窗 */
	open: boolean;
	/** 关闭弹窗 */
	onClose: () => void;
	/** 提交新增主机；失败返回原因 */
	onAddHost: (name: string, address: string, autoConnect?: boolean) => string | undefined;
}

export function AddHostDialog({ open, onClose, onAddHost }: AddHostDialogProps): ReactNode {
	const { t } = useI18n();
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
		firstInputRef.current?.focus();
	}, [open]);

	const resetAndClose = (): void => {
		setSshHost("");
		setSshUser("");
		setSshPort("");
		setDisplayName("");
		setAutoConnect(false);
		setError(undefined);
		onClose();
	};

	const submit = (event: FormEvent<HTMLFormElement>): void => {
		event.preventDefault();
		const { name, address } = buildSshHostAddInput({
			sshHost,
			sshUser,
			sshPort,
			displayName,
		});
		const failure = onAddHost(name, address, autoConnect);
		if (failure !== undefined) {
			setError(failure);
			return;
		}
		resetAndClose();
	};

	return (
		<Modal open={open} onClose={onClose} label={t("host.addHost")} className="dialog is-host-add">
			<div className="prov-head">
				<h3 className="dialog-title">{t("host.addHost")}</h3>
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

				{error === undefined ? null : <p className="set-row-error">{error}</p>}

				<Button type="submit" variant="primary" size="md" className="host-add-submit">
					<Plus size={ICON_SIZE.sm} />
					{t("host.addHost")}
				</Button>
			</form>
		</Modal>
	);
}
