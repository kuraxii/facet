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
		store = updateEndpointDraftMemory(store, "local", { cwd: "/work/facet" });
		store = updateEndpointDraftMemory(store, "ssh://laptop", { cwd: "/srv/app" });
		writeDraftContextStore(storage, store);

		const restored = readDraftContextStore(storage);
		expect(restored.byEndpoint.local?.cwd).toBe("/work/facet");
		expect(restored.byEndpoint["ssh://laptop"]?.cwd).toBe("/srv/app");
	});

	it("读旧版本落盘数据时只认 byEndpoint，早先的最近上下文列表直接丢弃", () => {
		const legacy = JSON.stringify({
			byEndpoint: { local: { cwd: "/work/facet" } },
			recent: [{ endpoint: "local", hostLabel: "This computer", updatedAt: 1 }],
		});
		const store = readDraftContextStore({ getItem: () => legacy, setItem: () => {} });
		expect(store).toEqual({ byEndpoint: { local: { cwd: "/work/facet" } } });
	});

	it("存储损坏时回退为空白仓库", () => {
		expect(readDraftContextStore({ getItem: () => "{", setItem: () => {} })).toEqual({ byEndpoint: {} });
		expect(readDraftContextStore({ getItem: () => "null", setItem: () => {} })).toEqual({ byEndpoint: {} });
	});

	it("记忆匹配到引导页选择器，项目已从清单里消失时留空", () => {
		const memory = { cwd: "/old" };
		expect(matchDraftContext(memory, { cwds: ["/old", "/new"] })).toEqual({ cwd: "/old" });

		// 项目已从清单里消失：不带出来，由调用方保持「无项目」
		expect(matchDraftContext(memory, { cwds: ["/new"] })).toEqual({});
		expect(matchDraftContext(undefined, { cwds: ["/new"] })).toEqual({});
	});

	it("更新某台主机的记忆不影响其他端点", () => {
		let store: DraftContextStore = { byEndpoint: {} };
		store = updateEndpointDraftMemory(store, "local", { cwd: "/a" });
		store = updateEndpointDraftMemory(store, "local", { cwd: "/a2" });
		store = updateEndpointDraftMemory(store, "ssh://box", { cwd: "/b" });
		expect(store.byEndpoint.local).toEqual({ cwd: "/a2" });
		expect(store.byEndpoint["ssh://box"]).toEqual({ cwd: "/b" });
	});
});
