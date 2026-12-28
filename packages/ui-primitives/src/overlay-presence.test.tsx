// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type OverlayPresence, useOverlayPresence } from "./overlay-presence.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLDivElement | undefined;
let latest: OverlayPresence = { mounted: false, closing: false };

function Host({ open }: { open: boolean }) {
	latest = useOverlayPresence(open, "--dur-fast");
	return <div data-open={open ? "true" : undefined} />;
}

function render(open: boolean): void {
	if (container === undefined) {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	}
	act(() => {
		root?.render(<Host open={open} />);
	});
}

afterEach(() => {
	vi.useRealTimers();
	document.documentElement.style.removeProperty("--dur-fast");
	act(() => root?.unmount());
	root = undefined;
	container?.remove();
	container = undefined;
});

describe("useOverlayPresence", () => {
	it("关闭时保留到退场时长结束再卸载", () => {
		vi.useFakeTimers();
		document.documentElement.style.setProperty("--dur-fast", "120ms");
		render(true);
		expect(latest).toEqual({ mounted: true, closing: false });

		render(false);
		expect(latest).toEqual({ mounted: true, closing: true });

		act(() => {
			vi.advanceTimersByTime(120);
		});
		expect(latest).toEqual({ mounted: true, closing: true });

		act(() => {
			vi.advanceTimersByTime(24);
		});
		expect(latest).toEqual({ mounted: false, closing: false });
	});

	it("无动效时关闭后立即卸载", () => {
		render(true);
		render(false);
		expect(latest).toEqual({ mounted: false, closing: false });
	});
});
