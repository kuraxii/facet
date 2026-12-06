import type { GitDiff, GitStatus } from "@facet/protocol";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { ChangesDocument } from "./changes-document.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const status: GitStatus = {
	isRepo: true,
	branch: "dev",
	upstream: { name: "origin/dev", ahead: 2, behind: 1 },
	files: [
		{ path: "src/app.ts", status: "modified", added: 12, removed: 3, binary: false },
		{ path: "src/components/Button.tsx", status: "added", added: 64, removed: 0, binary: false },
	],
};

/** 渲染一次变更文档。 */
function render(focusPath: string | undefined): string {
	return renderToStaticMarkup(
		createElement(ChangesDocument, {
			status,
			error: undefined,
			focusPath,
			focusRequestId: 1,
			loadDiff: () => Promise.resolve({ patch: "", truncated: false, binary: false }),
			onRefresh: () => {},
		}),
	);
}

describe("变更文档", () => {
	it("顶部给出分支与总增删，文件头保留文件级统计", () => {
		const html = render(undefined);
		expect(html).toContain("dev");
		expect(html).toContain("+76");
		expect(html).toContain("−3");
		expect(html).toContain("app.ts");
		expect(html).toContain("src");
		expect(html).toContain("Button.tsx");
	});

	it("给定位文件时把它标成当前文件", () => {
		const html = render("src/components/Button.tsx");
		expect(html).toContain('data-path="src/components/Button.tsx"');
		expect(html).toContain('data-focused="true"');
	});

	it("聚焦文件后上方补丁异步加载膨胀时随 layoutVersion 自动重对齐，用户手动滚动后立即释放锁定", async () => {
		let aboveHeight = 80;
		const origIntersectionObserver = globalThis.IntersectionObserver;
		const origResizeObserver = globalThis.ResizeObserver;
		const origGetBCR = HTMLElement.prototype.getBoundingClientRect;
		const origGetClientRects = HTMLElement.prototype.getClientRects;
		const origGetContext = HTMLCanvasElement.prototype.getContext;

		let scrollerEl: HTMLElement | null = null;
		const listObservers: ResizeObserverCallback[] = [];

		class MockIntersectionObserver implements IntersectionObserver {
			readonly root = null;
			readonly rootMargin = "";
			readonly thresholds = [];
			private readonly cb: IntersectionObserverCallback;
			constructor(cb: IntersectionObserverCallback) {
				this.cb = cb;
			}
			observe(target: Element): void {
				this.cb([{ isIntersecting: true, target } as IntersectionObserverEntry], this);
			}
			unobserve(): void {}
			disconnect(): void {}
			takeRecords(): IntersectionObserverEntry[] {
				return [];
			}
		}
		class MockResizeObserver implements ResizeObserver {
			constructor(cb: ResizeObserverCallback) {
				listObservers.push(cb);
			}
			observe(): void {}
			unobserve(): void {}
			disconnect(): void {}
		}

		globalThis.IntersectionObserver = MockIntersectionObserver;
		globalThis.ResizeObserver = MockResizeObserver;
		HTMLCanvasElement.prototype.getContext = (() => ({
			font: "",
			measureText: (text: string) => ({ width: text.length * 7 }),
		})) as unknown as typeof HTMLCanvasElement.prototype.getContext;
		HTMLElement.prototype.getBoundingClientRect = function mockBcr(this: HTMLElement): DOMRect {
			const activeScroller = this.classList.contains("scroll-y")
				? this
				: this.closest<HTMLElement>(".scroll-y");
			const scrollTop = activeScroller?.scrollTop ?? 0;
			if (this.classList.contains("scroll-y")) {
				return {
					top: 0,
					bottom: 500,
					left: 0,
					right: 600,
					width: 600,
					height: 500,
					x: 0,
					y: 0,
					toJSON: () => ({}),
				} as DOMRect;
			}
			if (this.dataset.path === "src/app.ts") {
				return {
					top: -scrollTop,
					bottom: aboveHeight - scrollTop,
					left: 0,
					right: 600,
					width: 600,
					height: aboveHeight,
					x: 0,
					y: -scrollTop,
					toJSON: () => ({}),
				} as DOMRect;
			}
			if (this.dataset.path === "src/components/Button.tsx") {
				return {
					top: aboveHeight - scrollTop,
					bottom: aboveHeight + 200 - scrollTop,
					left: 0,
					right: 600,
					width: 600,
					height: 200,
					x: 0,
					y: aboveHeight - scrollTop,
					toJSON: () => ({}),
				} as DOMRect;
			}
			if (this.hasAttribute("data-patch-measure")) {
				return {
					top: 0,
					bottom: 20,
					left: 0,
					right: 100,
					width: 100,
					height: 20,
					x: 0,
					y: 0,
					toJSON: () => ({}),
				} as DOMRect;
			}
			return {
				top: 0,
				bottom: 100,
				left: 0,
				right: 600,
				width: 600,
				height: 100,
				x: 0,
				y: 0,
				toJSON: () => ({}),
			} as DOMRect;
		};
		HTMLElement.prototype.getClientRects = function mockClientRects(this: HTMLElement): DOMRectList {
			return Object.assign([this.getBoundingClientRect()], {
				item: () => this.getBoundingClientRect(),
			}) as unknown as DOMRectList;
		};

		const host = document.createElement("div");
		document.body.append(host);
		const root: Root = createRoot(host);

		let resolveFirst!: (diff: GitDiff) => void;
		const firstDiff = new Promise<GitDiff>((resolve) => {
			resolveFirst = resolve;
		});

		try {
			await act(async () => {
				root.render(
					<I18nProvider language="zh-CN">
						<ChangesDocument
							status={status}
							error={undefined}
							focusPath="src/components/Button.tsx"
							focusRequestId={1}
							loadDiff={(file) =>
								file.path === "src/app.ts"
									? firstDiff
									: Promise.resolve({ patch: "@@ -1 +1 @@\n+ok", truncated: false, binary: false })
							}
							onRefresh={() => {}}
						/>
					</I18nProvider>,
				);
			});

			scrollerEl = host.querySelector<HTMLElement>(".scroll-y");
			expect(scrollerEl).not.toBeNull();
			// 初始对齐到 Button.tsx 顶部（80px）
			expect(scrollerEl?.scrollTop).toBe(80);

			// 上方 src/app.ts 补丁异步加载完成后膨胀到 420px，触发 ResizeObserver 刷新布局版本
			aboveHeight = 420;
			await act(async () => {
				resolveFirst({ patch: "@@ -1,3 +1,3 @@\n a\n-b\n+c", truncated: false, binary: false });
				await Promise.resolve();
				for (const cb of listObservers) {
					cb([], {} as ResizeObserver);
				}
			});

			expect(scrollerEl?.scrollTop).toBe(420);

			// 用户手动滚轮滚动后，即使再次发生 ResizeObserver 也不再抢回滚动位置
			await act(async () => {
				if (scrollerEl !== null) {
					scrollerEl.scrollTop = 150;
					scrollerEl.dispatchEvent(new Event("wheel"));
				}
				aboveHeight = 520;
				for (const cb of listObservers) {
					cb([], {} as ResizeObserver);
				}
			});

			expect(scrollerEl?.scrollTop).toBe(150);
		} finally {
			act(() => {
				root.unmount();
			});
			host.remove();
			globalThis.IntersectionObserver = origIntersectionObserver;
			globalThis.ResizeObserver = origResizeObserver;
			HTMLElement.prototype.getBoundingClientRect = origGetBCR;
			HTMLElement.prototype.getClientRects = origGetClientRects;
			HTMLCanvasElement.prototype.getContext = origGetContext;
		}
	});
});
