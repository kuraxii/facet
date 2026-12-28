import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { GitPatch } from "./git-patch.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function rect(top: number, height: number, width = 600): DOMRect {
	return {
		x: 0,
		y: top,
		top,
		left: 0,
		right: width,
		bottom: top + height,
		width,
		height,
		toJSON: () => ({}),
	} as DOMRect;
}

function rectList(item: DOMRect | undefined): DOMRectList {
	const arr = item === undefined ? [] : [item];
	return Object.assign(arr, { item: (idx: number) => arr[idx] ?? null }) as unknown as DOMRectList;
}

const SAMPLE_PATCH = [
	"diff --git a/src/a.ts b/src/a.ts",
	"index 1111111..2222222 100644",
	"--- a/src/a.ts",
	"+++ b/src/a.ts",
	"@@ -10,6 +10,6 @@ function test() {",
	" line 1",
	"-line 2",
	"+line 2 new",
	" line 3",
	" line 4",
	" line 5",
].join("\n");

let root: Root | undefined;
let host: HTMLDivElement | undefined;
let restoreMocks: (() => void) | undefined;

afterEach(() => {
	act(() => {
		root?.unmount();
	});
	root = undefined;
	host?.remove();
	host = undefined;
	restoreMocks?.();
	restoreMocks = undefined;
});

function setupDomGeometry(options: { lineHeight: number; scrollMargin: number; visible?: boolean }) {
	let visible = options.visible ?? true;
	let currentScrollMargin = options.scrollMargin;
	const resizeListeners = new Set<() => void>();

	const origResizeObserver = globalThis.ResizeObserver;
	const origGetBCR = HTMLElement.prototype.getBoundingClientRect;
	const origGetClientRects = HTMLElement.prototype.getClientRects;
	const origGetContext = HTMLCanvasElement.prototype.getContext;

	class MockResizeObserver implements ResizeObserver {
		private readonly cb: ResizeObserverCallback;
		constructor(cb: ResizeObserverCallback) {
			this.cb = cb;
		}
		observe(): void {
			resizeListeners.add(() => this.cb([], this));
		}
		unobserve(): void {}
		disconnect(): void {}
	}
	globalThis.ResizeObserver = MockResizeObserver;

	HTMLElement.prototype.getBoundingClientRect = function mockBcr(this: HTMLElement): DOMRect {
		if (!visible) {
			return rect(0, 0, 0);
		}
		if (this.hasAttribute("data-patch-measure")) {
			return rect(0, options.lineHeight, 100);
		}
		if (this.dataset.testid === "scroller") {
			return rect(100, 500, 600);
		}
		if (this.dataset.patchCanvas === "true") {
			return rect(
				100 + currentScrollMargin - (this.closest("[data-testid=scroller]")?.scrollTop ?? 0),
				100,
				600,
			);
		}
		return rect(0, 100, 600);
	};

	HTMLElement.prototype.getClientRects = function mockClientRects(this: HTMLElement): DOMRectList {
		return visible ? rectList(this.getBoundingClientRect()) : rectList(undefined);
	};

	HTMLCanvasElement.prototype.getContext = (() => ({
		font: "",
		measureText: (text: string) => ({ width: text.length * 7 }),
	})) as unknown as typeof HTMLCanvasElement.prototype.getContext;

	restoreMocks = () => {
		globalThis.ResizeObserver = origResizeObserver;
		HTMLElement.prototype.getBoundingClientRect = origGetBCR;
		HTMLElement.prototype.getClientRects = origGetClientRects;
		HTMLCanvasElement.prototype.getContext = origGetContext;
	};

	const scroller = document.createElement("div");
	scroller.dataset.testid = "scroller";
	Object.defineProperty(scroller, "clientHeight", { configurable: true, get: () => (visible ? 500 : 0) });
	Object.defineProperty(scroller, "clientWidth", { configurable: true, get: () => (visible ? 600 : 0) });
	Object.defineProperty(scroller, "offsetHeight", { configurable: true, get: () => (visible ? 500 : 0) });
	Object.defineProperty(scroller, "offsetWidth", { configurable: true, get: () => (visible ? 600 : 0) });

	return {
		scroller,
		setVisible: (next: boolean) => {
			visible = next;
		},
		setScrollMargin: (next: number) => {
			currentScrollMargin = next;
		},
		triggerResize: () => {
			for (const fn of resizeListeners) {
				fn();
			}
		},
	};
}

