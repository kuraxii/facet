import { describe, expect, it } from "vitest";
import { classifyContainerResize, TerminalResizeGuard } from "./terminal-resize.ts";

describe("classifyContainerResize", () => {
	it("容器宽高归零时标记为隐藏，可见且有效变更时立即适应", () => {
		expect(classifyContainerResize({ width: 400, height: 300 }, { width: 0, height: 0 })).toBe("hidden");
		expect(classifyContainerResize({ width: 0, height: 0 }, { width: 400, height: 300 })).toBe("fit");
		expect(classifyContainerResize(undefined, { width: 400, height: 300 })).toBe("fit");
		expect(classifyContainerResize({ width: 400, height: 300 }, { width: 460, height: 300 })).toBe("fit");
	});

	it("可见状态下尺寸未变时忽略", () => {
		expect(classifyContainerResize({ width: 400, height: 300 }, { width: 400, height: 300 })).toBe("ignore");
	});
});

describe("TerminalResizeGuard", () => {
	it("过滤相同尺寸的重复上报，并吞掉自身连续缩放产生的过期回声", () => {
		const guard = new TerminalResizeGuard();
		guard.seedKnownSize(100, 24);

		expect(guard.shouldSendResize(100, 24, 100)).toBe(false);
		expect(guard.shouldSendResize(80, 24, 200)).toBe(true);
		expect(guard.shouldSendResize(120, 24, 250)).toBe(true);

		// 服务端先回推较早的 80x24，再回推最新的 120x24：两者都是自身回声，都不应反向改写本地 xterm
		expect(guard.shouldApplyRemoteResize(80, 24, 260)).toBe(false);
		expect(guard.shouldApplyRemoteResize(120, 24, 280)).toBe(false);
	});

	it("自身还有更新尺寸在途时，忽略任何先到的远端旧尺寸", () => {
		const guard = new TerminalResizeGuard();
		expect(guard.shouldSendResize(90, 30, 100)).toBe(true);
		expect(guard.shouldApplyRemoteResize(70, 24, 150)).toBe(false);
	});

	it("没有在途自身回声时，接受来自其他客户端的尺寸变更并同步基线", () => {
		const guard = new TerminalResizeGuard();
		guard.seedKnownSize(100, 24);
		expect(guard.shouldApplyRemoteResize(132, 40, 500)).toBe(true);
		expect(guard.shouldSendResize(132, 40, 510)).toBe(false);
	});

	it("长时间未收到回声后自动过期，不会永久阻塞后续远端同步", () => {
		const guard = new TerminalResizeGuard();
		expect(guard.shouldSendResize(90, 30, 100)).toBe(true);
		expect(guard.shouldApplyRemoteResize(110, 32, 3000)).toBe(true);
	});
});
