/**
 * 设置页「主机管理 → 远程接入」区块。
 *
 * 紧跟在本机卡片下方，控制宿主机动态 TCP 监听的热启停、监听端口、一次性配对链接生成
 * 与已配对设备列表（含实时在线状态点与即时吊销）。
 */
import type { PairingCodeResult, RemoteAccessStatus } from "@facet/protocol";
import { Check, Copy, Link2, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "../common/Button.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { Input } from "../common/Input.tsx";
import { Select } from "../common/select.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { useHoverTip } from "../tip.tsx";
import { formatPairingLink, parseRemotePort } from "./pairing-link.ts";
import { shortTime } from "./sidebar-model.ts";

/** 传给远程接入区块的状态与操作回调。 */
export interface RemoteAccessControllerProps {
	/** 宿主机当前的远程接入状态（尚未就绪时为空） */
	readonly status: RemoteAccessStatus | undefined;
	/** 是否正在读取或提交配置 */
	readonly isLoading: boolean;
	/** 最近一次读取或写入的错误原文 */
	readonly error: string | undefined;
	/** 切换远程接入开关或修改监听端口 */
	readonly onSetConfig: (enabled: boolean, port?: number) => Promise<void>;
	/** 签发一条一次性限时配对码 */
	readonly onCreatePairingCode: () => Promise<PairingCodeResult>;
	/** 吊销已配对设备并立即踢线 */
	readonly onRevokeDevice: (deviceId: string) => Promise<void>;
}

/** 把剩余毫秒格式化为 `m:ss` 倒计时。 */
function formatCountdown(remainingMs: number): string {
	const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
	const minutes = Math.floor(totalSeconds / 60);
	const seconds = totalSeconds % 60;
	return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function RemoteAccessSection({
	remoteAccess,
}: {
	/** 远程接入控制器 */
	remoteAccess: RemoteAccessControllerProps;
}): ReactNode {
	const { t } = useI18n();
	const tip = useHoverTip();
	const { status, isLoading, error, onSetConfig, onCreatePairingCode, onRevokeDevice } = remoteAccess;

	const [portDraft, setPortDraft] = useState("");
	const [portError, setPortError] = useState<string | undefined>(undefined);
	const [selectedAddress, setSelectedAddress] = useState("");
	const [pairing, setPairing] = useState<PairingCodeResult | undefined>(undefined);
	const [remainingMs, setRemainingMs] = useState(0);
	const [copied, setCopied] = useState(false);
	const [busy, setBusy] = useState(false);
	const [actionError, setActionError] = useState<string | undefined>(undefined);

	// 状态变化时同步端口草稿与默认选中的网卡地址
	useEffect(() => {
		if (status === undefined) {
			return;
		}
		setPortDraft(String(status.port));
		setPortError(undefined);
		if (!status.enabled) {
			setPairing(undefined);
		}
		setSelectedAddress((current) => {
			if (current.length > 0 && status.addresses.some((item) => item.address === current)) {
				return current;
			}
			return status.addresses[0]?.address ?? "";
		});
	}, [status]);

	// 一次性配对码倒计时，到期后自动收起链接框
	useEffect(() => {
		if (pairing === undefined) {
			setRemainingMs(0);
			return;
		}
		const tick = (): void => {
			const left = pairing.expiresAt - Date.now();
			if (left <= 0) {
				setPairing(undefined);
				setRemainingMs(0);
				return;
			}
			setRemainingMs(left);
		};
		tick();
		const timer = setInterval(tick, 1000);
		return () => clearInterval(timer);
	}, [pairing]);

	const enabled = status?.enabled ?? false;
	const canInteract = status !== undefined && !isLoading && !busy;
	const parsedDraftPort = parseRemotePort(portDraft);
	const portChanged = status !== undefined && String(status.port) !== portDraft.trim();

	const handleToggle = async (nextEnabled: boolean): Promise<void> => {
		if (status === undefined || busy) {
			return;
		}
		setBusy(true);
		setActionError(undefined);
		setPortError(undefined);
		try {
			await onSetConfig(nextEnabled, status.port);
			if (!nextEnabled) {
				setPairing(undefined);
			}
		} catch (err) {
			setActionError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	const handleApplyPort = async (): Promise<void> => {
		if (status === undefined || busy) {
			return;
		}
		if (parsedDraftPort === undefined) {
			setPortError(t("settings.hostsPage.remoteAccessInvalidPort"));
			return;
		}
		setBusy(true);
		setPortError(undefined);
		setActionError(undefined);
		try {
			await onSetConfig(true, parsedDraftPort);
			setPairing(undefined);
		} catch (err) {
			setActionError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	const handleGenerate = async (): Promise<void> => {
		if (!canInteract || status?.listeningPort === undefined) {
			return;
		}
		setBusy(true);
		setActionError(undefined);
		try {
			const result = await onCreatePairingCode();
			setPairing(result);
			setCopied(false);
		} catch (err) {
			setActionError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	const handleRevoke = async (deviceId: string): Promise<void> => {
		if (busy) {
			return;
		}
		setBusy(true);
		setActionError(undefined);
		try {
			await onRevokeDevice(deviceId);
		} catch (err) {
			setActionError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	const addressOptions = (status?.addresses ?? []).map((item) => ({
		value: item.address,
		label: `${item.address} (${item.interfaceName})`,
	}));
	const pairingLink =
		pairing !== undefined && selectedAddress.length > 0
			? formatPairingLink(selectedAddress, pairing.port, pairing.code)
			: undefined;

	const handleCopy = (): void => {
		if (pairingLink === undefined) {
			return;
		}
		void navigator.clipboard?.writeText(pairingLink);
		setCopied(true);
		setTimeout(() => setCopied(false), 1500);
	};

	const displayedError = actionError ?? error ?? status?.listenError;

	return (
		<div className="set-group">
			<div className="set-group-head">
				<h3 className="set-group-title">{t("settings.hostsPage.remoteAccessTitle")}</h3>
			</div>
			<div className="set-card">
				<div className="set-item">
					<div className="set-item-text">
						<span className="set-item-title">{t("settings.hostsPage.remoteAccessEnable")}</span>
					</div>
					<div className="set-item-control">
						<input
							type="checkbox"
							role="switch"
							aria-checked={enabled}
							aria-label={t("settings.hostsPage.remoteAccessEnable")}
							className="set-switch"
							checked={enabled}
							disabled={!canInteract}
							onChange={(event) => void handleToggle(event.target.checked)}
						/>
					</div>
				</div>

				{enabled && status !== undefined ? (
					<>
						<div className="set-item">
							<div className="set-item-text">
								<span className="set-item-title">{t("settings.hostsPage.remoteAccessPort")}</span>
							</div>
							<div className="set-item-control remote-port-control">
								<Input
									size="md"
									className="mono host-add-port"
									aria-label={t("settings.hostsPage.remoteAccessPort")}
									value={portDraft}
									disabled={busy}
									onChange={(event) => {
										setPortDraft(event.target.value);
										setPortError(undefined);
									}}
									onKeyDown={(event) => {
										if (event.key === "Enter" && portChanged) {
											event.preventDefault();
											void handleApplyPort();
										}
									}}
								/>
								{portChanged ? (
									<Button
										size="sm"
										variant="secondary"
										disabled={busy}
										onClick={() => void handleApplyPort()}
									>
										{t("settings.hostsPage.remoteAccessApplyPort")}
									</Button>
								) : null}
							</div>
						</div>

						{portError === undefined ? null : <p className="set-row-error">{portError}</p>}

						<div className="set-item">
							<div className="set-item-text">
								<span className="set-item-title">{t("settings.hostsPage.remoteAccessAddress")}</span>
							</div>
							<div className="set-item-control">
								{addressOptions.length > 0 ? (
									<Select
										value={selectedAddress}
										options={addressOptions}
										ariaLabel={t("settings.hostsPage.remoteAccessAddress")}
										disabled={busy}
										onChange={setSelectedAddress}
									/>
								) : (
									<span className="set-hint">{t("settings.hostsPage.remoteAccessNoAddress")}</span>
								)}
								<Button
									size="sm"
									variant="secondary"
									disabled={
										!canInteract || status.listeningPort === undefined || selectedAddress.length === 0
									}
									onClick={() => void handleGenerate()}
								>
									<Link2 size={ICON_SIZE.sm} />
									{t("settings.hostsPage.remoteAccessGenerate")}
								</Button>
							</div>
						</div>

						{pairingLink === undefined ? null : (
							<div className="remote-pair-box">
								<code className="remote-pair-link mono ell">{pairingLink}</code>
								<span className="remote-pair-meta mono">{formatCountdown(remainingMs)}</span>
								<IconButton
									size="sm"
									aria-label={
										copied
											? t("settings.hostsPage.remoteAccessCopied")
											: t("settings.hostsPage.remoteAccessCopy")
									}
									{...tip.handlers(
										copied
											? t("settings.hostsPage.remoteAccessCopied")
											: t("settings.hostsPage.remoteAccessCopy"),
									)}
									onClick={handleCopy}
								>
									{copied ? <Check size={ICON_SIZE.sm} /> : <Copy size={ICON_SIZE.sm} />}
								</IconButton>
							</div>
						)}

						<div className="remote-devices">
							<span className="set-label">{t("settings.hostsPage.remoteAccessDevices")}</span>
							{status.devices.length === 0 ? (
								<p className="set-hint">{t("settings.hostsPage.remoteAccessNoDevices")}</p>
							) : (
								status.devices.map((device) => (
									<div key={device.id} className="remote-device-row">
										<i className={device.online ? "host-dot is-ready" : "host-dot"} aria-hidden="true" />
										<div className="remote-device-info">
											<span className="remote-device-name ell">{device.name}</span>
											<span className="remote-device-time mono">{shortTime(device.lastSeenAt)}</span>
										</div>
										<Button
											size="sm"
											variant="ghost"
											disabled={busy}
											onClick={() => void handleRevoke(device.id)}
										>
											<Trash2 size={ICON_SIZE.sm} />
											{t("settings.hostsPage.remoteAccessRevoke")}
										</Button>
									</div>
								))
							)}
						</div>
					</>
				) : null}

				{displayedError === undefined ? null : (
					<div className="set-note is-error">
						<span>{displayedError}</span>
					</div>
				)}
			</div>
			{tip.render()}
		</div>
	);
}
