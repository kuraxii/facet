/**
 * 目标会话装载态 Hook：在装载超过 `SLOW_SESSION_LOAD_MS` 时拉起顶部浏览器风格进度条。
 */
import { useEffect, useState } from "react";
import { evaluateSessionLoad, type SessionLoadInput, SLOW_SESSION_LOAD_MS } from "./session-load-state.ts";

/** 对外暴露的装载视图状态。 */
export interface SessionLoadState {
	/** 目标会话仍在装载中：主区保持纯背景并隐去旧右栏 */
	readonly isLoading: boolean;
	/** 装载耗时超过阈值：应在主区顶部展示不确定进度条 */
	readonly showLoadingBar: boolean;
	/** 传递给 `usePanelPresence` 的上下文键 */
	readonly panelContextKey: string;
}

export function useSessionLoadState(input: SessionLoadInput): SessionLoadState {
	const evaluated = evaluateSessionLoad(input);
	const [slowIdentity, setSlowIdentity] = useState<string | undefined>(undefined);

	useEffect(() => {
		const identity = evaluated.loadingIdentity;
		if (identity === undefined) {
			setSlowIdentity(undefined);
			return;
		}
		setSlowIdentity(undefined);
		const timer = window.setTimeout(() => {
			setSlowIdentity(identity);
		}, SLOW_SESSION_LOAD_MS);
		return () => {
			window.clearTimeout(timer);
		};
	}, [evaluated.loadingIdentity]);

	return {
		isLoading: evaluated.isLoading,
		showLoadingBar: evaluated.loadingIdentity !== undefined && slowIdentity === evaluated.loadingIdentity,
		panelContextKey: evaluated.panelContextKey,
	};
}
