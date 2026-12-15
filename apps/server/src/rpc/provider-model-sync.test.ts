import { describe, expect, it, vi } from "vitest";
import { resolveModelReplacement, syncProviderModels } from "./provider-model-sync.ts";

describe("resolveModelReplacement", () => {
	it("同 Model ID 仍存在时原位重绑且不写盘持久化", () => {
		expect(
			resolveModelReplacement({
				providerId: "custom",
				currentModelId: "m1",
				beforeIds: ["m1", "m2"],
				afterIds: ["m1", "m2"],
			}),
		).toEqual({
			ref: { provider: "custom", id: "m1" },
			persist: false,
		});
	});

	it("原位修改 Model ID 时精确跟随同下标新 ID 并持久化", () => {
		expect(
			resolveModelReplacement({
				providerId: "custom",
				currentModelId: "old-worker",
				beforeIds: ["first", "old-worker"],
				afterIds: ["first", "linx-icp/worker"],
			}),
		).toEqual({
			ref: { provider: "custom", id: "linx-icp/worker" },
			persist: true,
		});
	});

	it("原模型被删且同提供方仍有模型时回退到同提供方首个模型", () => {
		expect(
			resolveModelReplacement({
				providerId: "custom",
				currentModelId: "removed",
				beforeIds: ["a", "removed"],
				afterIds: ["a"],
			}),
		).toEqual({
			ref: { provider: "custom", id: "a" },
			persist: true,
		});
	});

	it("整个提供方被移除时回退到全局兜底模型", () => {
		expect(
			resolveModelReplacement({
				providerId: "custom",
				currentModelId: "m1",
				beforeIds: ["m1"],
				afterIds: [],
				fallback: { provider: "openai", id: "gpt-5" },
			}),
		).toEqual({
			ref: { provider: "openai", id: "gpt-5" },
			persist: true,
		});
	});
});

describe("syncProviderModels", () => {
	it("更新全局默认模型并通知所有空闲的在线 Pi 会话切换/重绑模型", async () => {
		const idleSetModel = vi.fn(async () => ({}));
		const busySetModel = vi.fn(async () => ({}));
		const otherProviderSetModel = vi.fn(async () => ({}));
		const setAgentDefaults = vi.fn(async () => undefined);

		const context = {
			factory: {
				models: vi.fn(() => [{ id: "linx-icp/worker" }]),
				availableModels: vi.fn(async () => []),
				agentDefaults: vi.fn(() => ({
					model: { provider: "my-gw", id: "old-worker" },
					autoCompaction: true,
				})),
				setAgentDefaults,
			},
			hub: {
				openAgents: () => [
					{
						id: "s1",
						agentId: "pi",
						isBusy: false,
						snapshot: () => ({ model: { provider: "my-gw", id: "old-worker" } }),
						setModel: idleSetModel,
					},
					{
						id: "s2",
						agentId: "pi",
						isBusy: true,
						snapshot: () => ({ model: { provider: "my-gw", id: "old-worker" } }),
						setModel: busySetModel,
					},
					{
						id: "s3",
						agentId: "pi",
						isBusy: false,
						snapshot: () => ({ model: { provider: "openai", id: "gpt-5" } }),
						setModel: otherProviderSetModel,
					},
				],
			},
		} as never;

		await syncProviderModels(context, "my-gw", ["old-worker"]);

		expect(setAgentDefaults).toHaveBeenCalledWith({
			model: { provider: "my-gw", id: "linx-icp/worker" },
		});
		expect(idleSetModel).toHaveBeenCalledWith(
			{ provider: "my-gw", id: "linx-icp/worker" },
			{ persist: true },
		);
		expect(busySetModel).not.toHaveBeenCalled();
		expect(otherProviderSetModel).not.toHaveBeenCalled();
	});
});
