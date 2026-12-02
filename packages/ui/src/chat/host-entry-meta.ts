/**
 * 主机列表卡片与 SSH 添加表单的纯数据转换。
 *
 * 把 `SavedHost.endpoint` 格式化成卡片副标题，以及把弹窗里的 SSH 输入拼回
 * `onAddHost` 需要的 `(name, address)` 字符串，不碰 DOM 与连接通道。
 */
import { endpointLabel, SSH_PREFIX } from "./host-list.ts";
import type { HostNodeState } from "./host-node-dot.ts";

/** 添加 SSH 主机弹窗的输入草稿。 */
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

/** 判断主机连接开关是否处于开启态（就绪、连接中与认证中都视为开）。 */
export function isHostSwitchOn(state: HostNodeState | undefined): boolean {
	if (state === undefined) {
		return false;
	}
	return state.phase !== "idle" && state.phase !== "failed";
}

/** 把 SSH 表单草稿拼成 `onAddHost(name, address)` 参数。 */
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
		const portPart = port.length > 0 ? `:${port}` : "";
		address = `${SSH_PREFIX}${userPart}${rawHost}${portPart}`;
	}

	return {
		name: customName.length > 0 ? customName : endpointLabel(address),
		address,
	};
}
