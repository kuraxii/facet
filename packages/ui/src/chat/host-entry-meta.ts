/**
 * 主机列表卡片与 SSH 表单的纯数据转换。
 *
 * 把 `SavedHost.endpoint` 格式化成卡片副标题，并在表单草稿与 `SavedHost` 之间做双向转换，
 * 不碰 DOM 与连接通道。
 */
import { endpointLabel, type SavedHost, SSH_PREFIX } from "./host-list.ts";
import type { HostNodeState } from "./host-node-dot.ts";

/** 添加/编辑 SSH 主机弹窗的输入草稿。 */
export interface SshHostAddDraft {
	/** SSH 主机名或别名 */
	sshHost: string;
	/** SSH 用户名（可空） */
	sshUser: string;
	/** SSH 端口（可空，默认 22） */
	sshPort: string;
	/** 用户填写的显示名称（可空，留空自动按地址推导） */
	displayName: string;
}

/** 格式化主机卡片第二行展示的地址元数据。 */
export function formatHostSubtitle(endpoint: string): string {
	if (endpoint.startsWith(SSH_PREFIX)) {
		return `SSH ${endpointLabel(endpoint)}`;
	}
	return endpointLabel(endpoint);
}

/** 判断主机开关是否处于开启态（就绪、连接中与认证中都视为开，空闲与失败为关）。 */
export function isHostSwitchOn(state: HostNodeState | undefined): boolean {
	if (state === undefined) {
		return false;
	}
	return state.phase !== "idle" && state.phase !== "failed";
}

/** 把已保存主机解析为 SSH 编辑表单初始草稿。 */
export function parseSshHostDraft(host: SavedHost): SshHostAddDraft {
	const raw = endpointLabel(host.endpoint);
	const at = raw.lastIndexOf("@");
	const sshUser = at > 0 ? raw.slice(0, at) : "";
	const rest = at >= 0 ? raw.slice(at + 1) : raw;
	const ipv6 = /^\[([^\]]+)\](?::(\d+))?$/.exec(rest);
	if (ipv6 !== null) {
		return {
			sshHost: ipv6[1] ?? rest,
			sshUser,
			sshPort: ipv6[2] ?? "",
			displayName: host.name,
		};
	}
	const hostPort = /^([^:]+):(\d+)$/.exec(rest);
	if (hostPort !== null) {
		return {
			sshHost: hostPort[1] ?? rest,
			sshUser,
			sshPort: hostPort[2] ?? "",
			displayName: host.name,
		};
	}
	return {
		sshHost: rest,
		sshUser,
		sshPort: "",
		displayName: host.name,
	};
}

/** 把 SSH 表单草稿拼成 `(name, address)` 参数。 */
export function buildSshHostAddInput(draft: SshHostAddDraft): { name: string; address: string } {
	const customName = draft.displayName.trim();
	const rawHost = draft.sshHost.trim();
	if (rawHost.length === 0) {
		return { name: customName, address: "" };
	}

	let address: string;
	if (rawHost.toLowerCase().startsWith(SSH_PREFIX)) {
		address = rawHost;
	} else {
		const user = draft.sshUser.trim();
		const port = draft.sshPort.trim();
		const hasExplicitUser = rawHost.includes("@") || user.length === 0;
		const userPart = hasExplicitUser ? "" : `${user}@`;
		const formattedHost = rawHost.includes(":") && !rawHost.startsWith("[") ? `[${rawHost}]` : rawHost;
		const portPart = port.length > 0 ? `:${port}` : "";
		address = `${SSH_PREFIX}${userPart}${formattedHost}${portPart}`;
	}

	return {
		name: customName.length > 0 ? customName : endpointLabel(address),
		address,
	};
}
