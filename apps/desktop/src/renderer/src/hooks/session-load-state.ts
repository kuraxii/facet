/**
 * 目标会话装载状态的纯判定与慢加载阈值。
 *
 * 将「明确切往某个目标会话但视图尚未就绪」从「未选定会话的新建引导页」里拆出来，
 * 并算出右栏用来禁止跨会话开关动画的 `panelContextKey`。
 */

/** 会话装载超过多少毫秒后在主区顶部显示不确定进度条，毫秒。 */
export const SLOW_SESSION_LOAD_MS = 3000;

/** 判定当前主区目标会话装载状态的输入。 */
export interface SessionLoadInput {
	/** 当前选中的目标端点 */
	readonly endpoint: string;
	/** 当前要显示的目标会话文件路径（没有选中会话时为 undefined） */
	readonly targetFile: string | undefined;
	/** 当前主工作区客户端已激活的会话文件路径 */
	readonly loadedFile: string | undefined;
	/** 当前主工作区是否已持有目标会话视图 */
	readonly hasSessionView: boolean;
	/** 目标主机当前连接阶段 */
	readonly hostPhase: "connecting" | "ready" | "failed";
	/** 目标主机或会话当前是否已报错 */
	readonly hasError: boolean;
}

/** 目标会话的装载判定结果。 */
export interface SessionLoadEvaluation {
	/** 目标会话尚未就绪：主区应保持纯背景而非落回新建引导页 */
	readonly isLoading: boolean;
	/** 仍在异步连接或装载中（未失败），需要启动 3 秒慢加载计时器的会话身份标识 */
	readonly loadingIdentity: string | undefined;
	/** 右栏开合瞬切上下文键：会话切换及装载落定变化时跳过开合动画 */
	readonly panelContextKey: string;
}

/** 根据目标文件与客户端当前激活视图计算装载状态与右栏上下文键。 */
export function evaluateSessionLoad(input: SessionLoadInput): SessionLoadEvaluation {
	const isLoading =
		input.targetFile !== undefined && (!input.hasSessionView || input.loadedFile !== input.targetFile);
	const isInFlight = isLoading && input.hostPhase !== "failed" && !input.hasError;
	const loadingIdentity =
		isInFlight && input.targetFile !== undefined ? `${input.endpoint}::${input.targetFile}` : undefined;
	const panelContextKey = `${input.endpoint}::${input.targetFile ?? "__draft__"}::${isLoading ? "loading" : "ready"}`;
	return { isLoading, loadingIdentity, panelContextKey };
}
