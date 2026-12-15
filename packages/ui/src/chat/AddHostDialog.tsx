/**
 * 设置页「添加 / 配置远程主机」弹窗。
 *
 * 新增时支持「SSH」与「配对直连」两种方式切换：
 * - SSH：填写主机/别名、用户名、端口与可选显示名；
 * - 配对直连：粘贴 `facet://<ip>:<port>?code=<code>` 自动拆分，或手动输入地址与配对码，
 *   提交后由主进程完成一次配对握手并落盘设备 Token。
 * 配置既有 SSH 主机时只展示 SSH 表单并回填原值。
 */
import { Link2, Plus, X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "../common/Button.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { Input } from "../common/Input.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { Modal } from "../modal.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { buildSshHostAddInput, parseSshHostDraft } from "./host-entry-meta.ts";
import type { SavedHost } from "./host-list.ts";
import { parsePairingLink } from "./pairing-link.ts";

/** 新增主机弹窗的接入方式。 */
type AddHostMode = "ssh" | "pair";

export interface AddHostDialogProps {
	/** 是否展开弹窗 */
	open: boolean;
	/** 关闭弹窗 */
	onClose: () => void;
	/** 传入时进入「配置 SSH 参数」编辑模式 */
	initialHost?: SavedHost;
	/** 提交新增 SSH 主机；失败返回原因 */
	onAddHost: (name: string, address: string, autoConnect?: boolean) => string | undefined;
	/** 通过配对码直连配对并新增主机；失败返回原因 */
	onPairHost?: (
		endpoint: string,
		code: string,
		name: string,
		autoConnect?: boolean,
	) => Promise<string | undefined>;
	/** 保存已有主机的 SSH 参数；失败返回原因 */
	onUpdateHost?: (id: string, name: string, address: string) => string | undefined;
}

export function AddHostDialog({
	open,
	onClose,
	initialHost,
	onAddHost,
	onPairHost,
	onUpdateHost,
}: AddHostDialogProps): ReactNode {
	const { t } = useI18n();
	const isEditing = initialHost !== undefined;
	const supportsPairing = !isEditing && onPairHost !== undefined;
	const [mode, setMode] = useState<AddHostMode>("ssh");
	const [sshHost, setSshHost] = useState("");
	const [sshUser, setSshUser] = useState("");
	const [sshPort, setSshPort] = useState("");
	const [pairLink, setPairLink] = useState("");
	const [pairAddress, setPairAddress] = useState("");
	const [pairCode, setPairCode] = useState("");
	const [displayName, setDisplayName] = useState("");
	const [autoConnect, setAutoConnect] = useState(false);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);
	const firstInputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		if (!open) {
			setError(undefined);
			setIsSubmitting(false);
			return;
		}
		if (initialHost !== undefined) {
			const draft = parseSshHostDraft(initialHost);
			setMode("ssh");
			setSshHost(draft.sshHost);
			setSshUser(draft.sshUser);
			setSshPort(draft.sshPort);
			setDisplayName(draft.displayName);
		} else {
			setMode("ssh");
			setSshHost("");
			setSshUser("");
			setSshPort("");
			setPairLink("");
			setPairAddress("");
			setPairCode("");
			setDisplayName("");
			setAutoConnect(false);
		}
		setError(undefined);
		setIsSubmitting(false);
		firstInputRef.current?.focus();
	}, [initialHost, open]);

	const handlePairLinkChange = (value: string): void => {
		setPairLink(value);
		setError(undefined);
		const parsed = parsePairingLink(value);
		if (parsed !== undefined) {
			setPairAddress(parsed.endpoint);
			setPairCode(parsed.code);
		}
	};

	const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
		event.preventDefault();
		if (isSubmitting) {
			return;
		}
		if (mode === "pair" && onPairHost !== undefined) {
			const fromLink = parsePairingLink(pairLink);
			const endpoint = pairAddress.trim() || fromLink?.endpoint || "";
			const code = pairCode.trim() || fromLink?.code || "";
			if (endpoint.length === 0 || code.length === 0) {
				setError(t("settings.hostsPage.pairInvalidLink"));
				return;
			}
			setIsSubmitting(true);
			setError(undefined);
			try {
				const failure = await onPairHost(endpoint, code, displayName.trim(), autoConnect);
				if (failure !== undefined) {
					setError(failure);
					return;
				}
				onClose();
			} finally {
				setIsSubmitting(false);
			}
			return;
		}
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

			<form className="prov-body" onSubmit={(event) => void submit(event)}>
				{supportsPairing ? (
					<div className="host-add-modes" role="tablist" aria-label={title}>
						<button
							type="button"
							role="tab"
							aria-selected={mode === "ssh"}
							className={mode === "ssh" ? "host-add-mode is-active" : "host-add-mode"}
							onClick={() => {
								setMode("ssh");
								setError(undefined);
							}}
						>
							{t("settings.hostsPage.modeSsh")}
						</button>
						<button
							type="button"
							role="tab"
							aria-selected={mode === "pair"}
							className={mode === "pair" ? "host-add-mode is-active" : "host-add-mode"}
							onClick={() => {
								setMode("pair");
								setError(undefined);
							}}
						>
							{t("settings.hostsPage.modePair")}
						</button>
					</div>
				) : null}

				{mode === "pair" && supportsPairing ? (
					<>
						<label className="set-field">
							<span className="set-label">{t("settings.hostsPage.pairLink")}</span>
							<Input
								ref={firstInputRef}
								size="md"
								className="mono"
								value={pairLink}
								disabled={isSubmitting}
								onChange={(event) => handlePairLinkChange(event.target.value)}
								placeholder={t("settings.hostsPage.pairLinkPlaceholder")}
							/>
						</label>

						<div className="host-add-pair">
							<label className="set-field host-add-user">
								<span className="set-label">{t("settings.hostsPage.pairAddress")}</span>
								<Input
									size="md"
									className="mono"
									value={pairAddress}
									disabled={isSubmitting}
									onChange={(event) => {
										setPairAddress(event.target.value);
										setError(undefined);
									}}
									placeholder={t("settings.hostsPage.pairAddressPlaceholder")}
								/>
							</label>
							<label className="set-field host-add-user">
								<span className="set-label">{t("settings.hostsPage.pairCode")}</span>
								<Input
									size="md"
									className="mono"
									value={pairCode}
									disabled={isSubmitting}
									onChange={(event) => {
										setPairCode(event.target.value);
										setError(undefined);
									}}
									placeholder={t("settings.hostsPage.pairCodePlaceholder")}
								/>
							</label>
						</div>
					</>
				) : (
					<>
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
					</>
				)}

				<label className="set-field">
					<span className="set-label">{t("host.name")}</span>
					<Input
						size="md"
						value={displayName}
						disabled={isSubmitting}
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
								disabled={isSubmitting}
								onChange={(event) => setAutoConnect(event.target.checked)}
								aria-label={t("host.autoConnect")}
							/>
						</div>
					</div>
				)}

				{error === undefined ? null : <p className="set-row-error">{error}</p>}

				<Button type="submit" variant="primary" size="md" className="host-add-submit" disabled={isSubmitting}>
					{isEditing ? (
						t("common.save")
					) : mode === "pair" && supportsPairing ? (
						<>
							<Link2 size={ICON_SIZE.sm} />
							{t("settings.hostsPage.pairSubmit")}
						</>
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
