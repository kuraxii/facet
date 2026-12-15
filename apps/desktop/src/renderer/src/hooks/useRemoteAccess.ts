/**
 * 本机远程接入（Token 配对直连）设置页的数据与操作钩子。
 *
 * 仅在桌面端打开「设置 → 主机管理」时向本机服务端拉取 `getRemoteAccess`，
 * 开启状态下定期刷新以反映新配对设备与实时在线点；关闭弹窗后停止轮询。
 */
import type { PairingCodeResult, RemoteAccessStatus } from "@facet/protocol";
import type { RemoteAccessControllerProps } from "@facet/ui";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { bridge } from "../bridge.ts";
import type { HostRuntime } from "../host-runtime.ts";

/** 在设置页打开且远程接入开启时，用于刷新设备在线态的轮询周期（毫秒）。 */
const REFRESH_INTERVAL_MS = 5_000;

export interface UseRemoteAccessOptions {
	/** 本机常驻主机运行时 */
	readonly runtime: HostRuntime;
	/** 当前是否处于「设置 → 主机管理」可见态 */
	readonly active: boolean;
}

export function useRemoteAccess({
	runtime,
	active,
}: UseRemoteAccessOptions): RemoteAccessControllerProps | undefined {
	const subscribe = useCallback((listener: () => void) => runtime.subscribe(listener), [runtime]);
	const state = useSyncExternalStore(subscribe, () => runtime.getSnapshot());
	const isOnline = state.phase === "ready" && state.handshake !== undefined;
	const connectEpoch = state.connectEpoch;
	const isDesktop = bridge.pairHost !== undefined;

	const [status, setStatus] = useState<RemoteAccessStatus | undefined>(undefined);
	const [isLoading, setIsLoading] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);

	const refresh = useCallback(
		async (silent: boolean): Promise<void> => {
			if (!isDesktop || !isOnline) {
				return;
			}
			if (!silent) {
				setIsLoading(true);
				setError(undefined);
			}
			try {
				const next = await runtime.transport.request("getRemoteAccess");
				setStatus(next);
				setError(undefined);
			} catch (err) {
				if (!silent) {
					setError(err instanceof Error ? err.message : String(err));
				}
			} finally {
				if (!silent) {
					setIsLoading(false);
				}
			}
		},
		[isDesktop, isOnline, runtime],
	);

	// 进入主机管理页或本机重连时读取一次状态
	useEffect(() => {
		if (!active || !isDesktop || !isOnline) {
			return;
		}
		void connectEpoch;
		void refresh(false);
	}, [active, connectEpoch, isDesktop, isOnline, refresh]);

	// 页面保持打开且远程接入已开启时定期刷新在线状态与新配对设备
	useEffect(() => {
		if (!active || !isDesktop || !isOnline || status?.enabled !== true) {
			return;
		}
		const timer = setInterval(() => {
			void refresh(true);
		}, REFRESH_INTERVAL_MS);
		return () => clearInterval(timer);
	}, [active, isDesktop, isOnline, refresh, status?.enabled]);

	const onSetConfig = useCallback(
		async (enabled: boolean, port?: number): Promise<void> => {
			const next = await runtime.transport.request("setRemoteAccess", {
				enabled,
				...(port === undefined ? {} : { port }),
			});
			setStatus(next);
			setError(undefined);
		},
		[runtime],
	);

	const onCreatePairingCode = useCallback(async (): Promise<PairingCodeResult> => {
		return await runtime.transport.request("createPairingCode");
	}, [runtime]);

	const onRevokeDevice = useCallback(
		async (deviceId: string): Promise<void> => {
			const next = await runtime.transport.request("revokePairedDevice", { deviceId });
			setStatus(next);
			setError(undefined);
		},
		[runtime],
	);

	return useMemo(() => {
		if (!isDesktop) {
			return undefined;
		}
		return {
			status,
			isLoading,
			error,
			onSetConfig,
			onCreatePairingCode,
			onRevokeDevice,
		};
	}, [error, isDesktop, isLoading, onCreatePairingCode, onRevokeDevice, onSetConfig, status]);
}
