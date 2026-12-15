/**
 * 远程接入（Token 配对直连）的跨边界数据结构。
 *
 * 宿主端按 Orca 风格提供一次性限时配对码：对端通过 TCP 发送 `pair` 帧换取独立持久化设备 Token，
 * 后续连接直接用该设备 Token 完成 `auth` 握手；宿主端可随时热启停 TCP 监听或单台吊销已配对设备。
 */

/** 远程 TCP 监听的默认端口。 */
export const DEFAULT_REMOTE_ACCESS_PORT = 6767;

/** 一次性配对码的默认有效时长（5 分钟，毫秒）。 */
export const PAIRING_CODE_TTL_MS = 5 * 60 * 1000;

/** 本机可用于生成配对链接的一个非回环网络地址。 */
export interface RemoteAccessAddress {
	/** 网卡名称（如 eth0、wlan0、tailscale0） */
	interfaceName: string;
	/** IPv4 地址 */
	address: string;
}

/** 一台已配对的远程设备。 */
export interface PairedDeviceInfo {
	/** 设备稳定标识 */
	id: string;
	/** 配对时对端上报的设备名称 */
	name: string;
	/** 首次配对时间戳（ms） */
	pairedAt: number;
	/** 最近一次成功认证的时间戳（ms） */
	lastSeenAt: number;
	/** 该设备此刻是否至少有一条在线连接 */
	online: boolean;
}

/** 宿主端远程接入的实时状态快照。 */
export interface RemoteAccessStatus {
	/** 是否已开启远程 TCP 监听 */
	enabled: boolean;
	/** 已配置的监听端口 */
	port: number;
	/** 当前实际在监听的端口；未启用或绑定失败时为空 */
	listeningPort?: number;
	/** 绑定端口失败时的事实说明 */
	listenError?: string;
	/** 本机探测到的非回环 IPv4 地址列表 */
	addresses: RemoteAccessAddress[];
	/** 已配对的远程设备列表 */
	devices: PairedDeviceInfo[];
}

/** 生成一次性配对码的结果。 */
export interface PairingCodeResult {
	/** 一次性配对码 */
	code: string;
	/** 过期时间戳（ms） */
	expiresAt: number;
	/** 当前实际监听的端口 */
	port: number;
}
