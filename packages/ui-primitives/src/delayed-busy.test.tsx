// @vitest-environment jsdom
/**
 * `useDelayedBusy` 与 `LoadingBar` 单测：覆盖快请求防瞬闪、慢请求达阈值展示、
 * 目标切换重置计时与无障碍属性。
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_BUSY_DELAY_MS, useDelayedBusy } from "./delayed-busy.ts";
import { LoadingBar } from "./LoadingBar.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
	vi.useFakeTimers();
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => {
		root.unmount();
	});
	container.remove();
	vi.useRealTimers();
});

function Probe({ busy, delayMs, identity }: { busy: boolean; delayMs?: number; identity?: string }) {
	const shown = useDelayedBusy(busy, delayMs, identity);
	return <span data-shown={shown ? "true" : "false"} />;
}

function readShown(): boolean {
	return container.querySelector("span")?.getAttribute("data-shown") === "true";
}

describe("useDelayedBusy", () => {
	it("快请求在阈值内完成时不返回 true", async () => {
		await act(async () => {
			root.render(<Probe busy={true} />);
		});
		expect(readShown()).toBe(false);

		await act(async () => {
			vi.advanceTimersByTime(DEFAULT_BUSY_DELAY_MS - 1);
		});
		expect(readShown()).toBe(false);

		await act(async () => {
			root.render(<Probe busy={false} />);
			vi.advanceTimersByTime(500);
		});
		expect(readShown()).toBe(false);
	});

	it("持续超过阈值后返回 true，结束时立即复位为 false", async () => {
		await act(async () => {
			root.render(<Probe busy={true} delayMs={120} />);
		});
		expect(readShown()).toBe(false);

		await act(async () => {
			vi.advanceTimersByTime(120);
		});
		expect(readShown()).toBe(true);

		await act(async () => {
			root.render(<Probe busy={false} delayMs={120} />);
		});
		expect(readShown()).toBe(false);
	});

	it("identity 变更时立即收起并重新计时", async () => {
		await act(async () => {
			root.render(<Probe busy={true} delayMs={100} identity="a" />);
		});
		await act(async () => {
			vi.advanceTimersByTime(100);
		});
		expect(readShown()).toBe(true);

		await act(async () => {
			root.render(<Probe busy={true} delayMs={100} identity="b" />);
		});
		expect(readShown()).toBe(false);

		await act(async () => {
			vi.advanceTimersByTime(99);
		});
		expect(readShown()).toBe(false);

		await act(async () => {
			vi.advanceTimersByTime(1);
		});
		expect(readShown()).toBe(true);
	});

	it("delayMs <= 0 时立即透传 busy", async () => {
		await act(async () => {
			root.render(<Probe busy={true} delayMs={0} />);
		});
		expect(readShown()).toBe(true);

		await act(async () => {
			root.render(<Probe busy={false} delayMs={0} />);
		});
		expect(readShown()).toBe(false);
	});
});

describe("LoadingBar", () => {
	it("未超过延迟阈值时不挂载 DOM，达阈值后渲染进度条", async () => {
		await act(async () => {
			root.render(<LoadingBar active={true} delayMs={100} />);
		});
		expect(container.querySelector(".ui-loading-bar")).toBeNull();

		await act(async () => {
			vi.advanceTimersByTime(100);
		});
		const bar = container.querySelector(".ui-loading-bar");
		expect(bar).not.toBeNull();
		expect(bar?.getAttribute("aria-hidden")).toBe("true");
		expect(bar?.getAttribute("role")).toBeNull();
	});

	it("传入 label 时输出 progressbar 语义与 aria-label", async () => {
		await act(async () => {
			root.render(<LoadingBar active={true} delayMs={0} label="Loading items" className="extra" />);
		});
		const bar = container.querySelector(".ui-loading-bar");
		expect(bar?.className).toBe("ui-loading-bar extra");
		expect(bar?.getAttribute("role")).toBe("progressbar");
		expect(bar?.getAttribute("aria-label")).toBe("Loading items");
		expect(bar?.getAttribute("aria-hidden")).toBeNull();
	});
});
