// @vitest-environment jsdom
/**
 * 目标会话装载状态与 3 秒慢加载顶部提示条的单测。
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { evaluateSessionLoad, type SessionLoadInput, SLOW_SESSION_LOAD_MS } from "./session-load-state.ts";
import { type SessionLoadState, useSessionLoadState } from "./useSessionLoadState.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let latest: SessionLoadState | undefined;

function Probe({ input }: { input: SessionLoadInput }) {
	latest = useSessionLoadState(input);
	return createElement("div");
}

function render(input: SessionLoadInput): void {
	if (root === undefined) {
		const host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);
	}
	act(() => {
		root?.render(createElement(Probe, { input }));
	});
}

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	act(() => root?.unmount());
	root = undefined;
	latest = undefined;
	document.body.innerHTML = "";
	vi.useRealTimers();
});

describe("evaluateSessionLoad", () => {
	it("无目标会话且无视图时属于新建草稿，不进入装载态", () => {
		const result = evaluateSessionLoad({
			endpoint: "local",
			targetFile: undefined,
			loadedFile: undefined,
			hasSessionView: false,
			hostPhase: "ready",
			hasError: false,
		});
		expect(result.isLoading).toBe(false);
		expect(result.loadingIdentity).toBeUndefined();
		expect(result.panelContextKey).toBe("local::__draft__::ready");
	});

	it("有目标会话但新主机视图尚未就绪时进入装载态，不落回新建引导页", () => {
		const result = evaluateSessionLoad({
			endpoint: "ssh://devbox",
			targetFile: "/a.jsonl",
			loadedFile: undefined,
			hasSessionView: false,
			hostPhase: "ready",
			hasError: false,
		});
		expect(result.isLoading).toBe(true);
		expect(result.loadingIdentity).toBe("ssh://devbox::/a.jsonl");
		expect(result.panelContextKey).toBe("ssh://devbox::/a.jsonl::loading");
	});

	it("目标主机还残留着上一个旧会话时也保持装载态直至目标文件就绪", () => {
		const result = evaluateSessionLoad({
			endpoint: "ssh://devbox",
			targetFile: "/new.jsonl",
			loadedFile: "/old.jsonl",
			hasSessionView: true,
			hostPhase: "ready",
			hasError: false,
		});
		expect(result.isLoading).toBe(true);
		expect(result.loadingIdentity).toBe("ssh://devbox::/new.jsonl");
	});

	it("主机连接失败或打开失败时停止计数慢加载提示", () => {
		expect(
			evaluateSessionLoad({
				endpoint: "ssh://devbox",
				targetFile: "/a.jsonl",
				loadedFile: undefined,
				hasSessionView: false,
				hostPhase: "failed",
				hasError: false,
			}).loadingIdentity,
		).toBeUndefined();

		expect(
			evaluateSessionLoad({
				endpoint: "ssh://devbox",
				targetFile: "/a.jsonl",
				loadedFile: undefined,
				hasSessionView: false,
				hostPhase: "ready",
				hasError: true,
			}).loadingIdentity,
		).toBeUndefined();
	});
});

describe("useSessionLoadState", () => {
	it("3 秒内完成装载不显示顶部进度条，超过 3 秒后自动显示并在完成后立即收起", () => {
		const loadingInput: SessionLoadInput = {
			endpoint: "ssh://devbox",
			targetFile: "/a.jsonl",
			loadedFile: undefined,
			hasSessionView: false,
			hostPhase: "ready",
			hasError: false,
		};
		render(loadingInput);
		expect(latest?.isLoading).toBe(true);
		expect(latest?.showLoadingBar).toBe(false);

		act(() => {
			vi.advanceTimersByTime(SLOW_SESSION_LOAD_MS - 1);
		});
		expect(latest?.showLoadingBar).toBe(false);

		act(() => {
			vi.advanceTimersByTime(1);
		});
		expect(latest?.showLoadingBar).toBe(true);

		// 切到另一个目标会话时重新按 3 秒计时
		render({
			...loadingInput,
			targetFile: "/b.jsonl",
		});
		expect(latest?.showLoadingBar).toBe(false);
		act(() => {
			vi.advanceTimersByTime(SLOW_SESSION_LOAD_MS);
		});
		expect(latest?.showLoadingBar).toBe(true);

		// 目标会话装载完毕后立即隐藏进度条并更新上下文键
		render({
			...loadingInput,
			targetFile: "/b.jsonl",
			loadedFile: "/b.jsonl",
			hasSessionView: true,
		});
		expect(latest?.isLoading).toBe(false);
		expect(latest?.showLoadingBar).toBe(false);
		expect(latest?.panelContextKey).toBe("ssh://devbox::/b.jsonl::ready");
	});
});