function requireCanvas(container: HTMLElement): HTMLElement {
	const canvas = container.querySelector<HTMLElement>("[style*='height']");
	if (canvas === null) {
		throw new Error("未找到 diffCanvas 节点");
	}
	return canvas;
}

describe("GitPatch 虚拟化与偏移测量", () => {
	it("当 scrollMargin 大于补丁自身总高时，画布高度仍等于全部行数 × 行高且不被重复扣减裁切", () => {
		const env = setupDomGeometry({ lineHeight: 20, scrollMargin: 820 });
		host = document.createElement("div");
		env.scroller.append(host);
		document.body.append(env.scroller);
		root = createRoot(host);

		const onLayoutChange = vi.fn();
		act(() => {
			root?.render(
				<I18nProvider language="zh-CN">
					<GitPatch
						diff={{ patch: SAMPLE_PATCH, truncated: false, binary: false }}
						scrollElement={env.scroller}
						layoutVersion={0}
						onLayoutChange={onLayoutChange}
					/>
				</I18nProvider>,
			);
		});

		const canvas = requireCanvas(host);
		canvas.dataset.patchCanvas = "true";
		act(() => {
			env.scroller.scrollTop = 820;
			root?.render(
				<I18nProvider language="zh-CN">
					<GitPatch
						diff={{ patch: SAMPLE_PATCH, truncated: false, binary: false }}
						scrollElement={env.scroller}
						layoutVersion={1}
						onLayoutChange={onLayoutChange}
					/>
				</I18nProvider>,
			);
		});

		// SAMPLE_PATCH 去掉文件头后共有 7 行（1 个 hunk + 6 行正文），每行 20px = 140px
		expect(canvas.style.height).toBe("140px");
		const renderedLines = host.querySelectorAll("[data-patch-index]");
		expect(renderedLines).toHaveLength(7);
		expect((renderedLines[0] as HTMLElement).style.transform).toBe("translateY(0px)");
		expect((renderedLines[6] as HTMLElement).style.transform).toBe("translateY(120px)");
		expect(onLayoutChange).toHaveBeenCalled();
	});

	it("当 scrollMargin 为 0 且行高从 0 变为实测值时，显式触发 virtualizer.measure() 更新总高", () => {
		const env = setupDomGeometry({ lineHeight: 22, scrollMargin: 0 });
		host = document.createElement("div");
		env.scroller.append(host);
		document.body.append(env.scroller);
		root = createRoot(host);

		act(() => {
			root?.render(
				<I18nProvider language="zh-CN">
					<GitPatch
						diff={{ patch: SAMPLE_PATCH, truncated: false, binary: false }}
						scrollElement={env.scroller}
					/>
				</I18nProvider>,
			);
		});

		const canvas = requireCanvas(host);
		expect(canvas.style.height).toBe("154px");
		expect(host.querySelectorAll("[data-patch-index]")).toHaveLength(7);
	});

	it("从 display: none 隐藏态挂载并在稍后变为可见时自动恢复行高、偏移与渲染行", () => {
		const env = setupDomGeometry({ lineHeight: 20, scrollMargin: 240, visible: false });
		host = document.createElement("div");
		env.scroller.append(host);
		document.body.append(env.scroller);
		root = createRoot(host);

		act(() => {
			root?.render(
				<I18nProvider language="zh-CN">
					<GitPatch
						diff={{ patch: SAMPLE_PATCH, truncated: false, binary: false }}
						scrollElement={env.scroller}
					/>
				</I18nProvider>,
			);
		});

		const canvas = requireCanvas(host);
		expect(canvas.style.height).toBe("0px");

		act(() => {
			env.setVisible(true);
			env.triggerResize();
		});

		expect(canvas.style.height).toBe("140px");
		expect(host.querySelectorAll("[data-patch-index]")).toHaveLength(7);
	});

	it("右键补丁行可提交结构化 FileCommentRef 与仅含路径行号的 FileRef", () => {
		const env = setupDomGeometry({ lineHeight: 20, scrollMargin: 0 });
		host = document.createElement("div");
		env.scroller.append(host);
		document.body.append(env.scroller);
		root = createRoot(host);

		const onAddFileComment = vi.fn();
		const onQuoteFile = vi.fn();

		act(() => {
			root?.render(
				<I18nProvider language="en">
					<GitPatch
						diff={{ patch: SAMPLE_PATCH, truncated: false, binary: false }}
						path="src/a.ts"
						scrollElement={env.scroller}
						onAddFileComment={onAddFileComment}
						onQuoteFile={onQuoteFile}
					/>
				</I18nProvider>,
			);
		});

		const lineNode = host.querySelector<HTMLElement>('[data-patch-index="3"]');
		expect(lineNode).toBeTruthy();
		if (lineNode === null) {
			return;
		}

		act(() => {
			lineNode.dispatchEvent(
				new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 90 }),
			);
		});

		const quoteItem = Array.from(document.body.querySelectorAll('[role="menuitem"]')).find((el) =>
			el.textContent?.includes("Quote"),
		);
		expect(quoteItem).toBeTruthy();
		if (quoteItem instanceof HTMLElement) {
			act(() => {
				quoteItem.click();
			});
		}

		expect(onQuoteFile).toHaveBeenCalledWith({
			kind: "file",
			path: "src/a.ts",
			start: 11,
			end: 11,
		});

		act(() => {
			lineNode.dispatchEvent(
				new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 90 }),
			);
		});

		const menuItem = Array.from(document.body.querySelectorAll('[role="menuitem"]')).find((el) =>
			el.textContent?.includes("Add comment"),
		);
		expect(menuItem).toBeTruthy();
		if (menuItem instanceof HTMLElement) {
			act(() => {
				menuItem.click();
			});
		}

		const input = document.body.querySelector<HTMLInputElement>("input.file-comment-input");
		expect(input).toBeTruthy();
		if (input !== null) {
			const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
			act(() => {
				setter?.call(input, "Check boundary");
				input.dispatchEvent(new Event("input", { bubbles: true }));
			});
			const submitBtn = Array.from(document.body.querySelectorAll("button")).find(
				(btn) => btn.textContent === "Add",
			);
			expect(submitBtn).toBeTruthy();
			if (submitBtn instanceof HTMLElement) {
				act(() => {
					submitBtn.click();
				});
			}
		}

		expect(onAddFileComment).toHaveBeenCalledWith({
			kind: "file-comment",
			path: "src/a.ts",
			start: 11,
			end: 11,
			body: "Check boundary",
		});
	});

	it("增删行样式不得覆盖 .diffLineVirtual 的绝对定位", () => {
		const cssPath = join(dirname(fileURLToPath(import.meta.url)), "git.module.css");
		const css = readFileSync(cssPath, "utf8");
		const match = css.match(/\.diffLine:global\(\.is-add\),\s*\.diffLine:global\(\.is-del\)\s*\{([^}]*)\}/);
		expect(match).not.toBeNull();
		expect(match?.[1] ?? "").not.toMatch(/position\s*:/);
		expect(css).toMatch(/\.diffLineVirtual\s*\{[^}]*position\s*:\s*absolute;/);
	});
});
