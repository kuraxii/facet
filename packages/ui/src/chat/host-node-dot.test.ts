import { describe, expect, it } from "vitest";
import { hostDotClassOf, hostPhaseDotClass } from "./host-node-dot.ts";

describe("主机节点状态点映射", () => {
	it("空状态或未连接返回灰点", () => {
		expect(hostDotClassOf(undefined)).toBe("dot is-off");
		expect(hostDotClassOf({ phase: "idle", isOnline: false, isReconnecting: false })).toBe("dot is-off");
	});

	it("认证、连接或退避重连返回闪烁黄点", () => {
		expect(hostDotClassOf({ phase: "connecting", isOnline: false, isReconnecting: false })).toBe(
			"dot is-warn is-pulse",
		);
		expect(hostDotClassOf({ phase: "auth", isOnline: false, isReconnecting: false })).toBe(
			"dot is-warn is-pulse",
		);
		expect(hostDotClassOf({ phase: "ready", isOnline: false, isReconnecting: true })).toBe(
			"dot is-warn is-pulse",
		);
	});

	it("失败返回红点，就绪在线返回绿点", () => {
		expect(hostDotClassOf({ phase: "failed", isOnline: false, isReconnecting: false })).toBe("dot is-err");
		expect(hostDotClassOf({ phase: "ready", isOnline: true, isReconnecting: false })).toBe("dot is-run");
		expect(hostDotClassOf({ phase: "ready", isOnline: false, isReconnecting: false })).toBe("dot is-warn");
	});

	it("简化阶段映射覆盖四个状态", () => {
		expect(hostPhaseDotClass("idle")).toBe("dot is-off");
		expect(hostPhaseDotClass("connecting")).toBe("dot is-warn is-pulse");
		expect(hostPhaseDotClass("auth")).toBe("dot is-warn is-pulse");
		expect(hostPhaseDotClass("failed")).toBe("dot is-err");
		expect(hostPhaseDotClass("ready")).toBe("dot is-run");
	});
});
