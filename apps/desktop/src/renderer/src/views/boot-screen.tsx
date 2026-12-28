/**
 * 连不上主机与连接中的两屏。
 *
 * 只摆事实：失败原因、当前端点与可选的主机。重试与换主机都交给连接域。
 */

import { Button, endpointLabel, SshPasswordDialog, useI18n } from "@facet/ui";
import type { ReactNode } from "react";
import { AppFrame } from "../app-frame.tsx";
import type { HostConnection } from "../hooks/useHostConnection.ts";
import { LOCAL_TARGET } from "../host-connection.ts";

export interface BootScreenProps {
	/** 连接域 */
	host: HostConnection;
}

export function BootScreen({ host }: BootScreenProps): ReactNode {
	const { t } = useI18n();
	const passwordDialog =
		host.sshAuthPrompt === undefined ? null : (
			<SshPasswordDialog
				host={host.sshAuthPrompt.host}
				isRetry={host.sshAuthPrompt.isRetry}
				onSubmit={host.submitSshPassword}
				onCancel={host.cancelSshAuth}
			/>
		);
	if (host.phase === "failed") {
		return (
			<AppFrame>
				<main className="boot">
					<h1>{t("app.connectFailed")}</h1>
					<p>{host.failure}</p>
					<p>{host.endpoint}</p>
					<div className="boot-hosts">
						<Button
							variant="secondary"
							size="sm"
							className="boot-host"
							onClick={() => void host.selectHost(LOCAL_TARGET)}
							disabled={host.endpoint === LOCAL_TARGET}
						>
							{t("app.localHost")} · {endpointLabel(LOCAL_TARGET)}
						</Button>
						{host.hostList.hosts.map((entry) => (
							<Button
								key={entry.id}
								variant="secondary"
								size="sm"
								className="boot-host"
								onClick={() => void host.selectHost(entry.endpoint)}
								disabled={host.endpoint === entry.endpoint}
							>
								{entry.name} · {endpointLabel(entry.endpoint)}
							</Button>
						))}
					</div>
					{host.failureCode === "incompatible_protocol" ? null : (
						<Button variant="primary" size="md" className="boot-retry" onClick={host.reconnectNow}>
							{t("common.retry")}
						</Button>
					)}
				</main>
				{passwordDialog}
			</AppFrame>
		);
	}
	return (
		<AppFrame>
			<main className="boot">
				<h1>{t("app.connecting")}</h1>
				{host.connectStage === undefined ? null : <p>{host.connectStage}</p>}
				<p>{host.endpoint}</p>
			</main>
			{passwordDialog}
		</AppFrame>
	);
}
