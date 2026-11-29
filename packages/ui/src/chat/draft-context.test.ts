import { describe, expect, it } from "vitest";
import {
	type DraftContextStore,
	matchDraftContext,
	readDraftContextStore,
	updateEndpointDraftMemory,
	writeDraftContextStore,
} from "./draft-context.ts";

describe("draft-context", () => {
	it("按端点记住草稿参数并往返读写存储", () => {
		const bag = new Map<string, string>();
		const storage = {
			getItem: (k: string) => bag.get(k) ?? null,
			setItem: (k: string, v: string) => void bag.set(k, v),
		};

		let store = readDraftContextStore(storage);
		store = updateEndpointDraftMemory(store, "local", {
			cwd: "/work/facet",
			agentId: "pi",
			modelProvider: "openai",
			modelId: "gpt-5",
			thinkingLevel: "high",
		});
		store = updateEndpointDraftMemory(store, "ssh://laptop", { cwd: "/srv/app", agentId: "codex" });
		writeDraftContextStore(storage, store);

		const restored = readDraftContextStore(storage);
		expect(restored.byEndpoint.local?.cwd).toBe("/work/facet");
		expect(restored.byEndpoint.local?.modelId).toBe("gpt-5");
		expect(restored.byEndpoint["ssh://laptop"]?.agentId).toBe("codex");
	});

	it("读旧版本落盘数据时只认 byEndpoint，早先的最近上下文列表直接丢弃", () => {
		const legacy = JSON.stringify({
			byEndpoint: { local: { cwd: "/work/facet", agentId: "pi" } },
			recent: [{ endpoint: "local", hostLabel: "This computer", agentId: "pi", updatedAt: 1 }],
		});
		const store = readDraftContextStore({ getItem: () => legacy, setItem: () => {} });
		expect(store).toEqual({ byEndpoint: { local: { cwd: "/work/facet", agentId: "pi" } } });
	});

	it("存储损坏时回退为空白仓库", () => {
		expect(readDraftContextStore({ getItem: () => "{", setItem: () => {} })).toEqual({ byEndpoint: {} });
		expect(readDraftContextStore({ getItem: () => "null", setItem: () => {} })).toEqual({ byEndpoint: {} });
	});

	it("记忆逐字段匹配到引导页选择器，匹配不上的字段留空", () => {
		const memory = { cwd: "/old", agentId: "codex", modelId: "gpt-5" };
		expect(matchDraftContext(memory, { cwds: ["/old", "/new"], agentIds: ["pi", "codex"] })).toEqual({
			cwd: "/old",
			agentId: "codex",
		});

		// 项目已从清单里消失、Agent 已被禁用：两项都不带出来，由调用方保持默认
		expect(matchDraftContext(memory, { cwds: ["/new"], agentIds: ["pi"] })).toEqual({});
		// 没记过项目目录时只回填 Agent
		expect(matchDraftContext({ agentId: "pi" }, { cwds: ["/new"], agentIds: ["pi"] })).toEqual({
			agentId: "pi",
		});
		expect(matchDraftContext(undefined, { cwds: ["/new"], agentIds: ["pi"] })).toEqual({});
	});

	it("更新某台主机的记忆不影响其他端点", () => {
		let store: DraftContextStore = { byEndpoint: {} };
		store = updateEndpointDraftMemory(store, "local", { cwd: "/a" });
		store = updateEndpointDraftMemory(store, "local", { agentId: "pi" });
		store = updateEndpointDraftMemory(store, "ssh://box", { cwd: "/b" });
		expect(store.byEndpoint.local).toEqual({ cwd: "/a", agentId: "pi" });
		expect(store.byEndpoint["ssh://box"]).toEqual({ cwd: "/b" });
	});
});
