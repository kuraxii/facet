/**
 * 主机节点状态点的类名映射。
 *
 * 侧栏主机下拉与设置页「主机管理」共用同一套四态颜色/闪烁语义，不单独拼写。
 */

/** 单个主机节点的连接阶段。 */
export type HostNodePhase = "idle" | "connecting" | "ready" | "failed" | "auth";

/** 单个主机节点的实时状态快照。 */
export interface HostNodeState {
	/** 当前连接阶段 */
	phase: HostNodePhase;
	/** 链路是否就绪 */
	isOnline: boolean;
	/** 是否正在退避重连 */
	isReconnecting: boolean;
	/** 最近一次失败的事实说明 */
	failure?: string | undefined;
	/** 连接中的阶段说明（如探测远端、安装或启动服务） */
	stage?: string | undefined;
	/** 需要行内输入的 SSH 认证请求 */
	sshAuthPrompt?: { host: string; isRetry: boolean } | undefined;
}

/** 根据主机状态生成 `.dot` 指示点类名。 */
export function hostDotClassOf(state: HostNodeState | undefined): string {
	if (state === undefined || state.phase === "idle") {
		return "dot is-off";
	}
	if (state.phase === "failed") {
		return "dot is-err";
	}
	if (state.phase === "auth" || state.phase === "connecting" || state.isReconnecting) {
		return "dot is-warn is-pulse";
	}
	return state.isOnline ? "dot is-run" : "dot is-warn";
}

/** 仅根据连接阶段生成 `.dot` 类名（用于简化选项列表）。 */
export function hostPhaseDotClass(phase: HostNodePhase): string {
	if (phase === "ready") {
		return "dot is-run";
	}
	if (phase === "failed") {
		return "dot is-err";
	}
	if (phase === "auth" || phase === "connecting") {
		return "dot is-warn is-pulse";
	}
	return "dot is-off";
}
